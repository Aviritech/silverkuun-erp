-- Human Resources: disciplinary hearings.
--
-- How a case moves through the system
--   (open the case) ──▶ pending ──start──▶ in_progress ──conclude (Head of HR)──▶ concluded
--                          ▲                    │
--                          └────── (back) ──────┘
--
--   * HR (hr.manage for the employee's branch) opens a case about an employee, optionally linked to a query issued
--     to that same employee, with the hearing's date, time and venue, a disciplinary committee (at least one member)
--     and any witnesses. The employee the case is about is added as a participant automatically.
--   * Everyone on the case is invited. The old HR system emailed them; here the hearing appears on their My HR page,
--     where they accept or decline. Changing the hearing time or venue sets everyone's answer back to pending, so
--     they confirm the new arrangement.
--   * Committee members (and HR) write recommendations. Only HR and the committee can read them: not the employee
--     the case is about, and not the witnesses.
--   * The Head of HR (hr.approve) concludes the case with a short outcome and the conclusion. A concluded case no
--     longer changes.
--   * Nobody runs, changes or concludes a case about themselves, and the employee can't sit on their own committee.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.disciplinary_cases (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  staff_query_id uuid references public.staff_queries (id) on delete restrict,
  title text not null check (length(trim(title)) between 1 and 200),
  description text check (description is null or length(description) <= 4000),
  hearing_at timestamptz,
  venue text check (venue is null or length(venue) <= 300),
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'concluded')),
  outcome text check (outcome is null or length(outcome) <= 150),
  conclusion text check (conclusion is null or length(conclusion) <= 4000),
  concluded_by uuid references public.staff (id),
  concluded_at timestamptz,
  created_by uuid not null references public.staff (id),
  created_at timestamptz not null default now(),
  constraint disciplinary_cases_concluded check ((status = 'concluded') = (concluded_at is not null and conclusion is not null))
);
create index if not exists disciplinary_cases_employee_idx on public.disciplinary_cases (employee_id);
create index if not exists disciplinary_cases_status_idx on public.disciplinary_cases (status, created_at);

create table if not exists public.disciplinary_participants (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.disciplinary_cases (id) on delete restrict,
  employee_id uuid not null references public.employees (id) on delete restrict,
  -- staff: the employee the case is about. member: on the disciplinary committee. witness: asked to attend.
  role text not null check (role in ('staff', 'member', 'witness')),
  response text not null default 'pending' check (response in ('pending', 'accepted', 'declined')),
  response_note text check (response_note is null or length(response_note) <= 500),
  responded_at timestamptz,
  invited_at timestamptz not null default now(),
  unique (case_id, employee_id)
);
create unique index if not exists disciplinary_participants_one_staff_idx on public.disciplinary_participants (case_id) where role = 'staff';
create index if not exists disciplinary_participants_employee_idx on public.disciplinary_participants (employee_id);

