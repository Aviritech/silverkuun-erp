-- Human Resources: the organogram, and public staff verification.
--
-- 1. Organogram
--    Every current employee (on probation or active), with their job title, department and branch, so any signed-in
--    staff member can see how the organisation is put together. Employees have no "reports to" link, so the app lays
--    each department out in seniority tiers worked out from the job title (see src/modules/hr/organogram/tiers.ts).
--    Names and jobs only: no contact details, no employee numbers. Only active staff logins can read it.
--
-- 2. Public staff verification
--    Someone outside (a customer, a bank) checks that a person who says they work for Silverkuun really does:
--
--      public /verify page ──▶ server (service role) ──▶ public.verify_staff(query, client IP)
--                                                          ├─ 10 lookups a minute per client, else refused
--                                                          ├─ exact work email, phone number or full name
--                                                          └─ one row: found / former / ambiguous / not found
--
--    * Exact matches only, so the page can't be used to browse the staff list. A name shared by several people
--      gives no details: the visitor is asked for the work email or phone number instead.
--    * A match shows the name, job title, department, branch and whether they work here now, with the work email
--      and phone masked (j***@silverkuun.com, *******4567). Never the address, employee number or anything else.
--      Former staff are shown only as "no longer works here".
--    * The function can only be run by the service role. The public page never talks to the database as anon.
--    * Each lookup is logged with a salted SHA-256 hash of the visitor's IP (never the IP itself), the outcome and
--      the time. The log drives the rate limit, is pruned after 90 days, and HR (hr.read, which includes internal
--      audit) sees only daily counts by outcome: enough to notice someone working through the staff list, without
--      tracking which employee was looked up or by whom.

-- ===========================================================================
-- 1. Organogram
-- ===========================================================================

