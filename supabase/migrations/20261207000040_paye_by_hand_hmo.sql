-- PAYE entered by hand, and HMO as a recurring deduction (as in the old HR system).
--
--   * employees.monthly_paye: the employee's usual monthly PAYE, typed in by HR. Blank means payroll works it out
--     from the PAYE bands, as before.
--   * A payroll adjustment of kind 'paye' sets one employee's PAYE for that month only (0 allowed). It wins over both.
--   * payroll_lines.paye_basis says which of the three was used: bands, by_hand or this_month.
--   * employee_deductions kind 'hmo': a monthly HMO (health insurance) deduction, posted like the other deductions.
--
-- Re-runnable.

alter table public.employees add column if not exists monthly_paye numeric(14, 2);
alter table public.employees drop constraint if exists employees_monthly_paye_check;
alter table public.employees add constraint employees_monthly_paye_check check (monthly_paye is null or monthly_paye >= 0);
comment on column public.employees.monthly_paye is
  'Usual monthly PAYE entered by hand. Null: worked out from the PAYE bands in the payroll settings.';

alter table public.payroll_lines add column if not exists paye_basis text not null default 'bands';
alter table public.payroll_lines drop constraint if exists payroll_lines_paye_basis_check;
alter table public.payroll_lines
  add constraint payroll_lines_paye_basis_check check (paye_basis in ('bands', 'by_hand', 'this_month'));

alter table public.employee_deductions drop constraint if exists employee_deductions_kind_check;
alter table public.employee_deductions
  add constraint employee_deductions_kind_check
  check (kind in ('salary_advance', 'staff_loan', 'cooperative', 'union_dues', 'hmo', 'other'));

alter table public.payroll_adjustments drop constraint if exists payroll_adjustments_kind_check;
alter table public.payroll_adjustments
  add constraint payroll_adjustments_kind_check
  check (kind in ('bonus', 'overtime', 'arrears', 'allowance', 'deduction', 'paye'));
-- PAYE for a month may be 0; everything else stays above 0.
alter table public.payroll_adjustments drop constraint if exists payroll_adjustments_amount_check;
alter table public.payroll_adjustments
  add constraint payroll_adjustments_amount_check check (amount > 0 or (kind = 'paye' and amount = 0));
-- One PAYE figure per person per run.
create unique index if not exists payroll_adjustments_one_paye_idx
  on public.payroll_adjustments (run_id, employee_id) where kind = 'paye';

-- As in 20261022000003_hr_payroll.sql, with PAYE amounts set by hand never taxed as pay.
create or replace function app.payroll_adjustments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.in_workflow() then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'remove the adjustment and add it again' using errcode = 'insufficient_privilege';
  end if;
  if (select status from public.payroll_runs where id = coalesce(new.run_id, old.run_id)) <> 'draft' then
    raise exception 'adjustments change only while the run is a draft' using errcode = 'check_violation';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    if new.kind in ('deduction', 'paye') then
      new.taxable := false;
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

-- As in 20261203000010_hr_staff_queries.sql (closed queries' deductions), plus PAYE entered by hand.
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
  v_paye_this_month numeric;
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
    select coalesce(sum(amount) filter (where kind not in ('deduction', 'paye') and taxable), 0),
           coalesce(sum(amount) filter (where kind not in ('deduction', 'paye') and not taxable), 0)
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
    v_line.paye_basis := 'bands';

    -- PAYE entered by hand: this month's amount on the run first, then the employee's usual monthly amount.
    select sum(amount) into v_paye_this_month from public.payroll_adjustments
    where run_id = p_run_id and employee_id = v_employee.id and kind = 'paye';
    if v_paye_this_month is not null then
      v_line.paye := v_paye_this_month;
      v_line.paye_basis := 'this_month';
    elsif v_employee.monthly_paye is not null then
      v_line.paye := v_employee.monthly_paye;
      v_line.paye_basis := 'by_hand';
    end if;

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
