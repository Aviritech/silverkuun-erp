-- HR can change a person's email from their HR record (Edit profile), even after they have an ERP login.
--
-- The work email of a linked record is the person's sign-in email, so changing it changes three places: the HR record,
-- the ERP login (public.staff) and the Supabase Auth login. This function changes the first two, after checking that
-- the caller may manage HR for the person's branch and that no other login or record already uses the email. The app
-- then changes the Auth login (it needs the service key); if that fails, it calls this function again with the old
-- email to put it back.

create or replace function public.change_employee_sign_in_email(p_employee_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_in_workflow boolean := app.in_workflow();
begin
  select * into v_employee from public.employees where id = p_employee_id for update;
  if not found or not app.has_branch_permission('hr.manage', v_employee.branch_id) then
    raise exception 'employee not found' using errcode = 'no_data_found';
  end if;
  if v_employee.staff_id is null then
    raise exception 'this employee has no ERP login; edit the work email on the form' using errcode = 'check_violation';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'enter a valid email address' using errcode = 'check_violation';
  end if;
  if v_email = coalesce(v_employee.work_email, '') then
    return;
  end if;
  if exists (select 1 from public.staff where lower(email) = v_email and id <> v_employee.staff_id)
     or exists (select 1 from auth.users where lower(email) = v_email and id <> v_employee.staff_id) then
    raise exception 'another login already uses %', v_email using errcode = 'unique_violation';
  end if;
  if exists (select 1 from public.employees where lower(work_email) = v_email and id <> v_employee.id) then
    raise exception 'another employee record already has the work email %', v_email using errcode = 'unique_violation';
  end if;

  perform app.begin_workflow();
  update public.staff set email = v_email where id = v_employee.staff_id;
  update public.employees set work_email = v_email where id = v_employee.id;
  if not v_in_workflow then
    perform app.end_workflow();
  end if;
end;
$$;
revoke all on function public.change_employee_sign_in_email(uuid, text) from public, anon;
grant execute on function public.change_employee_sign_in_email(uuid, text) to authenticated;
