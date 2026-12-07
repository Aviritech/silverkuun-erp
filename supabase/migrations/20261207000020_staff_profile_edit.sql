-- The System Administrator can correct more of a person's profile from Staff access: name, sign-in email, department,
-- home branch, job title and phone.
--
-- Every login now has an HR employee record, and a linked login takes its name, department and branch from that
-- record, so this edits the employee record (which keeps the login in step) and writes a job-history line when the
-- department, branch or job title changes. The sign-in email is changed in Supabase Auth by the app first; this then
-- changes it on the login and the employee record's work email.

create or replace function public.update_staff_profile(
  p_staff_id uuid, p_full_name text, p_email text, p_department_code text, p_home_branch_id uuid,
  p_job_title_id uuid default null, p_phone text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff;
  v_employee public.employees;
  v_parts text[];
  v_count integer;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_in_workflow boolean := app.in_workflow();
begin
  if not app.has_permission('staff.manage') then
    raise exception 'only the System Administrator can edit staff profiles' using errcode = 'insufficient_privilege';
  end if;
  select * into v_staff from public.staff where id = p_staff_id for update;
  if not found then
    raise exception 'staff member not found' using errcode = 'no_data_found';
  end if;

  v_parts := regexp_split_to_array(trim(coalesce(p_full_name, '')), '\s+');
  v_count := coalesce(array_length(v_parts, 1), 0);
  if v_count < 2 or v_parts[1] = '' then
    raise exception 'enter their first and last name' using errcode = 'check_violation';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'enter a valid email address' using errcode = 'check_violation';
  end if;
  if v_email <> lower(v_staff.email) and exists (select 1 from public.staff where lower(email) = v_email and id <> p_staff_id) then
    raise exception 'another login already uses %', v_email using errcode = 'unique_violation';
  end if;
  if v_email <> lower(v_staff.email)
     and not exists (select 1 from auth.users where id = p_staff_id and lower(email) = v_email) then
    raise exception 'change the sign-in email in the login first' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.departments where code = p_department_code) then
    raise exception 'choose a department' using errcode = 'check_violation';
  end if;
  if p_home_branch_id is not null and not exists (select 1 from public.branches where id = p_home_branch_id) then
    raise exception 'choose a branch' using errcode = 'check_violation';
  end if;
  if v_phone is not null and length(v_phone) < 7 then
    raise exception 'enter a phone number of at least 7 digits' using errcode = 'check_violation';
  end if;

  select * into v_employee from public.employees where staff_id = p_staff_id for update;

  perform app.begin_workflow();
  update public.staff
     set full_name = array_to_string(v_parts, ' '), email = v_email, department_code = p_department_code,
         home_branch_id = coalesce(p_home_branch_id, case when v_employee.id is null then null else home_branch_id end)
   where id = p_staff_id;

  if v_employee.id is not null then
    if p_home_branch_id is null then
      raise exception 'choose their branch: their HR record needs one' using errcode = 'check_violation';
    end if;
    if p_job_title_id is not null
       and p_job_title_id is distinct from v_employee.job_title_id
       and not exists (select 1 from public.job_titles where id = p_job_title_id and is_active) then
      raise exception 'that job title is no longer in use' using errcode = 'check_violation';
    end if;
    if v_email <> coalesce(v_employee.work_email, '')
       and exists (select 1 from public.employees where lower(work_email) = v_email and id <> v_employee.id) then
      raise exception 'another employee record already has the work email %', v_email using errcode = 'unique_violation';
    end if;
    update public.employees
       set first_name = v_parts[1],
           middle_name = case when v_count > 2 then array_to_string(v_parts[2:v_count - 1], ' ') end,
           last_name = v_parts[v_count],
           work_email = v_email,
           department_code = p_department_code,
           branch_id = p_home_branch_id,
           job_title_id = coalesce(p_job_title_id, job_title_id),
           phone = coalesce(v_phone, phone)
     where id = v_employee.id
     returning * into v_employee;
    if v_employee.department_code is distinct from (select department_code from public.employee_job_history
                                                     where employee_id = v_employee.id order by recorded_at desc, id desc limit 1)
       or v_employee.branch_id is distinct from (select branch_id from public.employee_job_history
                                                  where employee_id = v_employee.id order by recorded_at desc, id desc limit 1)
       or v_employee.job_title_id is distinct from (select job_title_id from public.employee_job_history
                                                     where employee_id = v_employee.id order by recorded_at desc, id desc limit 1) then
      insert into public.employee_job_history (employee_id, event, effective_date, branch_id, department_code, job_title_id, status, reason)
      values (v_employee.id, 'redeployment', current_date, v_employee.branch_id, v_employee.department_code,
              v_employee.job_title_id, v_employee.status, 'Profile corrected by the System Administrator');
    end if;
  end if;
  if not v_in_workflow then
    perform app.end_workflow();
  end if;
end;
$$;
revoke all on function public.update_staff_profile(uuid, text, text, text, uuid, uuid, text) from public, anon;
grant execute on function public.update_staff_profile(uuid, text, text, text, uuid, uuid, text) to authenticated;

-- The profile fields Staff access shows from the HR record (job title, phone, employee number).
create or replace function public.staff_profile(p_staff_id uuid)
returns table (employee_id uuid, employee_no text, job_title_id uuid, job_title text, phone text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.employee_no, e.job_title_id, t.name, e.phone, e.status::text
  from public.employees e join public.job_titles t on t.id = e.job_title_id
  where e.staff_id = p_staff_id and app.has_permission('staff.read');
$$;
revoke all on function public.staff_profile(uuid) from public, anon;
grant execute on function public.staff_profile(uuid) to authenticated;
