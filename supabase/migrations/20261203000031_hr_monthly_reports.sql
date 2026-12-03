-- Human Resources: monthly reports. Each employee hands in one report a month; a reviewer reads it and comments.
--
-- How a report moves through the system
--   employee submits (a document, with a title and summary) ──▶ submitted ──reviewer comments──▶ reviewed
--   submitting again for the same month replaces the document, title and summary and clears the review
--   the employee can delete their report only until it has been reviewed
--
--   * One report per employee per month. The month is stored as its first day and can't be in the future.
--   * Reviewers are HR (hr.read) and department and branch heads (performance.review) for the employee's branch.
--     Nobody reviews their own report.
--   * The document lives in the private "hr-documents" bucket under the employee's own folder
--     (<employee_id>/monthly-reports/<file>). Employees can already add files to their own folder (see the leave
--     migration, for medical certificates); this migration lets heads without hr.read download the report files of
--     the people they review, and nothing else in those folders.
--   * Department and branch heads can't read employee records, so public.monthly_report_people() gives reviewers
--     names, numbers and where people work, for the branches they review.

-- Monthly reports are often written in Word.
update storage.buckets
   set allowed_mime_types = array(
     select distinct unnest(coalesce(allowed_mime_types, '{}') || array[
       'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
     ])
   )
 where id = 'hr-documents';

