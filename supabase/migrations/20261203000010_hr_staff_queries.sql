-- Human Resources: staff queries.
--
-- How a query moves through the system
--   (issue) ──▶ issued ──respond──▶ responded ──close (with an outcome)──▶ closed
--                 │  ▲                 │ │                                   │
--                 │  └── (re-respond) ─┘ │                                   └─▶ deduction comes off that month's pay
--                 └──────── withdraw ────┴──▶ withdrawn
--
--   * HR (hr.manage for the employee's branch) issues a query of a type from the list the Head of HR keeps
--     (hr.config). The subject defaults to the type's name. HR may attach the query letter, set a date the response
--     is due, and name supervisors: colleagues (usually the employee's managers) who can follow the query from My HR.
--     The old HR system emailed them; here the query appears on their My HR page instead.
--   * Only the queried employee responds, in writing and/or with a file, and may respond again until the query is
--     closed or withdrawn. Files live in the private "hr-documents" bucket under the employee's folder: HR uploads the
--     letter under the hr.manage storage policy, and the employee uploads their response under the existing "staff
--     upload their own evidence files" policy (their own folder only), so no new storage policy is needed. The
--     functions below only accept a file path inside the queried employee's folder that has actually been uploaded.
--   * HR closes the query with an outcome, confirming, changing or dropping the deduction. Types that deduct pay
--     (Lateness, Absence Without Leave) carry a deduction amount and the month whose payroll takes it. A closed query
--     with a deduction comes off that month's pay as a payslip deduction "Query: <subject>". A query can be withdrawn
--     until it is closed.
--   * The deduction can't be put on, or moved from, a month whose payroll has been submitted or approved, and once it
--     has been in an approved payroll it can't change at all.
--   * Nobody issues, closes, withdraws or changes a query on their own record.

-- ---------------------------------------------------------------------------
-- Query types
-- ---------------------------------------------------------------------------

create table if not exists public.query_types (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  description text check (description is null or length(description) <= 500),
  deducts_pay boolean not null default false,
  default_deduction_amount numeric(14, 2) check (default_deduction_amount > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint query_types_default_only_when_deducting check (deducts_pay or default_deduction_amount is null)
);
create unique index if not exists query_types_name_idx on public.query_types (lower(trim(name)));

-- The old HR system's starting list.
insert into public.query_types (name, description, deducts_pay) values
  ('Lateness', 'Reporting late to work', true),
  ('Absence Without Leave', 'Absent from work without approved leave', true),
  ('Misconduct', 'Behaviour that breaches company policy', false),
  ('Insubordination', 'Refusing a reasonable instruction', false),
  ('Negligence', 'Carelessness that causes loss or risk', false),
  ('Poor Performance', 'Repeatedly missing expected standards', false)
on conflict do nothing;

create or replace function app.query_types_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := trim(new.name);
  new.description := nullif(trim(new.description), '');
  if not new.deducts_pay then
    new.default_deduction_amount := null;
  end if;
  if tg_op = 'INSERT' then
    new.created_at := now();
  elsif new.created_at is distinct from old.created_at then
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists query_types_guard on public.query_types;
create trigger query_types_guard
  before insert or update on public.query_types
  for each row execute function app.query_types_guard();

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.query_types'::regclass) then
    perform app.enable_audit('public.query_types');
  end if;
end;
$$;

alter table public.query_types enable row level security;

drop policy if exists "staff can read query types" on public.query_types;
create policy "staff can read query types" on public.query_types for select to authenticated using (true);
drop policy if exists "hr config adds query types" on public.query_types;
create policy "hr config adds query types" on public.query_types for insert to authenticated
  with check (app.has_permission('hr.config'));
drop policy if exists "hr config edits query types" on public.query_types;
create policy "hr config edits query types" on public.query_types for update to authenticated
  using (app.has_permission('hr.config')) with check (app.has_permission('hr.config'));
-- No delete policy: public.remove_query_type deletes a type nobody has used, and deactivates one that has been used.

-- ---------------------------------------------------------------------------
-- Queries and their supervisors
-- ---------------------------------------------------------------------------

create table if not exists public.staff_queries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  query_type_id uuid not null references public.query_types (id) on delete restrict,
  subject text not null check (length(trim(subject)) between 1 and 200),
  details text check (details is null or length(details) <= 4000),
  issued_by uuid not null references public.staff (id),
  issued_at timestamptz not null default now(),
  response_due_on date,
  -- Comes off the payroll for this month (the first of the month) once the query is closed.
  deduction_amount numeric(14, 2) check (deduction_amount > 0),
  deduction_month date check (extract(day from deduction_month) = 1),
  status text not null default 'issued' check (status in ('issued', 'responded', 'closed', 'withdrawn')),
  letter_path text,
  letter_name text,
  response_text text check (response_text is null or length(response_text) <= 4000),
  response_path text,
  response_name text,
  responded_at timestamptz,
  outcome text check (outcome is null or length(outcome) <= 2000),
  closed_by uuid references public.staff (id),
  closed_at timestamptz,
  constraint staff_queries_deduction_pair check ((deduction_amount is null) = (deduction_month is null)),
  constraint staff_queries_closed_fields check ((status in ('closed', 'withdrawn')) = (closed_at is not null)),
  constraint staff_queries_outcome check (status <> 'closed' or outcome is not null),
  constraint staff_queries_letter check (letter_path is null or letter_path like employee_id::text || '/%'),
  constraint staff_queries_response_file check (response_path is null or response_path like employee_id::text || '/%')
);
create index if not exists staff_queries_employee_idx on public.staff_queries (employee_id, issued_at);
create index if not exists staff_queries_status_idx on public.staff_queries (status, issued_at);
create index if not exists staff_queries_deduction_idx on public.staff_queries (deduction_month) where status = 'closed';

-- People who can follow a query: usually the queried employee's managers. Never the queried employee.
create table if not exists public.staff_query_supervisors (
  id uuid primary key default gen_random_uuid(),
  query_id uuid not null references public.staff_queries (id) on delete restrict,
  employee_id uuid not null references public.employees (id) on delete restrict,
  added_at timestamptz not null default now(),
  unique (query_id, employee_id)
);
create index if not exists staff_query_supervisors_employee_idx on public.staff_query_supervisors (employee_id);

-- A payslip deduction remembers the query it came from, so a deduction that has been paid can be locked.
alter table public.payroll_line_deductions add column if not exists staff_query_id uuid references public.staff_queries (id);
create index if not exists payroll_line_deductions_query_idx on public.payroll_line_deductions (staff_query_id) where staff_query_id is not null;

-- Refuses a deduction month whose payroll is already on its way to (or past) approval.
create or replace function app.assert_payroll_month_open(p_month date)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_month is not null and exists (
    select 1 from public.payroll_runs where period = p_month and status in ('submitted', 'approved')
  ) then
    raise exception 'the payroll for % has already been submitted; choose a later month', to_char(p_month, 'FMMonth YYYY')
      using errcode = 'check_violation';
  end if;
end;
$$;
revoke all on function app.assert_payroll_month_open(date) from public, anon, authenticated;

-- Queries and supervisors change only through the functions below. Even then, a deduction that an approved payroll
-- has taken can't change.
create or replace function app.staff_queries_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.in_workflow() then
    raise exception 'queries change only through issuing, responding, closing and withdrawing'
      using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'queries are kept on the file; withdraw it instead' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE'
     and (new.deduction_amount is distinct from old.deduction_amount or new.deduction_month is distinct from old.deduction_month) then
    if exists (
      select 1
      from public.payroll_line_deductions ld
      join public.payroll_lines l on l.id = ld.line_id
      join public.payroll_runs r on r.id = l.run_id
      where ld.staff_query_id = old.id and r.status = 'approved'
    ) then
      raise exception 'this deduction has already been taken in an approved payroll and can''t be changed'
        using errcode = 'check_violation';
    end if;
    if old.status = 'closed' then
      perform app.assert_payroll_month_open(old.deduction_month);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists staff_queries_guard on public.staff_queries;
create trigger staff_queries_guard
  before insert or update or delete on public.staff_queries
  for each row execute function app.staff_queries_guard();

create or replace function app.staff_query_supervisors_guard()
returns trigger
language plpgsql
as $$
begin
  if not app.in_workflow() then
    raise exception 'supervisors change only through the query''s supervisors list' using errcode = 'insufficient_privilege';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists staff_query_supervisors_guard on public.staff_query_supervisors;
create trigger staff_query_supervisors_guard
  before insert or update or delete on public.staff_query_supervisors
  for each row execute function app.staff_query_supervisors_guard();

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.staff_queries'::regclass) then
    perform app.enable_audit('public.staff_queries');
  end if;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.staff_query_supervisors'::regclass) then
    perform app.enable_audit('public.staff_query_supervisors');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who can see a query
-- ---------------------------------------------------------------------------

-- True when the signed-in staff member is named as a supervisor on the query.
create or replace function app.is_staff_query_supervisor(p_query_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff_query_supervisors s
    join public.employees e on e.id = s.employee_id
    where s.query_id = p_query_id and e.staff_id = auth.uid()
  );
$$;
revoke all on function app.is_staff_query_supervisor(uuid) from public, anon;
grant execute on function app.is_staff_query_supervisor(uuid) to authenticated;

-- HR readers for the employee's branch, the queried employee, and the supervisors.
create or replace function app.can_see_staff_query(p_query_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff_queries q
    where q.id = p_query_id
      and (app.has_branch_permission('hr.read', app.employee_branch(q.employee_id))
           or app.is_own_employee_record(q.employee_id)
           or app.is_staff_query_supervisor(q.id))
  );
$$;
revoke all on function app.can_see_staff_query(uuid) from public, anon;
grant execute on function app.can_see_staff_query(uuid) to authenticated;

alter table public.staff_queries enable row level security;
alter table public.staff_query_supervisors enable row level security;

drop policy if exists "HR, the employee and supervisors see queries" on public.staff_queries;
create policy "HR, the employee and supervisors see queries" on public.staff_queries for select to authenticated
  using (
    app.has_branch_permission('hr.read', app.employee_branch(employee_id))
    or app.is_own_employee_record(employee_id)
    or app.is_staff_query_supervisor(id)
  );
drop policy if exists "people who see the query see its supervisors" on public.staff_query_supervisors;
create policy "people who see the query see its supervisors" on public.staff_query_supervisors for select to authenticated
  using (app.can_see_staff_query(query_id));
-- No insert, update or delete policies: the functions below do the writing.

-- ---------------------------------------------------------------------------
-- Workflow
-- ---------------------------------------------------------------------------

-- Locks the query and checks the caller manages HR for the employee's branch and isn't the queried employee.
create or replace function app.staff_query_for_action(p_query_id uuid)
returns public.staff_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_query public.staff_queries;
begin
  select * into v_query from public.staff_queries where id = p_query_id for update;
  if not found or not app.has_branch_permission('hr.manage', app.employee_branch(v_query.employee_id)) then
    raise exception 'query not found' using errcode = 'no_data_found';
  end if;
  if app.is_own_employee_record(v_query.employee_id) then
    raise exception 'someone else has to deal with a query on your own record' using errcode = 'insufficient_privilege';
  end if;
  return v_query;
end;
$$;
revoke all on function app.staff_query_for_action(uuid) from public, anon, authenticated;

-- The deduction a query of this type carries: none unless the type deducts pay; the type's default amount when
-- none is given; an amount of 0 drops it. The month defaults to the current one.
create or replace function app.staff_query_deduction(
  p_query_type_id uuid,
  p_amount numeric,
  p_month date,
  out amount numeric,
  out month date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_type public.query_types;
begin
  select * into v_type from public.query_types where id = p_query_type_id;
  if not v_type.deducts_pay then
    if coalesce(p_amount, 0) > 0 then
      raise exception 'queries of this type don''t deduct pay' using errcode = 'check_violation';
    end if;
    return;
  end if;
  amount := coalesce(p_amount, v_type.default_deduction_amount);
  if amount < 0 then
    raise exception 'the deduction can''t be negative' using errcode = 'check_violation';
  end if;
  if amount is null or amount = 0 then
    amount := null;
    return;
  end if;
  amount := round(amount, 2);
  month := date_trunc('month', coalesce(p_month, current_date))::date;
  perform app.assert_payroll_month_open(month);
end;
$$;
revoke all on function app.staff_query_deduction(uuid, numeric, date) from public, anon, authenticated;

-- Checks a file path sits in the employee's folder of the hr-documents bucket and has been uploaded.
create or replace function app.assert_hr_file(p_employee_id uuid, p_path text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_path is null then
    return;
  end if;
  if p_path not like p_employee_id::text || '/%'
     or not exists (select 1 from storage.objects where bucket_id = 'hr-documents' and name = p_path) then
    raise exception 'the attached file couldn''t be found; upload it again' using errcode = 'check_violation';
  end if;
end;
$$;
revoke all on function app.assert_hr_file(uuid, text) from public, anon, authenticated;

-- Replaces the supervisors with the people given. Current employees only, and never the queried employee.
create or replace function app.set_query_supervisors(p_query public.staff_queries, p_supervisor_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select distinct unnest(coalesce(p_supervisor_ids, '{}')) as id);
begin
  if p_query.employee_id = any (v_ids) then
    raise exception 'the queried employee can''t supervise their own query' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.employees where id = any (v_ids) and status in ('probation', 'active')) <> cardinality(v_ids) then
    raise exception 'supervisors must be current employees' using errcode = 'check_violation';
  end if;
  delete from public.staff_query_supervisors where query_id = p_query.id and not (employee_id = any (v_ids));
  insert into public.staff_query_supervisors (query_id, employee_id)
  select p_query.id, s.id from unnest(v_ids) as s(id)
  on conflict (query_id, employee_id) do nothing;
end;
$$;
revoke all on function app.set_query_supervisors(public.staff_queries, uuid[]) from public, anon, authenticated;

create or replace function public.issue_staff_query(
  p_employee_id uuid,
  p_query_type_id uuid,
  p_subject text,
  p_details text,
  p_response_due_on date,
  p_deduction_amount numeric,
  p_deduction_month date,
  p_supervisor_ids uuid[],
  p_letter_path text default null,
  p_letter_name text default null
)
returns public.staff_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees := app.employee_for_action(p_employee_id, 'hr.manage');
  v_type public.query_types;
  v_deduction record;
  v_query public.staff_queries;
begin
  if v_employee.status not in ('probation', 'active') then
    raise exception 'queries can only be issued to current employees' using errcode = 'check_violation';
  end if;
  select * into v_type from public.query_types where id = p_query_type_id;
  if not found then
    raise exception 'choose the type of query' using errcode = 'check_violation';
  end if;
  if not v_type.is_active then
    raise exception 'that query type is no longer in use' using errcode = 'check_violation';
  end if;
  if p_response_due_on is not null and p_response_due_on < current_date then
    raise exception 'the response due date can''t be in the past' using errcode = 'check_violation';
  end if;
  perform app.assert_hr_file(p_employee_id, nullif(trim(p_letter_path), ''));
  select * into v_deduction from app.staff_query_deduction(p_query_type_id, p_deduction_amount, p_deduction_month);

  perform app.begin_workflow();
  insert into public.staff_queries (
    employee_id, query_type_id, subject, details, issued_by, issued_at, response_due_on,
    deduction_amount, deduction_month, status, letter_path, letter_name
  ) values (
    p_employee_id, p_query_type_id, coalesce(nullif(trim(p_subject), ''), v_type.name), nullif(trim(p_details), ''),
    auth.uid(), now(), p_response_due_on, v_deduction.amount, v_deduction.month, 'issued',
    nullif(trim(p_letter_path), ''),
    case when nullif(trim(p_letter_path), '') is not null then coalesce(nullif(trim(p_letter_name), ''), 'Query letter') end
  )
  returning * into v_query;
  perform app.set_query_supervisors(v_query, p_supervisor_ids);
  perform app.end_workflow();
  return v_query;
end;
$$;

create or replace function public.set_staff_query_supervisors(p_query_id uuid, p_supervisor_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_query public.staff_queries := app.staff_query_for_action(p_query_id);
begin
  if v_query.status in ('closed', 'withdrawn') then
    raise exception 'this query has been %', v_query.status using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  perform app.set_query_supervisors(v_query, p_supervisor_ids);
  perform app.end_workflow();
end;
$$;

-- The queried employee answers. They may answer again (replacing the answer) until the query is closed or withdrawn;
-- a new file replaces the old one, and without one the earlier file stays.
create or replace function public.respond_to_staff_query(
  p_query_id uuid,
  p_response text,
  p_file_path text default null,
  p_file_name text default null
)
returns public.staff_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_query public.staff_queries;
  v_path text := nullif(trim(p_file_path), '');
begin
  select * into v_query from public.staff_queries where id = p_query_id for update;
  if not found or not app.is_own_employee_record(v_query.employee_id) then
    raise exception 'query not found' using errcode = 'no_data_found';
  end if;
  if v_query.status in ('closed', 'withdrawn') then
    raise exception 'this query has been %', v_query.status using errcode = 'check_violation';
  end if;
  if nullif(trim(p_response), '') is null and v_path is null then
    raise exception 'write your response or attach a document' using errcode = 'check_violation';
  end if;
  if length(trim(p_response)) > 4000 then
    raise exception 'keep your response under 4,000 characters' using errcode = 'check_violation';
  end if;
  perform app.assert_hr_file(v_query.employee_id, v_path);

  perform app.begin_workflow();
  update public.staff_queries
     set response_text = nullif(trim(p_response), ''),
         response_path = coalesce(v_path, response_path),
         response_name = case when v_path is not null then coalesce(nullif(trim(p_file_name), ''), 'Response') else response_name end,
         responded_at = now(),
         status = 'responded'
   where id = p_query_id
   returning * into v_query;
  perform app.end_workflow();
  return v_query;
end;
$$;

-- HR closes the query with its outcome. The deduction: leave the amount and month empty to keep what was set when
-- the query was issued, give a new amount or month to change it, or an amount of 0 to drop it.
create or replace function public.close_staff_query(
  p_query_id uuid,
  p_outcome text,
  p_deduction_amount numeric default null,
  p_deduction_month date default null
)
returns public.staff_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_query public.staff_queries := app.staff_query_for_action(p_query_id);
  v_deduction record;
begin
  if v_query.status in ('closed', 'withdrawn') then
    raise exception 'this query has already been %', v_query.status using errcode = 'check_violation';
  end if;
  if p_outcome is null or length(trim(p_outcome)) < 3 then
    raise exception 'write the outcome of the query' using errcode = 'check_violation';
  end if;
  if length(trim(p_outcome)) > 2000 then
    raise exception 'keep the outcome under 2,000 characters' using errcode = 'check_violation';
  end if;
  select * into v_deduction from app.staff_query_deduction(
    v_query.query_type_id,
    coalesce(p_deduction_amount, v_query.deduction_amount, 0),
    coalesce(p_deduction_month, v_query.deduction_month)
  );

  perform app.begin_workflow();
  update public.staff_queries
     set status = 'closed', outcome = trim(p_outcome), closed_by = auth.uid(), closed_at = now(),
         deduction_amount = v_deduction.amount, deduction_month = v_deduction.month
   where id = p_query_id
   returning * into v_query;
  perform app.end_workflow();
  return v_query;
end;
$$;

-- Changes (or drops, with 0) the deduction on a closed query, until its month's payroll is submitted.
create or replace function public.change_staff_query_deduction(p_query_id uuid, p_amount numeric, p_month date)
returns public.staff_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_query public.staff_queries := app.staff_query_for_action(p_query_id);
  v_deduction record;
begin
  if v_query.status <> 'closed' then
    raise exception 'set the deduction when you close the query' using errcode = 'check_violation';
  end if;
  if exists (
    select 1
    from public.payroll_line_deductions ld
    join public.payroll_lines l on l.id = ld.line_id
    join public.payroll_runs r on r.id = l.run_id
    where ld.staff_query_id = p_query_id and r.status = 'approved'
  ) then
    raise exception 'this deduction has already been taken in an approved payroll and can''t be changed'
      using errcode = 'check_violation';
  end if;
  select * into v_deduction from app.staff_query_deduction(v_query.query_type_id, coalesce(p_amount, 0), p_month);

  perform app.begin_workflow();
  update public.staff_queries
     set deduction_amount = v_deduction.amount, deduction_month = v_deduction.month
   where id = p_query_id
   returning * into v_query;
  perform app.end_workflow();
  return v_query;
end;
$$;

create or replace function public.withdraw_staff_query(p_query_id uuid)
returns public.staff_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_query public.staff_queries := app.staff_query_for_action(p_query_id);
begin
  if v_query.status = 'closed' then
    raise exception 'a closed query can''t be withdrawn' using errcode = 'check_violation';
  end if;
  if v_query.status = 'withdrawn' then
    raise exception 'this query has already been withdrawn' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.staff_queries set status = 'withdrawn', closed_by = auth.uid(), closed_at = now()
   where id = p_query_id
   returning * into v_query;
  perform app.end_workflow();
  return v_query;
end;
$$;

-- Removes a query type nobody has used; one that has been used is switched off instead, so old queries keep it.
-- Returns 'deleted' or 'deactivated'.
create or replace function public.remove_query_type(p_query_type_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('hr.config') then
    raise exception 'only the Head of HR can change query types' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.query_types where id = p_query_type_id) then
    raise exception 'query type not found' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.staff_queries where query_type_id = p_query_type_id) then
    update public.query_types set is_active = false where id = p_query_type_id;
    return 'deactivated';
  end if;
  delete from public.query_types where id = p_query_type_id;
  return 'deleted';
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading queries outside HR
-- ---------------------------------------------------------------------------

-- Names of the people on a query, for whoever can see it: supervisors and the queried employee don't read HR files.
create or replace function public.staff_query_people(p_query_id uuid)
returns table (role text, employee_id uuid, staff_id uuid, full_name text, employee_no text)
language sql
stable
security definer
set search_path = ''
as $$
  with q as (select * from public.staff_queries where id = p_query_id and app.can_see_staff_query(p_query_id))
  select 'employee', e.id, e.staff_id, e.first_name || ' ' || e.last_name, e.employee_no
  from q join public.employees e on e.id = q.employee_id
  union all
  select 'supervisor', e.id, e.staff_id, e.first_name || ' ' || e.last_name, e.employee_no
  from q join public.staff_query_supervisors s on s.query_id = q.id join public.employees e on e.id = s.employee_id
  union all
  select 'issued_by', null, s.id, s.full_name, null from q join public.staff s on s.id = q.issued_by
  union all
  select 'closed_by', null, s.id, s.full_name, null from q join public.staff s on s.id = q.closed_by;
$$;

-- The queries issued to the signed-in employee, and those they follow as a supervisor.
create or replace function public.my_staff_queries()
returns table (
  id uuid, relation text, employee_id uuid, employee_name text, employee_no text, query_type_name text, subject text,
  details text, issued_at timestamptz, response_due_on date, deduction_amount numeric, deduction_month date,
  status text, letter_path text, letter_name text, response_text text, response_path text, response_name text,
  responded_at timestamptz, outcome text, closed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id,
         case when e.staff_id = auth.uid() then 'self' else 'supervisor' end,
         q.employee_id, e.first_name || ' ' || e.last_name, e.employee_no, t.name, q.subject, q.details, q.issued_at,
         q.response_due_on, q.deduction_amount, q.deduction_month, q.status, q.letter_path, q.letter_name,
         q.response_text, q.response_path, q.response_name, q.responded_at, q.outcome, q.closed_at
  from public.staff_queries q
  join public.employees e on e.id = q.employee_id
  join public.query_types t on t.id = q.query_type_id
  where e.staff_id = auth.uid() or app.is_staff_query_supervisor(q.id)
  order by q.issued_at desc;
$$;

-- ---------------------------------------------------------------------------
-- Payroll: a closed query's deduction comes off its month's pay
-- ---------------------------------------------------------------------------

-- As in 20261022000003_hr_payroll.sql, with one more block: closed queries with a deduction for the run's month.
create or replace function app.build_payroll_lines(p_run_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_settings public.payroll_settings;
  v_month_end date;
  v_days_in_month integer;
  v_employee public.employees;
  v_salary public.employee_salaries;
  v_line public.payroll_lines;
  v_factor numeric;
  v_days integer;
  v_regular numeric;
  v_rent_relief_annual numeric;
  v_taxable_regular numeric;
  v_one_off numeric;
  v_deduction record;
  v_recovered numeric;
  v_amount numeric;
  v_count integer := 0;
begin
  select * into v_run from public.payroll_runs where id = p_run_id;
  select * into v_settings from public.payroll_settings where effective_from = v_run.settings_from;
  v_month_end := (v_run.period + interval '1 month - 1 day')::date;
  v_days_in_month := extract(day from v_month_end)::integer;

  delete from public.payroll_line_deductions where line_id in (select id from public.payroll_lines where run_id = p_run_id);
  delete from public.payroll_lines where run_id = p_run_id;

  for v_employee in select * from app.employed_in(v_run.period) order by employee_no loop
    v_salary := app.salary_on(v_employee.id, v_month_end);
    continue when v_salary.id is null;

    v_days := (least(coalesce(v_employee.exit_date, v_month_end), v_month_end)
               - greatest(v_employee.hire_date, v_run.period)) + 1;
    v_factor := v_days::numeric / v_days_in_month;

    v_line := null;
    v_line.id := gen_random_uuid();
    v_line.run_id := p_run_id;
    v_line.employee_id := v_employee.id;
    v_line.branch_id := v_employee.branch_id;
    v_line.department_code := v_employee.department_code;
    v_line.job_title_id := v_employee.job_title_id;
    v_line.days_paid := v_days;
    v_line.days_in_month := v_days_in_month;
    v_line.basic := round(v_salary.basic * v_factor, 2);
    v_line.housing := round(v_salary.housing * v_factor, 2);
    v_line.transport := round(v_salary.transport * v_factor, 2);
    v_line.medical := round(v_salary.medical * v_factor, 2);
    v_line.utility := round(v_salary.utility * v_factor, 2);
    v_line.other_allowance := round(v_salary.other_allowance * v_factor, 2);

    select coalesce(sum(amount), 0) into v_line.commission from public.commission_payouts
    where employee_id = v_employee.id and status = 'approved' and payroll_line_id is null and payable_from <= v_month_end;
    select coalesce(sum(amount) filter (where kind <> 'deduction' and taxable), 0),
           coalesce(sum(amount) filter (where kind <> 'deduction' and not taxable), 0)
      into v_line.extra_taxable, v_line.extra_non_taxable
    from public.payroll_adjustments where run_id = p_run_id and employee_id = v_employee.id;

    v_regular := v_line.basic + v_line.housing + v_line.transport + v_line.medical + v_line.utility + v_line.other_allowance;
    v_line.gross := v_regular + v_line.commission + v_line.extra_taxable + v_line.extra_non_taxable;

    v_line.pension_employee := case when v_employee.pension_applies
      then round((v_line.basic + v_line.housing + v_line.transport) * v_settings.pension_employee_rate / 100, 2) else 0 end;
    v_line.pension_employer := case when v_employee.pension_applies
      then round((v_line.basic + v_line.housing + v_line.transport) * v_settings.pension_employer_rate / 100, 2) else 0 end;
    v_line.nhf := case when v_employee.nhf_applies then round(v_line.basic * v_settings.nhf_rate / 100, 2) else 0 end;

    -- Regular pay is taxed as if earned all year; one-off pay is taxed at what it adds on top.
    v_rent_relief_annual := least(coalesce(v_employee.annual_rent, 0) * v_settings.rent_relief_rate / 100, v_settings.rent_relief_cap);
    v_line.rent_relief := round(v_rent_relief_annual / 12, 2);
    v_taxable_regular := greatest(0, v_regular * 12 - (v_line.pension_employee + v_line.nhf) * 12 - v_rent_relief_annual);
    v_one_off := v_line.commission + v_line.extra_taxable;
    v_line.annual_taxable := round(v_taxable_regular + v_one_off, 2);
    v_line.paye := round(
      app.paye_annual(v_taxable_regular, v_settings.paye_bands) / 12
      + app.paye_annual(v_taxable_regular + v_one_off, v_settings.paye_bands)
      - app.paye_annual(v_taxable_regular, v_settings.paye_bands), 2);

    v_line.deductions := 0;
    v_line.bank_name := v_employee.bank_name;
    v_line.bank_account_number := v_employee.bank_account_number;
    v_line.pension_administrator := v_employee.pension_administrator;
    v_line.pension_pin := v_employee.pension_pin;
    v_line.tax_id := v_employee.tax_id;
    v_line.net := 0;
    insert into public.payroll_lines select v_line.*;

    -- Recurring deductions, stopping once their total is recovered.
    for v_deduction in
      select d.* from public.employee_deductions d
      where d.employee_id = v_employee.id and d.is_active and d.start_month <= v_run.period
        and (d.end_month is null or d.end_month >= v_run.period)
    loop
      v_amount := v_deduction.monthly_amount;
      if v_deduction.total_amount is not null then
        select coalesce(sum(ld.amount), 0) into v_recovered
        from public.payroll_line_deductions ld
        join public.payroll_lines l on l.id = ld.line_id
        join public.payroll_runs r on r.id = l.run_id
        where ld.deduction_id = v_deduction.id and r.status = 'approved';
        v_amount := least(v_amount, v_deduction.total_amount - v_recovered);
      end if;
      if v_amount > 0 then
        insert into public.payroll_line_deductions (line_id, deduction_id, kind, description, amount)
        values (v_line.id, v_deduction.id, v_deduction.kind, v_deduction.description, v_amount);
      end if;
    end loop;
    insert into public.payroll_line_deductions (line_id, kind, description, amount)
    select v_line.id, 'deduction', a.description, a.amount
    from public.payroll_adjustments a
    where a.run_id = p_run_id and a.employee_id = v_employee.id and a.kind = 'deduction';

    -- Deductions from closed staff queries for this month. Posted like any one-off deduction (deductions payable).
    insert into public.payroll_line_deductions (line_id, kind, description, amount, staff_query_id)
    select v_line.id, 'deduction', 'Query: ' || q.subject, q.deduction_amount, q.id
    from public.staff_queries q
    where q.employee_id = v_employee.id and q.status = 'closed'
      and q.deduction_month = v_run.period and q.deduction_amount > 0;

    select coalesce(sum(amount), 0) into v_line.deductions from public.payroll_line_deductions where line_id = v_line.id;
    v_line.net := v_line.gross - v_line.pension_employee - v_line.nhf - v_line.paye - v_line.deductions;
    if v_line.net < 0 then
      raise exception 'deductions for % come to more than their pay this month; reduce them first', v_employee.employee_no
        using errcode = 'check_violation';
    end if;
    update public.payroll_lines set deductions = v_line.deductions, net = v_line.net where id = v_line.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function app.build_payroll_lines(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function public.issue_staff_query(uuid, uuid, text, text, date, numeric, date, uuid[], text, text) from public, anon;
revoke all on function public.set_staff_query_supervisors(uuid, uuid[]) from public, anon;
revoke all on function public.respond_to_staff_query(uuid, text, text, text) from public, anon;
revoke all on function public.close_staff_query(uuid, text, numeric, date) from public, anon;
revoke all on function public.change_staff_query_deduction(uuid, numeric, date) from public, anon;
revoke all on function public.withdraw_staff_query(uuid) from public, anon;
revoke all on function public.remove_query_type(uuid) from public, anon;
revoke all on function public.staff_query_people(uuid) from public, anon;
revoke all on function public.my_staff_queries() from public, anon;

grant execute on function public.issue_staff_query(uuid, uuid, text, text, date, numeric, date, uuid[], text, text) to authenticated;
grant execute on function public.set_staff_query_supervisors(uuid, uuid[]) to authenticated;
grant execute on function public.respond_to_staff_query(uuid, text, text, text) to authenticated;
grant execute on function public.close_staff_query(uuid, text, numeric, date) to authenticated;
grant execute on function public.change_staff_query_deduction(uuid, numeric, date) to authenticated;
grant execute on function public.withdraw_staff_query(uuid) to authenticated;
grant execute on function public.remove_query_type(uuid) to authenticated;
grant execute on function public.staff_query_people(uuid) to authenticated;
grant execute on function public.my_staff_queries() to authenticated;
