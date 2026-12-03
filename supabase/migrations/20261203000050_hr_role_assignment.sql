-- HR gives employees their ERP roles.
--
-- In the old HR system HR set up new hires' access themselves. Here HR (staff.roles) can give and take away roles on
-- an employee's login, within HR's own scope, alongside the System Administrator (staff.manage). What stays with the
-- System Administrator:
--   * roles that administer the ERP or hand out roles (any role carrying staff.manage, system.manage or staff.roles),
--     so HR can't make anyone an administrator or another role-giver, themselves included;
--   * logins that aren't an employee's, such as an external auditor's;
--   * resetting passwords and switching logins off or on: HR has no write access to public.staff at all.
-- Nobody changes their own roles, as before.

insert into public.permissions (code, description) values
  ('staff.roles', 'Give employees'' logins their roles and take them away (not administrator roles)')
on conflict (code) do nothing;

insert into public.role_permissions (role_code, permission_code) values
  ('hr_officer', 'staff.roles'),
  ('head_of_hr', 'staff.roles')
on conflict do nothing;

-- True when the role administers the ERP or hands out roles, so only a System Administrator may give it.
create or replace function app.is_admin_role(p_role_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.role_permissions rp
    where rp.role_code = p_role_code and rp.permission_code in ('staff.manage', 'system.manage', 'staff.roles')
  );
$$;

-- True when the signed-in staff member holds the permission for the whole of the given scope: a branch, a region, or
-- (both null) the organisation.
create or replace function app.has_scope_permission(p_permission text, p_branch_id uuid, p_region_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_branch_id is not null then app.has_branch_permission(p_permission, p_branch_id)
    else exists (
      select 1 from public.my_permissions() mp
      where mp.permission_code = p_permission
        and ((mp.branch_id is null and mp.region_id is null) or (p_region_id is not null and mp.region_id = p_region_id))
    )
  end;
$$;

-- True when the signed-in HR staff member may give or take away this role on this login.
create or replace function app.can_assign_role(p_staff_id uuid, p_role_code text, p_branch_id uuid, p_region_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_staff_id <> auth.uid()
     and app.has_scope_permission('staff.roles', p_branch_id, p_region_id)
     and not app.is_admin_role(p_role_code)
     and exists (select 1 from public.employees e where e.staff_id = p_staff_id);
$$;

-- True when the login belongs to an employee whose roles the signed-in staff member may see.
create or replace function app.can_see_employee_roles(p_staff_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.employees e
    where e.staff_id = p_staff_id and e.branch_id is not null and app.has_branch_permission('staff.roles', e.branch_id)
  );
$$;

revoke all on function app.is_admin_role(text) from public, anon;
revoke all on function app.has_scope_permission(text, uuid, uuid) from public, anon;
revoke all on function app.can_assign_role(uuid, text, uuid, uuid) from public, anon;
revoke all on function app.can_see_employee_roles(uuid) from public, anon;
grant execute on function app.is_admin_role(text) to authenticated;
grant execute on function app.has_scope_permission(text, uuid, uuid) to authenticated;
grant execute on function app.can_assign_role(uuid, text, uuid, uuid) to authenticated;
grant execute on function app.can_see_employee_roles(uuid) to authenticated;

drop policy if exists "HR reads employees' roles" on public.staff_roles;
create policy "HR reads employees' roles" on public.staff_roles for select to authenticated
  using (app.can_see_employee_roles(staff_id));

drop policy if exists "HR gives employees roles" on public.staff_roles;
create policy "HR gives employees roles" on public.staff_roles for insert to authenticated
  with check (granted_by = auth.uid() and app.can_assign_role(staff_id, role_code, branch_id, region_id));

drop policy if exists "HR takes away employees' roles" on public.staff_roles;
create policy "HR takes away employees' roles" on public.staff_roles for delete to authenticated
  using (app.can_assign_role(staff_id, role_code, branch_id, region_id));