create table if not exists public.disciplinary_recommendations (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.disciplinary_cases (id) on delete restrict,
  -- The staff login that wrote it: a committee member, or someone in HR (who may not have an employee record).
  author_id uuid not null references public.staff (id),
  recommendation text not null check (length(trim(recommendation)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists disciplinary_recommendations_case_idx on public.disciplinary_recommendations (case_id, created_at);

-- All three change only through the functions below.
create or replace function app.disciplinary_guard()
returns trigger
language plpgsql
as $$
begin
  if not app.in_workflow() then
    raise exception 'disciplinary cases change only through opening, updating, answering and concluding them'
      using errcode = 'insufficient_privilege';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists disciplinary_cases_guard on public.disciplinary_cases;
create trigger disciplinary_cases_guard before insert or update or delete on public.disciplinary_cases
  for each row execute function app.disciplinary_guard();
drop trigger if exists disciplinary_participants_guard on public.disciplinary_participants;
create trigger disciplinary_participants_guard before insert or update or delete on public.disciplinary_participants
  for each row execute function app.disciplinary_guard();
drop trigger if exists disciplinary_recommendations_guard on public.disciplinary_recommendations;
create trigger disciplinary_recommendations_guard before insert or update or delete on public.disciplinary_recommendations
  for each row execute function app.disciplinary_guard();

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.disciplinary_cases'::regclass) then
    perform app.enable_audit('public.disciplinary_cases');
  end if;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.disciplinary_participants'::regclass) then
    perform app.enable_audit('public.disciplinary_participants');
  end if;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.disciplinary_recommendations'::regclass) then
    perform app.enable_audit('public.disciplinary_recommendations');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who can see what
-- ---------------------------------------------------------------------------

-- The signed-in staff member's role on the case (staff, member or witness), or null.
create or replace function app.disciplinary_role(p_case_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.disciplinary_participants p
  join public.employees e on e.id = p.employee_id
  where p.case_id = p_case_id and e.staff_id = auth.uid();
$$;
revoke all on function app.disciplinary_role(uuid) from public, anon;
grant execute on function app.disciplinary_role(uuid) to authenticated;

-- HR readers for the employee's branch, and everyone invited to the hearing.
create or replace function app.can_see_disciplinary_case(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.disciplinary_cases c
    where c.id = p_case_id
      and (app.has_branch_permission('hr.read', app.employee_branch(c.employee_id)) or app.disciplinary_role(c.id) is not null)
  );
$$;
revoke all on function app.can_see_disciplinary_case(uuid) from public, anon;
grant execute on function app.can_see_disciplinary_case(uuid) to authenticated;

-- Recommendations are for HR and the committee only. An HR reader who is the subject of the case doesn't see them.
create or replace function app.can_read_disciplinary_recommendations(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.disciplinary_cases c
    where c.id = p_case_id
      and not app.is_own_employee_record(c.employee_id)
      and (app.has_branch_permission('hr.read', app.employee_branch(c.employee_id)) or app.disciplinary_role(c.id) = 'member')
  );
$$;
revoke all on function app.can_read_disciplinary_recommendations(uuid) from public, anon;
grant execute on function app.can_read_disciplinary_recommendations(uuid) to authenticated;

alter table public.disciplinary_cases enable row level security;
alter table public.disciplinary_participants enable row level security;
alter table public.disciplinary_recommendations enable row level security;

drop policy if exists "HR and people invited see disciplinary cases" on public.disciplinary_cases;
create policy "HR and people invited see disciplinary cases" on public.disciplinary_cases for select to authenticated
  using (app.has_branch_permission('hr.read', app.employee_branch(employee_id)) or app.disciplinary_role(id) is not null);
drop policy if exists "people who see the case see who is invited" on public.disciplinary_participants;
create policy "people who see the case see who is invited" on public.disciplinary_participants for select to authenticated
  using (app.can_see_disciplinary_case(case_id));
drop policy if exists "only HR and the committee read recommendations" on public.disciplinary_recommendations;
create policy "only HR and the committee read recommendations" on public.disciplinary_recommendations for select to authenticated
  using (app.can_read_disciplinary_recommendations(case_id));
-- No insert, update or delete policies: the functions below do the writing.

-- ---------------------------------------------------------------------------
-- Workflow
-- ---------------------------------------------------------------------------

-- Locks the case and checks the caller holds the permission for the employee's branch and isn't the employee.
create or replace function app.disciplinary_case_for_action(p_case_id uuid, p_permission text)
returns public.disciplinary_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.disciplinary_cases;
begin
  select * into v_case from public.disciplinary_cases where id = p_case_id for update;
  if not found or not app.has_branch_permission(p_permission, app.employee_branch(v_case.employee_id)) then
    raise exception 'case not found' using errcode = 'no_data_found';
  end if;
  if app.is_own_employee_record(v_case.employee_id) then
    raise exception 'someone else has to deal with a case about you' using errcode = 'insufficient_privilege';
  end if;
  return v_case;
end;
$$;
revoke all on function app.disciplinary_case_for_action(uuid, text) from public, anon, authenticated;

-- Makes the committee and witnesses match the lists given. Someone in both lists sits on the committee. People who
-- stay keep their answer (a move between committee and witness too); everyone new is invited.
create or replace function app.sync_disciplinary_participants(p_case public.disciplinary_cases, p_member_ids uuid[], p_witness_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_members uuid[] := array(select distinct unnest(coalesce(p_member_ids, '{}')));
  v_witnesses uuid[];
  v_all uuid[];
begin
  v_witnesses := array(select distinct w from unnest(coalesce(p_witness_ids, '{}')) as w where not (w = any (v_members)));
  v_all := v_members || v_witnesses;
  if p_case.employee_id = any (v_all) then
    raise exception 'the employee the case is about can''t sit on the committee or be a witness' using errcode = 'check_violation';
  end if;
  if cardinality(v_members) = 0 then
    raise exception 'add at least one disciplinary committee member' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.employees where id = any (v_all) and status in ('probation', 'active')) <> cardinality(v_all) then
    raise exception 'committee members and witnesses must be current employees' using errcode = 'check_violation';
  end if;

  delete from public.disciplinary_participants
   where case_id = p_case.id and role <> 'staff' and not (employee_id = any (v_all));
  update public.disciplinary_participants
     set role = case when employee_id = any (v_members) then 'member' else 'witness' end
   where case_id = p_case.id and role <> 'staff'
     and role <> case when employee_id = any (v_members) then 'member' else 'witness' end;
  insert into public.disciplinary_participants (case_id, employee_id, role)
  select p_case.id, m, 'member' from unnest(v_members) as m
  on conflict (case_id, employee_id) do nothing;
  insert into public.disciplinary_participants (case_id, employee_id, role)
  select p_case.id, w, 'witness' from unnest(v_witnesses) as w
  on conflict (case_id, employee_id) do nothing;
end;
$$;
revoke all on function app.sync_disciplinary_participants(public.disciplinary_cases, uuid[], uuid[]) from public, anon, authenticated;

create or replace function public.create_disciplinary_case(
  p_employee_id uuid,
  p_title text,
  p_description text,
  p_hearing_at timestamptz,
  p_venue text,
  p_member_ids uuid[],
  p_witness_ids uuid[],
  p_staff_query_id uuid default null
)
returns public.disciplinary_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees := app.employee_for_action(p_employee_id, 'hr.manage');
  v_case public.disciplinary_cases;
begin
  if nullif(trim(p_title), '') is null then
    raise exception 'give the case a title' using errcode = 'check_violation';
  end if;
  if p_hearing_at is not null and p_hearing_at < now() - interval '5 minutes' then
    raise exception 'the hearing can''t be in the past' using errcode = 'check_violation';
  end if;
  if p_staff_query_id is not null
     and not exists (select 1 from public.staff_queries where id = p_staff_query_id and employee_id = p_employee_id) then
    raise exception 'that query was issued to someone else' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  insert into public.disciplinary_cases (employee_id, staff_query_id, title, description, hearing_at, venue, status, created_by, created_at)
  values (p_employee_id, p_staff_query_id, trim(p_title), nullif(trim(p_description), ''), p_hearing_at,
          nullif(trim(p_venue), ''), 'pending', auth.uid(), now())
  returning * into v_case;
  insert into public.disciplinary_participants (case_id, employee_id, role) values (v_case.id, v_employee.id, 'staff');
  perform app.sync_disciplinary_participants(v_case, p_member_ids, p_witness_ids);
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Saves the case's details, committee and witnesses. A new hearing time or venue asks everyone to answer again.
create or replace function public.update_disciplinary_case(
  p_case_id uuid,
  p_title text,
  p_description text,
  p_hearing_at timestamptz,
  p_venue text,
  p_member_ids uuid[],
  p_witness_ids uuid[]
)
returns public.disciplinary_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.disciplinary_cases := app.disciplinary_case_for_action(p_case_id, 'hr.manage');
  v_rescheduled boolean;
begin
  if v_case.status = 'concluded' then
    raise exception 'this case has been concluded' using errcode = 'check_violation';
  end if;
  if nullif(trim(p_title), '') is null then
    raise exception 'give the case a title' using errcode = 'check_violation';
  end if;
  v_rescheduled := p_hearing_at is distinct from v_case.hearing_at or nullif(trim(p_venue), '') is distinct from v_case.venue;
  if p_hearing_at is distinct from v_case.hearing_at and p_hearing_at is not null and p_hearing_at < now() - interval '5 minutes' then
    raise exception 'the hearing can''t be in the past' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  update public.disciplinary_cases
     set title = trim(p_title), description = nullif(trim(p_description), ''), hearing_at = p_hearing_at,
         venue = nullif(trim(p_venue), '')
   where id = p_case_id
   returning * into v_case;
  perform app.sync_disciplinary_participants(v_case, p_member_ids, p_witness_ids);
  if v_rescheduled then
    update public.disciplinary_participants
       set response = 'pending', response_note = null, responded_at = null, invited_at = now()
     where case_id = p_case_id;
  end if;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Moves a case between pending and in progress. Concluding has its own function.
create or replace function public.set_disciplinary_case_status(p_case_id uuid, p_status text)
returns public.disciplinary_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.disciplinary_cases := app.disciplinary_case_for_action(p_case_id, 'hr.manage');
begin
  if p_status not in ('pending', 'in_progress') then
    raise exception 'conclude the case with its conclusion instead' using errcode = 'check_violation';
  end if;
  if v_case.status = 'concluded' then
    raise exception 'this case has been concluded' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.disciplinary_cases set status = p_status where id = p_case_id returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- The Head of HR closes the case.
create or replace function public.conclude_disciplinary_case(p_case_id uuid, p_outcome text, p_conclusion text)
returns public.disciplinary_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.disciplinary_cases := app.disciplinary_case_for_action(p_case_id, 'hr.approve');
begin
  if v_case.status = 'concluded' then
    raise exception 'this case has already been concluded' using errcode = 'check_violation';
  end if;
  if p_conclusion is null or length(trim(p_conclusion)) < 3 then
    raise exception 'write the conclusion' using errcode = 'check_violation';
  end if;
  if length(trim(p_outcome)) > 150 then
    raise exception 'keep the outcome short (150 characters at most)' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.disciplinary_cases
     set status = 'concluded', outcome = nullif(trim(p_outcome), ''), conclusion = trim(p_conclusion),
         concluded_by = auth.uid(), concluded_at = now()
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Anyone invited accepts or declines their own invitation, until the case is concluded.
create or replace function public.respond_to_hearing(p_case_id uuid, p_accept boolean, p_note text default null)
returns public.disciplinary_participants
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_participant public.disciplinary_participants;
begin
  select p.* into v_participant
  from public.disciplinary_participants p
  join public.employees e on e.id = p.employee_id
  where p.case_id = p_case_id and e.staff_id = auth.uid()
  for update of p;
  if not found then
    raise exception 'you weren''t invited to this hearing' using errcode = 'no_data_found';
  end if;
  if (select status from public.disciplinary_cases where id = p_case_id) = 'concluded' then
    raise exception 'this case has been concluded' using errcode = 'check_violation';
  end if;
  if p_accept is null then
    raise exception 'say whether you accept or decline' using errcode = 'check_violation';
  end if;
  if length(trim(p_note)) > 500 then
    raise exception 'keep the note under 500 characters' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.disciplinary_participants
     set response = case when p_accept then 'accepted' else 'declined' end,
         response_note = nullif(trim(p_note), ''), responded_at = now()
   where id = v_participant.id
   returning * into v_participant;
  perform app.end_workflow();
  return v_participant;
end;
$$;

-- Committee members, and HR managing the employee's branch, add recommendations until the case is concluded.
create or replace function public.add_disciplinary_recommendation(p_case_id uuid, p_recommendation text)
returns public.disciplinary_recommendations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.disciplinary_cases;
  v_row public.disciplinary_recommendations;
begin
  select * into v_case from public.disciplinary_cases where id = p_case_id;
  if not found or not app.can_see_disciplinary_case(p_case_id) then
    raise exception 'case not found' using errcode = 'no_data_found';
  end if;
  if app.is_own_employee_record(v_case.employee_id)
     or not (app.disciplinary_role(p_case_id) = 'member'
             or app.has_branch_permission('hr.manage', app.employee_branch(v_case.employee_id))) then
    raise exception 'only the disciplinary committee and HR add recommendations' using errcode = 'insufficient_privilege';
  end if;
  if v_case.status = 'concluded' then
    raise exception 'this case has been concluded' using errcode = 'check_violation';
  end if;
  if nullif(trim(p_recommendation), '') is null then
    raise exception 'write your recommendation' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  insert into public.disciplinary_recommendations (case_id, author_id, recommendation, created_at)
  values (p_case_id, auth.uid(), trim(p_recommendation), now())
  returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading cases outside HR
-- ---------------------------------------------------------------------------

-- Names of the people on a case, for whoever can see it: participants don't read HR files. Recommendation authors
-- are listed only for those who may read the recommendations.
create or replace function public.disciplinary_case_people(p_case_id uuid)
returns table (staff_id uuid, employee_id uuid, full_name text, employee_no text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.staff_id, e.id, e.first_name || ' ' || e.last_name, e.employee_no
  from public.disciplinary_participants p
  join public.employees e on e.id = p.employee_id
  where p.case_id = p_case_id and app.can_see_disciplinary_case(p_case_id)
  union
  select s.id, null, s.full_name, null
  from public.disciplinary_cases c
  join public.staff s on s.id in (c.created_by, c.concluded_by)
  where c.id = p_case_id and app.can_see_disciplinary_case(p_case_id)
  union
  select s.id, null, s.full_name, null
  from public.disciplinary_recommendations r
  join public.staff s on s.id = r.author_id
  where r.case_id = p_case_id and app.can_read_disciplinary_recommendations(p_case_id);
$$;

-- The hearings the signed-in employee is invited to, with their role and answer.
create or replace function public.my_hearings()
returns table (
  id uuid, employee_id uuid, employee_name text, title text, description text, hearing_at timestamptz, venue text,
  status text, outcome text, conclusion text, concluded_at timestamptz, my_role text, my_response text,
  my_response_note text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.employee_id, se.first_name || ' ' || se.last_name, c.title, c.description, c.hearing_at, c.venue,
         c.status, c.outcome, c.conclusion, c.concluded_at, p.role, p.response, p.response_note
  from public.disciplinary_participants p
  join public.employees me on me.id = p.employee_id
  join public.disciplinary_cases c on c.id = p.case_id
  join public.employees se on se.id = c.employee_id
  where me.staff_id = auth.uid()
  order by c.status = 'concluded', c.hearing_at nulls last, c.created_at desc;
$$;

-- Every concluded case the caller may read, one row each, for the "Disciplinary conclusions" report.
create or replace function public.disciplinary_conclusions(p_from timestamptz default null, p_to timestamptz default null)
returns table (
  id uuid, employee_id uuid, employee_name text, employee_no text, department_code text, branch_id uuid, title text,
  hearing_at timestamptz, venue text, outcome text, conclusion text, concluded_by_name text, concluded_at timestamptz,
  committee text, recommendations text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, e.id, e.first_name || ' ' || e.last_name, e.employee_no, e.department_code, e.branch_id, c.title,
         c.hearing_at, c.venue, c.outcome, c.conclusion, s.full_name, c.concluded_at,
         (select string_agg(me.first_name || ' ' || me.last_name, '; ' order by me.first_name, me.last_name)
            from public.disciplinary_participants p join public.employees me on me.id = p.employee_id
           where p.case_id = c.id and p.role = 'member'),
         (select string_agg(a.full_name || ': ' || r.recommendation, ' | ' order by r.created_at)
            from public.disciplinary_recommendations r join public.staff a on a.id = r.author_id
           where r.case_id = c.id)
  from public.disciplinary_cases c
  join public.employees e on e.id = c.employee_id
  left join public.staff s on s.id = c.concluded_by
  where c.status = 'concluded'
    and app.has_branch_permission('hr.read', e.branch_id)
    and not app.is_own_employee_record(e.id)
    and (p_from is null or c.concluded_at >= p_from)
    and (p_to is null or c.concluded_at < p_to)
  order by c.concluded_at desc;
$$;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function public.create_disciplinary_case(uuid, text, text, timestamptz, text, uuid[], uuid[], uuid) from public, anon;
revoke all on function public.update_disciplinary_case(uuid, text, text, timestamptz, text, uuid[], uuid[]) from public, anon;
revoke all on function public.set_disciplinary_case_status(uuid, text) from public, anon;
revoke all on function public.conclude_disciplinary_case(uuid, text, text) from public, anon;
revoke all on function public.respond_to_hearing(uuid, boolean, text) from public, anon;
revoke all on function public.add_disciplinary_recommendation(uuid, text) from public, anon;
revoke all on function public.disciplinary_case_people(uuid) from public, anon;
revoke all on function public.my_hearings() from public, anon;
revoke all on function public.disciplinary_conclusions(timestamptz, timestamptz) from public, anon;

grant execute on function public.create_disciplinary_case(uuid, text, text, timestamptz, text, uuid[], uuid[], uuid) to authenticated;
grant execute on function public.update_disciplinary_case(uuid, text, text, timestamptz, text, uuid[], uuid[]) to authenticated;
grant execute on function public.set_disciplinary_case_status(uuid, text) to authenticated;
grant execute on function public.conclude_disciplinary_case(uuid, text, text) to authenticated;
grant execute on function public.respond_to_hearing(uuid, boolean, text) to authenticated;
grant execute on function public.add_disciplinary_recommendation(uuid, text) to authenticated;
grant execute on function public.disciplinary_case_people(uuid) to authenticated;
grant execute on function public.my_hearings() to authenticated;
grant execute on function public.disciplinary_conclusions(timestamptz, timestamptz) to authenticated;