create table if not exists public.monthly_reports (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  period date not null check (extract(day from period) = 1),
  title text check (title is null or length(title) <= 200),
  summary text check (summary is null or length(summary) <= 4000),
  file_name text not null,
  storage_path text not null,
  mime_type text not null check (mime_type in (
    'application/pdf', 'image/jpeg', 'image/png',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  review_comment text,
  reviewed_by uuid references public.staff (id),
  reviewed_at timestamptz,
  unique (employee_id, period),
  constraint monthly_reports_review_fields check (
    (reviewed_at is null) = (reviewed_by is null) and (reviewed_at is null) = (review_comment is null)
  )
);
create index if not exists monthly_reports_period_idx on public.monthly_reports (period);

-- Reports are written only by the functions below. Deleting is allowed (by row level security) to the employee, and
-- only before the report is reviewed.
create or replace function app.monthly_reports_guard()
returns trigger
language plpgsql
as $$
begin
  if app.in_workflow() then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.reviewed_at is not null then
      raise exception 'this report has been reviewed; submit it again to replace it' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  raise exception 'reports are submitted and reviewed with the buttons on the reports page'
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists monthly_reports_guard on public.monthly_reports;
create trigger monthly_reports_guard
  before insert or update or delete on public.monthly_reports
  for each row execute function app.monthly_reports_guard();

-- True when the signed-in staff member may review (and so read) this employee's reports.
create or replace function app.can_review_monthly_reports_of(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_branch_permission('hr.read', app.employee_branch(p_employee_id))
      or app.has_branch_permission('performance.review', app.employee_branch(p_employee_id));
$$;
revoke all on function app.can_review_monthly_reports_of(uuid) from public, anon;
grant execute on function app.can_review_monthly_reports_of(uuid) to authenticated;

-- The signed-in employee hands in their report for a month, or replaces the one they handed in. The document is
-- uploaded first, into their own folder; leave the file out when resubmitting to keep the current one.
create or replace function public.submit_monthly_report(
  p_period date,
  p_title text,
  p_summary text,
  p_file_name text default null,
  p_storage_path text default null,
  p_mime_type text default null,
  p_size_bytes integer default null
)
returns public.monthly_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees := app.employee_of(auth.uid());
  v_period date := date_trunc('month', p_period)::date;
  v_row public.monthly_reports;
  v_has_file boolean := p_storage_path is not null;
begin
  if v_employee.id is null then
    raise exception 'your login isn''t linked to a current employee record; ask HR' using errcode = 'no_data_found';
  end if;
  if p_period is null then
    raise exception 'choose the month the report is for' using errcode = 'check_violation';
  end if;
  if v_period > date_trunc('month', current_date)::date then
    raise exception 'you can''t submit a report for a future month' using errcode = 'check_violation';
  end if;
  if v_has_file and (
    p_storage_path not like v_employee.id::text || '/monthly-reports/%'
    or p_storage_path like '%..%'
    or p_file_name is null or p_mime_type is null or p_size_bytes is null
  ) then
    raise exception 'the report document must be uploaded to your own folder' using errcode = 'insufficient_privilege';
  end if;

  select * into v_row from public.monthly_reports where employee_id = v_employee.id and period = v_period for update;
  if not found and not v_has_file then
    raise exception 'attach your report document' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  if v_row.id is null then
    insert into public.monthly_reports (employee_id, period, title, summary, file_name, storage_path, mime_type, size_bytes)
    values (v_employee.id, v_period, nullif(trim(p_title), ''), nullif(trim(p_summary), ''),
            left(p_file_name, 200), p_storage_path, p_mime_type, p_size_bytes)
    returning * into v_row;
  else
    -- A changed report needs a fresh review.
    update public.monthly_reports
       set title = nullif(trim(p_title), ''),
           summary = nullif(trim(p_summary), ''),
           file_name = case when v_has_file then left(p_file_name, 200) else file_name end,
           storage_path = case when v_has_file then p_storage_path else storage_path end,
           mime_type = case when v_has_file then p_mime_type else mime_type end,
           size_bytes = case when v_has_file then p_size_bytes else size_bytes end,
           updated_at = now(),
           review_comment = null,
           reviewed_by = null,
           reviewed_at = null
     where id = v_row.id
     returning * into v_row;
  end if;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- A reviewer comments on a report. Commenting again replaces the earlier comment.
create or replace function public.review_monthly_report(p_report_id uuid, p_comment text)
returns public.monthly_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.monthly_reports;
begin
  select * into v_row from public.monthly_reports where id = p_report_id for update;
  if not found or not app.can_review_monthly_reports_of(v_row.employee_id) then
    raise exception 'report not found' using errcode = 'no_data_found';
  end if;
  -- Internal auditors read reports (hr.read) but stay read-only: reviewing needs hr.manage or performance.review.
  if not (app.has_branch_permission('hr.manage', app.employee_branch(v_row.employee_id))
          or app.has_branch_permission('performance.review', app.employee_branch(v_row.employee_id))) then
    raise exception 'you can read this report but not review it' using errcode = 'insufficient_privilege';
  end if;
  if app.is_own_employee_record(v_row.employee_id) then
    raise exception 'you can''t review your own report' using errcode = 'insufficient_privilege';
  end if;
  if p_comment is null or length(trim(p_comment)) = 0 then
    raise exception 'write a comment' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  update public.monthly_reports
     set review_comment = left(trim(p_comment), 2000), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_report_id
   returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- Reviewers can't read employee records unless they hold hr.read. This gives them, for the branches whose reports
-- they review, names and where people work, and nothing else from the record.
create or replace function public.monthly_report_people()
returns table (
  id uuid, full_name text, employee_no text, branch_id uuid, department_code text, status public.employee_status,
  is_me boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.first_name || ' ' || e.last_name, e.employee_no, e.branch_id, e.department_code, e.status,
         e.staff_id is not distinct from auth.uid()
  from public.employees e
  where app.has_branch_permission('hr.read', e.branch_id)
     or app.has_branch_permission('performance.review', e.branch_id)
  order by e.first_name, e.last_name;
$$;

-- ---------------------------------------------------------------------------
-- Audit and row level security
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.monthly_reports'::regclass) then
    perform app.enable_audit('public.monthly_reports');
  end if;
end;
$$;

alter table public.monthly_reports enable row level security;

drop policy if exists "the employee and reviewers see monthly reports" on public.monthly_reports;
create policy "the employee and reviewers see monthly reports" on public.monthly_reports for select to authenticated
  using (app.is_own_employee_record(employee_id) or app.can_review_monthly_reports_of(employee_id));
drop policy if exists "employees delete their unreviewed reports" on public.monthly_reports;
create policy "employees delete their unreviewed reports" on public.monthly_reports for delete to authenticated
  using (app.is_own_employee_record(employee_id) and reviewed_at is null);
-- Inserts and updates go through public.submit_monthly_report() and public.review_monthly_report().

-- Heads without hr.read download the report documents of the people they review. HR readers and the employee
-- already read the whole folder.
create or replace function app.can_read_monthly_report_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.monthly_reports r
    where r.storage_path = p_name and app.can_review_monthly_reports_of(r.employee_id)
  );
$$;
revoke all on function app.can_read_monthly_report_file(text) from public, anon;
grant execute on function app.can_read_monthly_report_file(text) to authenticated;

drop policy if exists "reviewers download monthly report documents" on storage.objects;
create policy "reviewers download monthly report documents" on storage.objects for select to authenticated
  using (bucket_id = 'hr-documents' and app.can_read_monthly_report_file(name));

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function public.submit_monthly_report(date, text, text, text, text, text, integer) from public, anon;
revoke all on function public.review_monthly_report(uuid, text) from public, anon;
revoke all on function public.monthly_report_people() from public, anon;
grant execute on function public.submit_monthly_report(date, text, text, text, text, text, integer) to authenticated;
grant execute on function public.review_monthly_report(uuid, text) to authenticated;
grant execute on function public.monthly_report_people() to authenticated;
