-- Human Resources: company policies, and staff acknowledging that they have read them.
--
-- How a policy moves through the system
--   HR adds it (text, a document, or both) ──▶ version 1, active ──▶ staff read it and acknowledge it
--   HR edits it ──(ticks "everyone must acknowledge again")──▶ version 2: earlier acknowledgements no longer count
--   HR archives it (staff stop seeing it) ──▶ HR can restore it
--
--   * Every active staff member can read active policies and download their documents. HR (hr.manage) adds and edits
--     them; anyone with hr.read also sees archived ones.
--   * An acknowledgement is for one version. An employee acknowledges only the current version of an active policy,
--     and only for themselves, through public.acknowledge_policy().
--   * HR sees how many current employees (probation or active) in the branches they read have acknowledged the
--     current version, and who hasn't.
--   * Policy documents live in the private "hr-policies" bucket at <random id>/<file>.

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

create table if not exists public.policies (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 200),
  content text,
  file_name text,
  storage_path text unique,
  mime_type text,
  size_bytes integer check (size_bytes is null or (size_bytes > 0 and size_bytes <= 20971520)),
  version integer not null default 1 check (version >= 1),
  is_active boolean not null default true,
  created_by uuid not null default auth.uid() references public.staff (id),
  created_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid() references public.staff (id),
  updated_at timestamptz not null default now(),
  constraint policies_has_body check (nullif(trim(content), '') is not null or storage_path is not null),
  constraint policies_file_fields check (
    (storage_path is null) = (file_name is null)
    and (storage_path is null) = (mime_type is null)
    and (storage_path is null) = (size_bytes is null)
  )
);
create index if not exists policies_title_idx on public.policies (lower(title));

-- New policies start at version 1. Afterwards the version only ever goes up by one, which is how HR asks everyone to
-- acknowledge again; who created the policy and when never changes.
create or replace function app.policies_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.content := nullif(trim(new.content), '');
  new.title := trim(new.title);
  if new.storage_path is not null and (new.storage_path like '%..%' or new.storage_path like '/%') then
    raise exception 'that file location isn''t allowed' using errcode = 'check_violation';
  end if;
  if new.mime_type is not null and new.mime_type not in (
    'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain', 'image/jpeg', 'image/png'
  ) then
    raise exception 'attach a PDF, Word, text or image file' using errcode = 'check_violation';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.version := 1;
    new.is_active := true;
    new.created_by := auth.uid();
    new.created_at := now();
    return new;
  end if;
  if new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
    raise exception 'who added a policy, and when, can''t be changed' using errcode = 'insufficient_privilege';
  end if;
  if new.version <> old.version and new.version <> old.version + 1 then
    raise exception 'a policy''s version only goes up by one at a time' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists policies_guard on public.policies;
create trigger policies_guard
  before insert or update on public.policies
  for each row execute function app.policies_guard();

-- ---------------------------------------------------------------------------
-- Acknowledgements
-- ---------------------------------------------------------------------------

create table if not exists public.policy_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.policies (id) on delete restrict,
  employee_id uuid not null references public.employees (id) on delete restrict,
  policy_version integer not null check (policy_version >= 1),
  acknowledged_at timestamptz not null default now(),
  unique (policy_id, employee_id, policy_version)
);
create index if not exists policy_acknowledgements_employee_idx on public.policy_acknowledgements (employee_id);

create or replace function app.policy_acknowledgements_guard()
returns trigger
language plpgsql
as $$
begin
  if not app.in_workflow() then
    raise exception 'policies are acknowledged with the acknowledge button' using errcode = 'insufficient_privilege';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists policy_acknowledgements_guard on public.policy_acknowledgements;
create trigger policy_acknowledgements_guard
  before insert or update or delete on public.policy_acknowledgements
  for each row execute function app.policy_acknowledgements_guard();

-- The signed-in employee confirms they have read the current version of an active policy. Acknowledging the same
-- version twice changes nothing.
create or replace function public.acknowledge_policy(p_policy_id uuid)
returns public.policy_acknowledgements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy public.policies;
  v_employee public.employees := app.employee_of(auth.uid());
  v_row public.policy_acknowledgements;
