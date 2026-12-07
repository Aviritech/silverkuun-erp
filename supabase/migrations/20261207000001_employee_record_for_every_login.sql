-- Every staff login gets an HR employee record, so everyone has the full "My HR" menu (leave, payslips, reviews,
-- training, queries, resignation and the rest).
--
-- Why: "My HR" pages work from the signed-in person's employee record. Logins made by the System Administrator, or
-- by the staff-list import script, had no employee record, so those people only saw policies, payment proofs, the
-- organogram and "Speak up".
--
-- What this does:
--   * Phone and address may be blank for now. Records made here don't know them; HR fills them in.
--   * app.create_employee_record_for(staff_id) makes a record from the login: name split into first/middle/last,
--     the login's department, its home branch (or the branch or region of its first role, or the head office),
--     a job title named after its first role (a title the leave approval chain uses wins), active from the day the
--     login was made. It leaves alone a login that already has a record, or one an HR record is waiting to be
--     linked to (same work email): linking that one is HR's step.
--   * Every existing login without a record gets one now.
--   * public.ensure_my_employee_record() lets a signed-in person get theirs the first time they open the ERP, for
--     logins made after this migration.
--   * HR's "link login" says which record already holds a login, so HR edits that one instead.

alter table public.employees alter column phone drop not null;
alter table public.employees alter column address drop not null;

create or replace function app.create_employee_record_for(p_staff_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff;
  v_id uuid;
  v_branch uuid;
  v_title_name text;
  v_title uuid;
  v_parts text[];
  v_count integer;
  v_in_workflow boolean := app.in_workflow();
begin
  select * into v_staff from public.staff where id = p_staff_id;
  if not found then
    return null;
  end if;
  select id into v_id from public.employees where staff_id = p_staff_id;
  if found then
    return v_id;
  end if;
  -- HR has already entered this person and is waiting to link the login.
  if exists (select 1 from public.employees where work_email = lower(trim(v_staff.email))) then
    return null;
  end if;

  v_branch := coalesce(
    (select id from public.branches where id = v_staff.home_branch_id),
    (select sr.branch_id from public.staff_roles sr
      where sr.staff_id = p_staff_id and sr.branch_id is not null order by sr.granted_at, sr.id limit 1),
    (select b.id from public.staff_roles sr join public.branches b on b.region_id = sr.region_id
      where sr.staff_id = p_staff_id and b.is_active order by sr.granted_at, b.code limit 1),
    (select id from public.branches where is_active order by (code = 'MBM') desc, created_at, code limit 1)
  );
  if v_branch is null then
    return null;
  end if;

  -- A title the leave approval chain knows (Branch Manager, Regional Manager, HR Officer, ...) comes first.
  select r.name into v_title_name
  from public.staff_roles sr join public.roles r on r.code = sr.role_code
  where sr.staff_id = p_staff_id
  order by exists (select 1 from public.job_titles jt where lower(trim(jt.name)) = lower(trim(r.name)) and jt.is_active) desc,
           sr.granted_at, r.name
  limit 1;
  v_title_name := coalesce(v_title_name, 'Staff');

  select id into v_title from public.job_titles where lower(trim(name)) = lower(trim(v_title_name));
  if v_title is null then
    insert into public.job_titles (name) values (v_title_name) returning id into v_title;
  elsif not exists (select 1 from public.job_titles where id = v_title and is_active) then
    -- HR retired that title; use the plain one.
    select id into v_title from public.job_titles where lower(trim(name)) = 'staff';
    if v_title is null then
      insert into public.job_titles (name) values ('Staff') returning id into v_title;
    elsif not exists (select 1 from public.job_titles where id = v_title and is_active) then
      return null;
    end if;
  end if;

  v_parts := regexp_split_to_array(trim(v_staff.full_name), '\s+');
  v_count := coalesce(array_length(v_parts, 1), 0);
  if v_count = 0 or v_parts[1] = '' then
    v_parts := array[split_part(v_staff.email, '@', 1)];
    v_count := 1;
  end if;

  perform app.begin_workflow();
  insert into public.employees (
    branch_id, department_code, job_title_id, employment_type, hire_date, confirmed_on, status,
    first_name, middle_name, last_name, work_email, staff_id, created_by
  ) values (
    v_branch, v_staff.department_code, v_title, 'permanent', v_staff.created_at::date, v_staff.created_at::date, 'active',
    v_parts[1],
    case when v_count > 2 then array_to_string(v_parts[2:v_count - 1], ' ') end,
    v_parts[v_count],
    case when v_staff.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then lower(trim(v_staff.email)) end,
    p_staff_id,
    coalesce((select id from public.staff where id = auth.uid()), p_staff_id)
  )
  returning id into v_id;
  if not v_in_workflow then
    perform app.end_workflow();
  end if;
  return v_id;
end;
$$;
revoke all on function app.create_employee_record_for(uuid) from public, anon, authenticated;

-- Every login that has no employee record yet. Returns how many records were made.
create or replace function app.create_missing_employee_records()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff_id uuid;
  v_made integer := 0;
begin
  for v_staff_id in
    select s.id from public.staff s
    where not exists (select 1 from public.employees e where e.staff_id = s.id)
    order by s.created_at, s.id
  loop
    if app.create_employee_record_for(v_staff_id) is not null then
      v_made := v_made + 1;
    end if;
  end loop;
  return v_made;
end;
$$;
revoke all on function app.create_missing_employee_records() from public, anon, authenticated;

-- The signed-in person's own record, made from their login the first time if they have none.
create or replace function public.ensure_my_employee_record()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.staff where id = auth.uid() and is_active) then
    return null;
  end if;
  return app.create_employee_record_for(auth.uid());
end;
$$;
revoke all on function public.ensure_my_employee_record() from public, anon;
grant execute on function public.ensure_my_employee_record() to authenticated;

-- HR linking a login that already has a record: say which one, so HR edits that record instead.
create or replace function public.link_employee_login(p_employee_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_user_id uuid;
  v_existing text;
  v_created boolean := false;
begin
  select * into v_employee from public.employees where id = p_employee_id for update;
  if not found or not app.has_branch_permission('hr.manage', v_employee.branch_id) then
    raise exception 'employee not found' using errcode = 'no_data_found';
  end if;
  if v_employee.staff_id is not null then
    raise exception 'this employee already has an ERP login' using errcode = 'check_violation';
  end if;
  if v_employee.status not in ('probation', 'active') then
    raise exception 'only current employees can have an ERP login' using errcode = 'check_violation';
  end if;
  if v_employee.work_email is null then
    raise exception 'add a work email first; it is what the employee signs in with' using errcode = 'check_violation';
  end if;

  select id into v_user_id from auth.users where lower(email) = v_employee.work_email;
  if v_user_id is null then
    raise exception 'there is no login for % yet', v_employee.work_email using errcode = 'no_data_found';
  end if;
  select employee_no into v_existing from public.employees where staff_id = v_user_id;
  if v_existing is not null then
    raise exception 'that login already has employee record %; update that record instead', v_existing
      using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  if not exists (select 1 from public.staff where id = v_user_id) then
    insert into public.staff (id, full_name, email, department_code, home_branch_id, must_change_password)
    values (v_user_id, v_employee.first_name || ' ' || v_employee.last_name, v_employee.work_email,
            v_employee.department_code, v_employee.branch_id, true);
    v_created := true;
  end if;
  update public.employees set staff_id = v_user_id where id = p_employee_id;
  perform app.end_workflow();
  return v_created;
end;
$$;

select app.create_missing_employee_records();
