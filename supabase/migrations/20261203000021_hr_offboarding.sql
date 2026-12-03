-- Human Resources: resignations and offboarding.
--
-- How a resignation moves
--   submitted ──▶ exit_interview ──▶ hr_review ──▶ clearance ──▶ cleared ──▶ completed
--      │              │                  │                          └──▶ closing_scheduled ──(overnight)──▶ completed
--      └──────────────┴──────────────────┴──▶ withdrawn (by the employee, up to HR review)
--
--   * The employee resigns on My HR with a letter they type, upload, or both, and may propose a last working day.
--     One resignation at a time.
--   * Exit interview: HR either schedules an interview, which the employee accepts, or sends the exit questionnaire,
--     which the employee fills in. The employee may also open the questionnaire themselves while the resignation is
--     still just submitted. The questions are copied onto the resignation when it is sent, so later changes to the
--     list don't change what was asked, and every question must be answered.
--   * HR review: HR confirms the last working day, with a note only HR can read. HR may review straight from
--     "submitted" when there is no exit interview.
--   * Clearance: HR names one or more clearance officers (usually Accounts staff) to check for anything outstanding
--     (loans, advances, company property). A named officer, or HR, then clears the employee with a note. Officers
--     see the resignation from My HR, but not the letter, the exit answers or HR's note.
--   * Closing the file ends employment, so it needs the Head of HR (hr.approve). It has the same effect as recording
--     the exit on the employee record: status resigned, exit date the last working day, a job history line, current
--     contracts ended and the ERP login switched off. An exit can't be dated in the future, so a file whose last
--     working day hasn't passed is scheduled instead (closing_scheduled) and closed overnight once the day is over.
--   * HR (hr.manage for the employee's branch) runs every other step. Nobody acts on their own resignation as HR.
--     Exit questions are maintained with hr.config.
--   * Re-runnable: safe to apply more than once.

-- ---------------------------------------------------------------------------
-- Exit questions
-- ---------------------------------------------------------------------------

create table if not exists public.exit_questions (
  id uuid primary key default gen_random_uuid(),
  text text not null check (length(trim(text)) between 1 and 1000),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- The questions the old HR system started every organisation with.
insert into public.exit_questions (text, sort_order)
select q.text, q.sort_order
from (values
  ('What is your main reason for leaving?', 1),
  ('What did you enjoy most about working here?', 2),
  ('What could we have done to keep you?', 3),
  ('How would you describe your relationship with your supervisor/manager?', 4),
  ('Did you have the tools, training and support you needed to do your job well?', 5),
  ('How do you feel about your pay and benefits?', 6),
  ('Would you recommend this company to a friend as a place to work? Why or why not?', 7),
  ('Is there anything else you would like to tell us?', 8)
) as q(text, sort_order)
where not exists (select 1 from public.exit_questions);

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.exit_questions'::regclass) then
    perform app.enable_audit('public.exit_questions');
  end if;
end;
$$;

alter table public.exit_questions enable row level security;

drop policy if exists "HR sees exit questions" on public.exit_questions;
create policy "HR sees exit questions" on public.exit_questions for select to authenticated
  using (app.has_permission('hr.read') or app.has_permission('hr.config'));
drop policy if exists "hr config adds exit questions" on public.exit_questions;
create policy "hr config adds exit questions" on public.exit_questions for insert to authenticated
  with check (app.has_permission('hr.config'));
drop policy if exists "hr config edits exit questions" on public.exit_questions;
create policy "hr config edits exit questions" on public.exit_questions for update to authenticated
  using (app.has_permission('hr.config')) with check (app.has_permission('hr.config'));
-- No delete policy: switch a question off instead. Resignations keep their own copy of what was asked.

-- ---------------------------------------------------------------------------
-- Resignations
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type where typname = 'resignation_status' and typnamespace = 'public'::regnamespace) then
    create type public.resignation_status as enum (
  'submitted', 'exit_interview', 'hr_review', 'clearance', 'cleared', 'closing_scheduled', 'completed', 'withdrawn'
);
  end if;
end;
$$;

create table if not exists public.resignation_cases (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  status public.resignation_status not null default 'submitted',

  -- The letter: typed, uploaded, or both.
  letter_text text check (letter_text is null or length(letter_text) <= 4000),
  letter_document_id uuid references public.employee_documents (id),
  proposed_last_day date,
  submitted_at timestamptz not null default now(),
  withdrawn_at timestamptz,

  -- Exit interview, or the questionnaire (the questions as sent, and the answers in the same order).
  exit_mode text check (exit_mode in ('interview', 'questionnaire')),
  interview_at timestamptz,
  interview_venue text check (interview_venue is null or length(interview_venue) <= 300),
  interview_accepted_at timestamptz,
  questions jsonb check (questions is null or jsonb_typeof(questions) = 'array'),
  answers jsonb check (answers is null or jsonb_typeof(answers) = 'array'),
  questionnaire_submitted_at timestamptz,

  -- HR review (HR's note is kept apart, in resignation_review_notes).
  last_working_day date,
  reviewed_by uuid references public.staff (id),
  reviewed_at timestamptz,

  -- Clearance.
  clearance_requested_at timestamptz,
  clearance_note text check (clearance_note is null or length(clearance_note) <= 2000),
  cleared_by uuid references public.staff (id),
  cleared_by_name text,
  cleared_at timestamptz,

  -- Closing the file.
  closed_by uuid references public.staff (id),
  close_requested_at timestamptz,
  completed_at timestamptz,

  updated_at timestamptz not null default now(),

  constraint resignation_cases_letter check (letter_text is not null or letter_document_id is not null),
  constraint resignation_cases_reviewed check (
    status not in ('clearance', 'cleared', 'closing_scheduled', 'completed') or last_working_day is not null
  )
);
-- One resignation in progress per employee.
create unique index if not exists resignation_cases_open_idx on public.resignation_cases (employee_id)
  where status not in ('completed', 'withdrawn');
create index if not exists resignation_cases_status_idx on public.resignation_cases (status, submitted_at desc);

-- HR's review note: for HR only, not the employee or the clearance officers.
create table if not exists public.resignation_review_notes (
  case_id uuid primary key references public.resignation_cases (id) on delete restrict,
  note text check (note is null or length(note) <= 4000),
  updated_at timestamptz not null default now()
);

create table if not exists public.resignation_clearance_officers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.resignation_cases (id) on delete restrict,
  employee_id uuid not null references public.employees (id) on delete restrict,
  officer_name text not null,
  added_at timestamptz not null default now(),
  unique (case_id, employee_id)
);
create index if not exists resignation_clearance_officers_employee_idx on public.resignation_clearance_officers (employee_id);

create or replace function app.resignation_guard()
returns trigger
language plpgsql
as $$
begin
  if not app.in_workflow() then
    raise exception 'resignations change only through their steps' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and tg_table_name in ('resignation_cases', 'resignation_review_notes') then
    new.updated_at := now();
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists resignation_cases_guard on public.resignation_cases;
create trigger resignation_cases_guard
  before insert or update or delete on public.resignation_cases
  for each row execute function app.resignation_guard();
drop trigger if exists resignation_review_notes_guard on public.resignation_review_notes;
create trigger resignation_review_notes_guard
  before insert or update or delete on public.resignation_review_notes
  for each row execute function app.resignation_guard();
drop trigger if exists resignation_clearance_officers_guard on public.resignation_clearance_officers;
create trigger resignation_clearance_officers_guard
  before insert or update or delete on public.resignation_clearance_officers
  for each row execute function app.resignation_guard();


do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.resignation_cases'::regclass) then
    perform app.enable_audit('public.resignation_cases');
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.resignation_review_notes'::regclass) then
    perform app.enable_audit('public.resignation_review_notes');
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.resignation_clearance_officers'::regclass) then
    perform app.enable_audit('public.resignation_clearance_officers');
  end if;
end;
$$;

alter table public.resignation_cases enable row level security;
alter table public.resignation_review_notes enable row level security;
alter table public.resignation_clearance_officers enable row level security;

-- Clearance officers don't read these rows: they get what they need from public.my_clearance_cases().
drop policy if exists "HR and the employee see resignations" on public.resignation_cases;
create policy "HR and the employee see resignations" on public.resignation_cases for select to authenticated
  using (app.has_branch_permission('hr.read', app.employee_branch(employee_id)) or app.is_own_employee_record(employee_id));
drop policy if exists "HR sees review notes" on public.resignation_review_notes;
create policy "HR sees review notes" on public.resignation_review_notes for select to authenticated
  using (exists (
    select 1 from public.resignation_cases c
    where c.id = case_id and app.has_branch_permission('hr.read', app.employee_branch(c.employee_id))
  ));
drop policy if exists "HR, the employee and the officers see clearance officers" on public.resignation_clearance_officers;
create policy "HR, the employee and the officers see clearance officers" on public.resignation_clearance_officers
  for select to authenticated
  using (
    app.is_own_employee_record(employee_id)
    or exists (
      select 1 from public.resignation_cases c
      where c.id = case_id
        and (app.has_branch_permission('hr.read', app.employee_branch(c.employee_id)) or app.is_own_employee_record(c.employee_id))
    )
  );
-- All three are written only by the functions below.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function app.staff_name(p_staff_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select full_name from public.staff where id = p_staff_id;
$$;
revoke all on function app.staff_name(uuid) from public, anon, authenticated;

-- Locks a resignation for HR to act on with the permission, refusing the HR member's own resignation.
create or replace function app.resignation_for_hr(p_case_id uuid, p_permission text)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases;
begin
  select * into v_case from public.resignation_cases where id = p_case_id for update;
  if not found or not app.has_branch_permission(p_permission, app.employee_branch(v_case.employee_id)) then
    raise exception 'resignation not found' using errcode = 'no_data_found';
  end if;
  if app.is_own_employee_record(v_case.employee_id) then
    raise exception 'someone else in HR has to handle your own resignation' using errcode = 'insufficient_privilege';
  end if;
  return v_case;
end;
$$;
revoke all on function app.resignation_for_hr(uuid, text) from public, anon, authenticated;

-- Locks the signed-in employee's own resignation.
create or replace function app.own_resignation(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases;
begin
  select * into v_case from public.resignation_cases where id = p_case_id for update;
  if not found or not app.is_own_employee_record(v_case.employee_id) then
    raise exception 'resignation not found' using errcode = 'no_data_found';
  end if;
  return v_case;
end;
$$;
revoke all on function app.own_resignation(uuid) from public, anon, authenticated;

create or replace function app.require_resignation_status(p_case public.resignation_cases, p_allowed public.resignation_status[])
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not (p_case.status = any (p_allowed)) then
    raise exception 'this can''t be done while the resignation is %', replace(p_case.status::text, '_', ' ')
      using errcode = 'check_violation';
  end if;
end;
$$;
revoke all on function app.require_resignation_status(public.resignation_cases, public.resignation_status[])
  from public, anon, authenticated;

-- The active exit questions, in order, as a JSON array of text.
create or replace function app.current_exit_questions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(q.text order by q.sort_order, q.created_at), '[]'::jsonb)
  from public.exit_questions q where q.is_active;
$$;
revoke all on function app.current_exit_questions() from public, anon, authenticated;

-- Sends (or re-sends) the questionnaire: copies the current questions onto the resignation.
create or replace function app.open_exit_questionnaire(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_questions jsonb := app.current_exit_questions();
  v_case public.resignation_cases;
begin
  if jsonb_array_length(v_questions) = 0 then
    raise exception 'there are no exit questions yet; HR can add them under HR settings' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.resignation_cases
     set exit_mode = 'questionnaire', questions = v_questions, answers = null, questionnaire_submitted_at = null,
         interview_at = null, interview_venue = null, interview_accepted_at = null,
         status = 'exit_interview'
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;
revoke all on function app.open_exit_questionnaire(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The employee
-- ---------------------------------------------------------------------------

-- Resigns. The letter is typed, uploaded to the employee's own folder first, or both.
create or replace function public.submit_resignation(
  p_letter_text text,
  p_proposed_last_day date default null,
  p_file_name text default null,
  p_storage_path text default null,
  p_mime_type text default null,
  p_size_bytes integer default null
)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_doc public.employee_documents;
  v_case public.resignation_cases;
begin
  select * into v_employee from public.employees where staff_id = auth.uid() for update;
  if not found then
    raise exception 'your login isn''t linked to an employee record; ask HR' using errcode = 'no_data_found';
  end if;
  if v_employee.status not in ('probation', 'active') then
    raise exception 'you have already left' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.resignation_cases where employee_id = v_employee.id and status not in ('completed', 'withdrawn')
  ) then
    raise exception 'you already have a resignation in progress' using errcode = 'check_violation';
  end if;
  if nullif(trim(p_letter_text), '') is null and p_storage_path is null then
    raise exception 'write your resignation letter or upload it' using errcode = 'check_violation';
  end if;
  if length(trim(p_letter_text)) > 4000 then
    raise exception 'keep the letter under 4,000 characters, or upload it' using errcode = 'check_violation';
  end if;
  if p_proposed_last_day is not null and p_proposed_last_day < current_date then
    raise exception 'your last working day can''t be in the past' using errcode = 'check_violation';
  end if;

  if p_storage_path is not null then
    v_doc := app.add_own_employee_document(
      v_employee.id, 'exit_letter', 'Resignation letter', p_file_name, p_storage_path, p_mime_type, p_size_bytes
    );
  end if;

  perform app.begin_workflow();
  insert into public.resignation_cases (employee_id, letter_text, letter_document_id, proposed_last_day)
  values (v_employee.id, nullif(trim(p_letter_text), ''), v_doc.id, p_proposed_last_day)
  returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Withdraws a resignation, up to HR review. Past that, Accounts may already be clearing them.
create or replace function public.withdraw_resignation(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.own_resignation(p_case_id);
begin
  if v_case.status not in ('submitted', 'exit_interview', 'hr_review') then
    raise exception 'your resignation is past the point where it can be withdrawn; speak to HR' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.resignation_cases set status = 'withdrawn', withdrawn_at = now() where id = p_case_id returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

create or replace function public.accept_exit_interview(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.own_resignation(p_case_id);
begin
  if v_case.status <> 'exit_interview' or v_case.exit_mode is distinct from 'interview' then
    raise exception 'there is no exit interview to accept' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.resignation_cases set interview_accepted_at = now(), status = 'hr_review' where id = p_case_id
  returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- The employee opens the questionnaire without waiting for HR, before HR has arranged anything.
create or replace function public.start_exit_questionnaire(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.own_resignation(p_case_id);
begin
  if v_case.status = 'exit_interview' and v_case.exit_mode = 'questionnaire' then
    return v_case;
  end if;
  if v_case.status <> 'submitted' then
    raise exception 'HR has already arranged your exit interview' using errcode = 'check_violation';
  end if;
  return app.open_exit_questionnaire(p_case_id);
end;
$$;

-- Every question needs an answer.
create or replace function public.submit_exit_questionnaire(p_case_id uuid, p_answers text[])
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.own_resignation(p_case_id);
  v_count integer;
begin
  if v_case.status <> 'exit_interview' or v_case.exit_mode is distinct from 'questionnaire' then
    raise exception 'there is no exit questionnaire to submit' using errcode = 'check_violation';
  end if;
  v_count := jsonb_array_length(v_case.questions);
  if coalesce(cardinality(p_answers), 0) <> v_count then
    raise exception 'answer every question' using errcode = 'check_violation';
  end if;
  for i in 1 .. v_count loop
    if length(trim(coalesce(p_answers[i], ''))) = 0 then
      raise exception 'answer question %', i using errcode = 'check_violation';
    end if;
  end loop;

  perform app.begin_workflow();
  update public.resignation_cases
     set answers = (select jsonb_agg(left(trim(a), 4000) order by n) from unnest(p_answers) with ordinality as u(a, n)),
         questionnaire_submitted_at = now(),
         status = 'hr_review'
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- ---------------------------------------------------------------------------
-- HR
-- ---------------------------------------------------------------------------

create or replace function public.schedule_exit_interview(p_case_id uuid, p_at timestamptz, p_venue text default null)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.resignation_for_hr(p_case_id, 'hr.manage');
begin
  perform app.require_resignation_status(v_case, array['submitted', 'exit_interview', 'hr_review']::public.resignation_status[]);
  if p_at is null then
    raise exception 'choose the date and time of the exit interview' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.resignation_cases
     set exit_mode = 'interview', interview_at = p_at, interview_venue = nullif(left(trim(p_venue), 300), ''),
         interview_accepted_at = null, questions = null, answers = null, questionnaire_submitted_at = null,
         status = 'exit_interview'
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

create or replace function public.send_exit_questionnaire(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.resignation_for_hr(p_case_id, 'hr.manage');
begin
  perform app.require_resignation_status(v_case, array['submitted', 'exit_interview', 'hr_review']::public.resignation_status[]);
  return app.open_exit_questionnaire(p_case_id);
end;
$$;

-- HR confirms the last working day, with a note for HR only.
create or replace function public.review_resignation(p_case_id uuid, p_last_working_day date, p_note text default null)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.resignation_for_hr(p_case_id, 'hr.manage');
  v_hired date;
begin
  perform app.require_resignation_status(v_case, array['submitted', 'exit_interview', 'hr_review']::public.resignation_status[]);
  if p_last_working_day is null then
    raise exception 'confirm the employee''s last working day' using errcode = 'check_violation';
  end if;
  select hire_date into v_hired from public.employees where id = v_case.employee_id;
  if p_last_working_day < v_hired then
    raise exception 'the last working day can''t be before the hire date' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  update public.resignation_cases
     set last_working_day = p_last_working_day, reviewed_by = auth.uid(), reviewed_at = now(), status = 'hr_review'
   where id = p_case_id
   returning * into v_case;
  insert into public.resignation_review_notes (case_id, note) values (p_case_id, nullif(left(trim(p_note), 4000), ''))
  on conflict (case_id) do update set note = excluded.note;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Current employees with an ERP login whom HR can name as clearance officers: names and where they work only.
create or replace function public.clearance_officer_choices()
returns table (employee_id uuid, full_name text, department_code text, branch_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.first_name || ' ' || e.last_name, e.department_code, e.branch_id
  from public.employees e
  join public.staff s on s.id = e.staff_id and s.is_active
  where e.status in ('probation', 'active')
    and app.has_permission('hr.manage')
  order by e.department_code, e.first_name, e.last_name;
$$;

-- HR names who clears the employee (replacing any named before) and sends the resignation to them.
create or replace function public.send_resignation_to_clearance(p_case_id uuid, p_officer_ids uuid[], p_note text default null)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.resignation_for_hr(p_case_id, 'hr.manage');
  v_officers uuid[];
begin
  perform app.require_resignation_status(v_case, array['hr_review', 'clearance']::public.resignation_status[]);
  if v_case.reviewed_at is null then
    raise exception 'review the resignation and confirm the last working day first' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(p_officer_ids) o where o = v_case.employee_id) then
    raise exception 'the employee who is leaving can''t clear themselves' using errcode = 'check_violation';
  end if;
  select array_agg(distinct e.id) into v_officers
  from public.employees e
  join public.staff s on s.id = e.staff_id and s.is_active
  where e.id = any (p_officer_ids) and e.status in ('probation', 'active');
  if v_officers is null then
    raise exception 'choose who will clear this employee' using errcode = 'check_violation';
  end if;
  if cardinality(v_officers) <> (select count(distinct o) from unnest(p_officer_ids) o) then
    raise exception 'every clearance officer must be a current employee with an ERP login' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  delete from public.resignation_clearance_officers where case_id = p_case_id and not (employee_id = any (v_officers));
  insert into public.resignation_clearance_officers (case_id, employee_id, officer_name)
  select p_case_id, e.id, e.first_name || ' ' || e.last_name from public.employees e where e.id = any (v_officers)
  on conflict (case_id, employee_id) do nothing;
  update public.resignation_cases
     set clearance_requested_at = now(),
         clearance_note = coalesce(nullif(left(trim(p_note), 2000), ''), clearance_note),
         status = 'clearance'
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- A named clearance officer, or HR, clears the employee.
create or replace function public.clear_resignation(p_case_id uuid, p_note text default null)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases;
  v_officer boolean;
begin
  select * into v_case from public.resignation_cases where id = p_case_id for update;
  if not found then
    raise exception 'resignation not found' using errcode = 'no_data_found';
  end if;
  v_officer := exists (
    select 1 from public.resignation_clearance_officers o
    where o.case_id = p_case_id and app.is_own_employee_record(o.employee_id)
  );
  if not v_officer and not app.has_branch_permission('hr.manage', app.employee_branch(v_case.employee_id)) then
    raise exception 'resignation not found' using errcode = 'no_data_found';
  end if;
  if app.is_own_employee_record(v_case.employee_id) then
    raise exception 'you can''t clear yourself' using errcode = 'insufficient_privilege';
  end if;
  perform app.require_resignation_status(v_case, array['clearance']::public.resignation_status[]);

  perform app.begin_workflow();
  update public.resignation_cases
     set clearance_note = coalesce(nullif(left(trim(p_note), 2000), ''), clearance_note),
         cleared_by = auth.uid(), cleared_by_name = app.staff_name(auth.uid()), cleared_at = now(), status = 'cleared'
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Closes the file: the employee resigns on their last working day, exactly as recording the exit on their record
-- does (status, exit date, job history line, contracts ended, ERP login switched off). Both HR closing now and the
-- overnight job come through here; it checks nothing about who is signed in, so it must never be granted to anyone.
create or replace function app.close_resignation_case(p_case_id uuid)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases;
  v_employee public.employees;
  v_in_workflow boolean := app.in_workflow();
  v_reason text := 'Resigned; file closed after clearance';
begin
  select * into v_case from public.resignation_cases where id = p_case_id for update;
  if not found or v_case.status not in ('cleared', 'closing_scheduled') then
    raise exception 'this resignation isn''t ready to close' using errcode = 'check_violation';
  end if;
  if v_case.last_working_day is null or v_case.last_working_day > current_date then
    raise exception 'the last working day hasn''t come yet' using errcode = 'check_violation';
  end if;
  select * into v_employee from public.employees where id = v_case.employee_id for update;

  perform app.begin_workflow();
  -- Someone may already have recorded the exit on the record; then there is nothing more to do to it.
  if v_employee.status in ('probation', 'active') then
    update public.employees
       set status = 'resigned', exit_date = v_case.last_working_day, exit_reason = v_reason
     where id = v_employee.id
     returning * into v_employee;
    insert into public.employee_job_history
      (employee_id, event, effective_date, branch_id, department_code, job_title_id, status, reason)
    values
      (v_employee.id, 'resigned', v_case.last_working_day, v_employee.branch_id, v_employee.department_code,
       v_employee.job_title_id, v_employee.status, v_reason);
    update public.employee_contracts
       set terminated_on = greatest(v_case.last_working_day, start_date)
     where employee_id = v_employee.id
       and terminated_on is null
       and (end_date is null or end_date > v_case.last_working_day);
    if v_employee.staff_id is not null then
      update public.staff set is_active = false where id = v_employee.staff_id;
    end if;
  end if;
  update public.resignation_cases set status = 'completed', completed_at = now() where id = p_case_id
  returning * into v_case;
  if not v_in_workflow then
    perform app.end_workflow();
  end if;
  return v_case;
end;
$$;
revoke all on function app.close_resignation_case(uuid) from public, anon, authenticated;

-- The Head of HR closes the file. Once the last working day has come it closes now, unless they chose to close it
-- on the last working day and that is today; otherwise it is scheduled and closes overnight after that day.
create or replace function public.close_resignation(p_case_id uuid, p_on_last_day boolean default false)
returns public.resignation_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.resignation_cases := app.resignation_for_hr(p_case_id, 'hr.approve');
begin
  perform app.require_resignation_status(v_case, array['cleared', 'closing_scheduled']::public.resignation_status[]);
  perform app.begin_workflow();
  update public.resignation_cases set closed_by = auth.uid(), close_requested_at = now() where id = p_case_id
  returning * into v_case;
  if v_case.last_working_day > current_date or (coalesce(p_on_last_day, false) and v_case.last_working_day = current_date) then
    update public.resignation_cases set status = 'closing_scheduled' where id = p_case_id returning * into v_case;
  else
    v_case := app.close_resignation_case(p_case_id);
  end if;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- Closes every scheduled file whose last working day is over. Returns how many it closed. Runs as the owner from the
-- nightly job; nobody signed in can call it.
create or replace function app.close_due_resignations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select id from public.resignation_cases
    where status = 'closing_scheduled' and last_working_day < current_date
    order by last_working_day
  loop
    perform app.close_resignation_case(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function app.close_due_resignations() from public, anon, authenticated;

-- Every night at 00:15 UTC (01:15 in Lagos), where pg_cron is available, as it is on Supabase.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('close-scheduled-resignations', '15 0 * * *', 'select app.close_due_resignations()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clearance officers
-- ---------------------------------------------------------------------------

-- The resignations the signed-in employee has been named to clear: who is leaving and when, and the clearance
-- itself. Not the letter, the exit answers or HR's note.
create or replace function public.my_clearance_cases()
returns table (
  id uuid, status public.resignation_status, employee_name text, employee_no text, branch_id uuid,
  department_code text, job_title text, last_working_day date, clearance_requested_at timestamptz,
  clearance_note text, cleared_by_name text, cleared_at timestamptz, completed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.status, e.first_name || ' ' || e.last_name, e.employee_no, e.branch_id, e.department_code, jt.name,
         c.last_working_day, c.clearance_requested_at, c.clearance_note, c.cleared_by_name, c.cleared_at, c.completed_at
  from public.resignation_cases c
  join public.resignation_clearance_officers o on o.case_id = c.id
  join public.employees me on me.id = o.employee_id and me.staff_id = auth.uid()
  join public.employees e on e.id = c.employee_id
  join public.job_titles jt on jt.id = e.job_title_id
  where c.status in ('clearance', 'cleared', 'closing_scheduled', 'completed')
  order by (c.status = 'clearance') desc, c.clearance_requested_at desc;
$$;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function public.submit_resignation(text, date, text, text, text, integer) from public, anon;
revoke all on function public.withdraw_resignation(uuid) from public, anon;
revoke all on function public.accept_exit_interview(uuid) from public, anon;
revoke all on function public.start_exit_questionnaire(uuid) from public, anon;
revoke all on function public.submit_exit_questionnaire(uuid, text[]) from public, anon;
revoke all on function public.schedule_exit_interview(uuid, timestamptz, text) from public, anon;
revoke all on function public.send_exit_questionnaire(uuid) from public, anon;
revoke all on function public.review_resignation(uuid, date, text) from public, anon;
revoke all on function public.clearance_officer_choices() from public, anon;
revoke all on function public.send_resignation_to_clearance(uuid, uuid[], text) from public, anon;
revoke all on function public.clear_resignation(uuid, text) from public, anon;
revoke all on function public.close_resignation(uuid, boolean) from public, anon;
revoke all on function public.my_clearance_cases() from public, anon;

grant execute on function public.submit_resignation(text, date, text, text, text, integer) to authenticated;
grant execute on function public.withdraw_resignation(uuid) to authenticated;
grant execute on function public.accept_exit_interview(uuid) to authenticated;
grant execute on function public.start_exit_questionnaire(uuid) to authenticated;
grant execute on function public.submit_exit_questionnaire(uuid, text[]) to authenticated;
grant execute on function public.schedule_exit_interview(uuid, timestamptz, text) to authenticated;
grant execute on function public.send_exit_questionnaire(uuid) to authenticated;
grant execute on function public.review_resignation(uuid, date, text) to authenticated;
grant execute on function public.clearance_officer_choices() to authenticated;
grant execute on function public.send_resignation_to_clearance(uuid, uuid[], text) to authenticated;
grant execute on function public.clear_resignation(uuid, text) to authenticated;
grant execute on function public.close_resignation(uuid, boolean) to authenticated;
grant execute on function public.my_clearance_cases() to authenticated;