create or replace function public.organogram(p_branch_id uuid default null)
returns table (
  id uuid, full_name text, job_title text, department_code text, department_name text,
  branch_id uuid, branch_name text, is_me boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.first_name || ' ' || e.last_name, j.name, d.code, d.name, b.id, b.name,
         e.staff_id is not distinct from auth.uid()
  from public.employees e
  join public.job_titles j on j.id = e.job_title_id
  join public.departments d on d.code = e.department_code
  join public.branches b on b.id = e.branch_id
  where e.status in ('probation', 'active')
    and (p_branch_id is null or e.branch_id = p_branch_id)
    and exists (select 1 from public.staff me where me.id = auth.uid() and me.is_active)
  order by d.name, e.first_name, e.last_name;
$$;

revoke all on function public.organogram(uuid) from public, anon;
grant execute on function public.organogram(uuid) to authenticated;

-- ===========================================================================
-- 2. Public staff verification
-- ===========================================================================

-- A random salt made once per database, so the hashed IPs in the log can't be reversed by hashing every IPv4 address.
create table if not exists app.staff_verification_salt (
  only_one boolean primary key default true check (only_one),
  salt text not null
);
insert into app.staff_verification_salt (salt) values (encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'))
on conflict do nothing;
revoke all on app.staff_verification_salt from public, anon, authenticated;
alter table app.staff_verification_salt enable row level security;

-- One row per lookup that was answered. Not audited: it is itself a log, written only by verify_staff.
create table if not exists app.staff_verification_lookups (
  client_hash text not null check (client_hash ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('found', 'former', 'ambiguous', 'not_found')),
  at timestamptz not null default now()
);
create index if not exists staff_verification_lookups_client_idx on app.staff_verification_lookups (client_hash, at desc);
create index if not exists staff_verification_lookups_at_idx on app.staff_verification_lookups (at);
revoke all on app.staff_verification_lookups from public, anon, authenticated;
alter table app.staff_verification_lookups enable row level security;

-- Digits only, in the local 0XXXXXXXXXX form, so +234 803 000 0000, 2348030000000 and 08030000000 all agree.
create or replace function app.normalise_ng_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when d ~ '^234[0-9]{10}$' then '0' || substr(d, 4)
    when d ~ '^[1-9][0-9]{9}$' then '0' || d
    else d
  end
  from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as d) x;
$$;
revoke all on function app.normalise_ng_phone(text) from public, anon, authenticated;

-- Lower case, single spaces.
create or replace function app.normalise_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
$$;
revoke all on function app.normalise_name(text) from public, anon, authenticated;

-- First letter of the mailbox, then the domain: j***@silverkuun.com.
create or replace function app.mask_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_email is null or position('@' in p_email) = 0 then null
              else left(split_part(p_email, '@', 1), 1) || '***@' || substr(p_email, position('@' in p_email) + 1) end;
$$;
revoke all on function app.mask_email(text) from public, anon, authenticated;

-- All but the last four digits hidden: *******4567.
create or replace function app.mask_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when d = '' then null
              when length(d) <= 4 then repeat('*', length(d))
              else repeat('*', length(d) - 4) || right(d, 4) end
  from (select app.normalise_ng_phone(p_phone) as d) x;
$$;
revoke all on function app.mask_phone(text) from public, anon, authenticated;

-- Service role only. p_client_key is the visitor's IP as the server saw it; only its salted hash is kept.
-- outcome: found (a current employee), former (worked here, no longer does), ambiguous (several people share the
-- name), not_found. Too many lookups raise an error with a message fit for the visitor.
create or replace function public.verify_staff(p_query text, p_client_key text)
returns table (
  outcome text, full_name text, job_title text, department text, branch text, is_current boolean,
  masked_email text, masked_phone text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_client text;
  v_query text := trim(coalesce(p_query, ''));
  v_phone text;
  v_ids uuid[];
  v_outcome text;
begin
  if v_query = '' or length(v_query) > 200 then
    raise exception 'enter a work email, phone number or full name' using errcode = 'check_violation';
  end if;

  v_client := encode(sha256(convert_to(
    (select salt from app.staff_verification_salt) || ':' || left(coalesce(nullif(trim(p_client_key), ''), 'unknown'), 200),
    'UTF8')), 'hex');

  -- Old rows are dropped as we go, so the log never grows past 90 days.
  delete from app.staff_verification_lookups where at < now() - interval '90 days';

  -- Lookups from one client are counted one at a time, so parallel requests can't slip past the limit.
  perform pg_advisory_xact_lock(hashtextextended(v_client, 0));
  if (select count(*) from app.staff_verification_lookups l
       where l.client_hash = v_client and l.at > now() - interval '1 minute') >= 10 then
    raise exception 'too many searches from this connection; please try again in a minute' using errcode = 'P0002';
  end if;

  if v_query like '%@%' then
    select array_agg(e.id) into v_ids from public.employees e
     where lower(trim(e.work_email)) = lower(v_query);
  elsif v_query ~ '^[-+0-9 ()]+$' then
    v_phone := app.normalise_ng_phone(v_query);
    if length(v_phone) >= 7 then
      select array_agg(e.id) into v_ids from public.employees e
       where app.normalise_ng_phone(e.phone) = v_phone;
    end if;
  else
    select array_agg(e.id) into v_ids from public.employees e
     where app.normalise_name(v_query) in (
             app.normalise_name(e.first_name || ' ' || e.last_name),
             app.normalise_name(e.first_name || ' ' || coalesce(e.middle_name, '') || ' ' || e.last_name));
  end if;

  if v_ids is null then
    v_outcome := 'not_found';
  elsif cardinality(v_ids) > 1 then
    v_outcome := 'ambiguous';
  elsif exists (select 1 from public.employees e where e.id = v_ids[1] and e.status in ('probation', 'active')) then
    v_outcome := 'found';
  else
    v_outcome := 'former';
  end if;

  insert into app.staff_verification_lookups (client_hash, outcome) values (v_client, v_outcome);

  if v_outcome = 'found' then
    return query
      select v_outcome, e.first_name || ' ' || e.last_name, j.name, d.name, b.name, true,
             app.mask_email(e.work_email), app.mask_phone(e.phone)
      from public.employees e
      join public.job_titles j on j.id = e.job_title_id
      join public.departments d on d.code = e.department_code
      join public.branches b on b.id = e.branch_id
      where e.id = v_ids[1];
  elsif v_outcome = 'former' then
    return query
      select v_outcome, e.first_name || ' ' || e.last_name, null::text, null::text, null::text, false, null::text, null::text
      from public.employees e where e.id = v_ids[1];
  else
    return query select v_outcome, null::text, null::text, null::text, null::text, null::boolean, null::text, null::text;
  end if;
end;
$$;

revoke all on function public.verify_staff(text, text) from public, anon, authenticated;
grant execute on function public.verify_staff(text, text) to service_role;

-- What HR and internal audit see of the log: lookups a day by outcome, and how many different connections made them.
create or replace function public.staff_verification_summary(p_days int default 30)
returns table (day date, lookups integer, found integer, former integer, ambiguous integer, not_found integer, clients integer)
language sql
stable
security definer
set search_path = ''
as $$
  select (l.at at time zone 'Africa/Lagos')::date,
         count(*)::integer,
         count(*) filter (where l.outcome = 'found')::integer,
         count(*) filter (where l.outcome = 'former')::integer,
         count(*) filter (where l.outcome = 'ambiguous')::integer,
         count(*) filter (where l.outcome = 'not_found')::integer,
         count(distinct l.client_hash)::integer
  from app.staff_verification_lookups l
  where app.has_permission('hr.read')
    and l.at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90))
  group by 1
  order by 1 desc;
$$;

revoke all on function public.staff_verification_summary(int) from public, anon;
grant execute on function public.staff_verification_summary(int) to authenticated;