begin
  if v_employee.id is null then
    raise exception 'your login isn''t linked to a current employee record; ask HR' using errcode = 'no_data_found';
  end if;
  select * into v_policy from public.policies where id = p_policy_id for share;
  if not found then
    raise exception 'policy not found' using errcode = 'no_data_found';
  end if;
  if not v_policy.is_active then
    raise exception 'this policy has been archived' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  insert into public.policy_acknowledgements (policy_id, employee_id, policy_version)
  values (v_policy.id, v_employee.id, v_policy.version)
  on conflict (policy_id, employee_id, policy_version) do nothing
  returning * into v_row;
  perform app.end_workflow();
  if v_row.id is null then
    select * into v_row from public.policy_acknowledgements
     where policy_id = v_policy.id and employee_id = v_employee.id and policy_version = v_policy.version;
  end if;
  return v_row;
end;
$$;

-- For each policy: how many current employees the caller can see (hr.read) have acknowledged its current version,
-- out of how many. Runs with the caller's own access, so it counts only the branches they read.
create or replace function public.policy_acknowledgement_counts()
returns table (policy_id uuid, acknowledged integer, staff_count integer)
language sql
stable
set search_path = ''
as $$
  with current_staff as (
    select e.id from public.employees e where e.status in ('probation', 'active')
  )
  select p.id,
         (select count(*)::integer from public.policy_acknowledgements a
           join current_staff cs on cs.id = a.employee_id
          where a.policy_id = p.id and a.policy_version = p.version),
         (select count(*)::integer from current_staff)
  from public.policies p;
$$;

-- ---------------------------------------------------------------------------
-- Audit and row level security
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.policies'::regclass) then
    perform app.enable_audit('public.policies');
  end if;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.policy_acknowledgements'::regclass) then
    perform app.enable_audit('public.policy_acknowledgements');
  end if;
end;
$$;

alter table public.policies enable row level security;
alter table public.policy_acknowledgements enable row level security;

create or replace function app.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff where id = auth.uid() and is_active);
$$;
revoke all on function app.is_active_staff() from public, anon;
grant execute on function app.is_active_staff() to authenticated;

drop policy if exists "staff read active policies" on public.policies;
create policy "staff read active policies" on public.policies for select to authenticated
  using ((is_active and app.is_active_staff()) or app.has_permission('hr.read') or app.has_permission('hr.manage'));
drop policy if exists "hr managers add policies" on public.policies;
create policy "hr managers add policies" on public.policies for insert to authenticated
  with check (app.has_permission('hr.manage'));
drop policy if exists "hr managers edit policies" on public.policies;
create policy "hr managers edit policies" on public.policies for update to authenticated
  using (app.has_permission('hr.manage')) with check (app.has_permission('hr.manage'));
-- No delete policy: archive a policy instead, so its acknowledgements stay on record.

drop policy if exists "hr and the employee see acknowledgements" on public.policy_acknowledgements;
create policy "hr and the employee see acknowledgements" on public.policy_acknowledgements for select to authenticated
  using (app.has_branch_permission('hr.read', app.employee_branch(employee_id)) or app.is_own_employee_record(employee_id));
-- Written only by public.acknowledge_policy().

-- ---------------------------------------------------------------------------
-- Storage: policy documents
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-policies', 'hr-policies', false, 20971520, array[
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain', 'image/jpeg', 'image/png'
])
on conflict (id) do nothing;

drop policy if exists "staff download policy documents" on storage.objects;
create policy "staff download policy documents" on storage.objects for select to authenticated
  using (bucket_id = 'hr-policies' and (app.is_active_staff() or app.has_permission('hr.read')));
drop policy if exists "hr managers upload policy documents" on storage.objects;
create policy "hr managers upload policy documents" on storage.objects for insert to authenticated
  with check (bucket_id = 'hr-policies' and app.has_permission('hr.manage'));
-- No update or delete: a replaced document stays in storage as a record of what staff acknowledged.

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function public.acknowledge_policy(uuid) from public, anon;
revoke all on function public.policy_acknowledgement_counts() from public, anon;
grant execute on function public.acknowledge_policy(uuid) to authenticated;
grant execute on function public.policy_acknowledgement_counts() to authenticated;
