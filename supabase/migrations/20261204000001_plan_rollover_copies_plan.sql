-- Roll-over copies the plan (sosa, 2026-12-03: "for rollover it should create a new plan with all the previous details
-- and initiate the flow again").
--
-- Until now a roll-over opened a one-off plan holding the capital, at the plan type's standard rate. Now the new plan
-- copies the old one: the same plan type, contribution amount and frequency, interest pay day and interest rate (a
-- special rate the CEO approved carries over). A one-off plan's deposit becomes the amount rolled over. Everything
-- else about the roll-over is unchanged: Operations asks, the Branch Manager approves, the capital (and for Target
-- savings, the earnings if the member chose) moves across, and the old plan closes as matured.
--
-- Only decide_plan_rollover changes. Run after 20261119000140. Safe to run more than once.

-- The Branch Manager approves (and the roll-over happens) or declines with a reason.
create or replace function public.decide_plan_rollover(p_id uuid, p_approve boolean, p_note text)
returns public.plan_rollovers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_on boolean := app.in_workflow();
  v_row public.plan_rollovers;
  v_plan public.member_plans;
  v_capital numeric(16, 2);
  v_earnings numeric(16, 2) := 0;
  v_new_id uuid;
  v_entry_id uuid;
  v_txn_id uuid;
  v_bank uuid;
  v_name text;
begin
  select * into v_row from public.plan_rollovers where id = p_id for update;
  if not found or not app.has_branch_permission('plans.rollover.approve', v_row.branch_id) then
    raise exception 'roll-over not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'this roll-over is already %', v_row.status using errcode = 'check_violation';
  end if;
  if auth.uid() = v_row.requested_by then
    raise exception 'someone other than the officer who asked must approve the roll-over' using errcode = 'insufficient_privilege';
  end if;

  if not p_approve then
    if length(trim(coalesce(p_note, ''))) < 5 then
      raise exception 'give the reason for declining' using errcode = 'check_violation';
    end if;
    perform app.begin_workflow();
    update public.plan_rollovers
       set status = 'declined', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note)
     where id = p_id returning * into v_row;
    if not v_was_on then
      perform app.end_workflow();
    end if;
    return v_row;
  end if;

  v_plan := app.plan_rollover_check(v_row.member_plan_id);
  select coalesce(sum(c.amount), 0) into v_capital
  from public.contributions c where c.member_plan_id = v_plan.id and c.verified_at is not null;
  if v_plan.dividends_at_maturity then
    v_earnings := public.plan_accrued_dividends(v_plan.id, v_plan.maturity_date);
  end if;
  select concat_ws(' ', m.first_name, m.middle_name, m.last_name) into v_name from public.members m where m.id = v_plan.member_id;

  perform app.begin_workflow();

  -- The new plan is a copy of the old one: same plan, same contributions (amount and how often), same interest pay day
  -- and the same rate, a special rate included. A one-off plan's deposit becomes the amount rolled over. It starts on
  -- the old plan's maturity date and runs for the tenure chosen, and from then on it goes through the plan's usual
  -- course again: contributions, the monthly interest schedule, letters and maturity.
  insert into public.member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date,
                                   maturity_date, interest_pay_day)
  values (v_plan.member_id, v_plan.branch_id, v_plan.plan_type,
          case when v_plan.contribution_frequency = 'one_off'
               then v_capital + case when v_row.include_earnings then v_earnings else 0 end
               else v_plan.contribution_amount end,
          v_plan.contribution_frequency, v_plan.maturity_date,
          (v_plan.maturity_date + make_interval(months => v_row.tenure_months))::date, v_plan.interest_pay_day)
  returning id into v_new_id;
  update public.member_plans
     set rolled_over_from = v_plan.id, interest_rate = v_plan.interest_rate, special_rate_request_id = v_plan.special_rate_request_id
   where id = v_new_id;

  -- The capital moves across.
  insert into public.contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method, reference, notes)
  values (v_plan.id, v_plan.member_id, v_plan.branch_id, 'plan_transfer', -v_capital, v_plan.maturity_date, 'plan_transfer',
          v_row.rollover_no, 'Capital rolled over into a new plan');
  insert into public.contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method, reference, notes)
  values (v_new_id, v_plan.member_id, v_plan.branch_id, 'plan_transfer', v_capital, v_plan.maturity_date, 'plan_transfer',
          v_row.rollover_no, 'Capital rolled over from the matured plan');

  if v_earnings > 0 and v_row.include_earnings then
    -- Earnings join the capital: they become the member's savings.
    insert into public.contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method, reference, notes)
    values (v_new_id, v_plan.member_id, v_plan.branch_id, 'plan_transfer', v_earnings, v_plan.maturity_date, 'plan_transfer',
            v_row.rollover_no, 'Dividends earned on the matured plan, rolled over with the capital');
    insert into public.journal_entries (branch_id, entry_date, description, source, status, created_by, posted_by, posted_at)
    values (v_plan.branch_id, current_date, v_row.rollover_no || ' Target savings dividends rolled over with the capital for ' || v_name,
            'rollover', 'draft', auth.uid(), null, null)
    returning id into v_entry_id;
    insert into public.journal_lines (entry_id, line_no, account_code, debit, member_id, description)
    values (v_entry_id, 1, '2140', v_earnings, v_plan.member_id, 'Dividends due at maturity');
    insert into public.journal_lines (entry_id, line_no, account_code, credit, member_id, plan_type, description)
    values (v_entry_id, 2, '2110', v_earnings, v_plan.member_id, v_plan.plan_type, 'Dividends rolled into savings');
    -- Left as a draft: it credits the member, so the Receipts Confirmation Accountant posts it.
    perform app.assert_balanced(v_entry_id);
  elsif v_earnings > 0 then
    -- Capital only: the earnings are paid out through Accounts.
    select b.id into v_bank from public.bank_accounts b
    where b.branch_id = v_plan.branch_id and b.is_active and b.kind = 'bank'
    order by b.created_at limit 1;
    if v_bank is null then
      raise exception 'the branch has no bank account to pay the dividends from' using errcode = 'check_violation';
    end if;
    insert into public.finance_transactions
      (direction, transaction_type, txn_date, amount, bank_account_id, member_id, counterparty, description, plan_rollover_id)
    values ('payment', 'roi_payment', current_date, v_earnings, v_bank, v_plan.member_id, v_name,
            'Target savings dividends at maturity (' || v_row.rollover_no || ', capital rolled over)', v_row.id)
    returning id into v_txn_id;
    -- Raised by the system, not by the Branch Manager, so Accounts reviews and submits it.
    update public.finance_transactions set created_by = null where id = v_txn_id;
  end if;

  update public.member_plans set status = 'matured', closed_at = now() where id = v_plan.id;

  update public.plan_rollovers
     set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), ''),
         capital = v_capital, earnings = v_earnings, new_plan_id = v_new_id, journal_entry_id = v_entry_id, payout_txn_id = v_txn_id
   where id = p_id returning * into v_row;

  if not v_was_on then
    perform app.end_workflow();
  end if;
  return v_row;
end;
$$;
revoke all on function public.decide_plan_rollover(uuid, boolean, text) from public, anon;
grant execute on function public.decide_plan_rollover(uuid, boolean, text) to authenticated;
