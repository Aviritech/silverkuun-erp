-- Accounts sends any other receipt (refunds and the like) for confirmation, and member receipts Accounts keys in go
-- straight to the Receipts Confirmation Accountant (sosa, 2026-12-11: "add a way for accounts to push receipts to
-- confirmation for stuff like refunds and all, not just contributions and top ups").
--
--   * New receipt type "Refund received". It credits branch and administration costs (5300), since a refund usually
--     gives back money spent; the posting rule can be changed in Accounts > Settings like any other.
--   * Member savings and capital receipts keyed in by Accounts no longer wait for Operations to check them before they
--     are confirmed. Operations can still check them while they wait.
--   * Receipts are raised in Accounts > Receipts & payments > New receipt and sent for confirmation as before; they
--     now also show on Accounts > Receipts to confirm.

insert into public.posting_rules (transaction_type, name, direction, debit_account, credit_account, interest_account, requires_member, sort_order)
values ('refund_received', 'Refund received', 'receipt', null, '5300', null, false, 65)
on conflict (transaction_type) do nothing;

-- Same as before, without waiting for Operations' check.
create or replace function public.approve_finance_transaction(p_id uuid)
returns public.finance_transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_txn public.finance_transactions;
begin
  select * into v_txn from public.finance_transactions where id = p_id for update;
  if not found or not app.has_branch_permission('accounts.read', v_txn.branch_id) then
    raise exception 'transaction not found' using errcode = 'no_data_found';
  end if;
  if not app.may_decide_transaction(v_txn, true) then
    if app.receipt_credits_member(v_txn) then
      raise exception 'only the Receipts Confirmation Accountant can credit a member''s account' using errcode = 'insufficient_privilege';
    end if;
    raise exception 'you can''t approve this transaction' using errcode = 'insufficient_privilege';
  end if;
  if v_txn.status <> 'submitted' then
    raise exception 'only submitted transactions can be approved' using errcode = 'check_violation';
  end if;
  if auth.uid() in (v_txn.created_by, v_txn.submitted_by) then
    raise exception 'you prepared this transaction, so someone else must approve it' using errcode = 'insufficient_privilege';
  end if;

  perform app.begin_workflow();
  update public.finance_transactions
     set status = 'approved', approved_by = auth.uid(), approved_at = now()
   where id = p_id;
  perform app.end_workflow();

  -- Receipts post as soon as they are confirmed; payments wait for proof that the money went out.
  if v_txn.direction = 'receipt' then
    perform app.post_finance_transaction(p_id);
  end if;

  select * into v_txn from public.finance_transactions where id = p_id;
  return v_txn;
end;
$$;
