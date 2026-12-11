-- Member receipts go straight to the Receipts Confirmation Accountant (sosa, 2026-12-11: "any receipts for confirmation
-- should go straight to Naimat ... that includes recorded contributions, operations should be able to upload receipts
-- as well").
--
-- Before: proof sent ──▶ Accounts accepts ──▶ inflow to the branch ──▶ officer logs ──▶ Branch Manager verifies
--         ──▶ Accounts raises the receipt in Savings pay-ins ──▶ Receipts Confirmation Accountant approves (posts).
-- Now:    receipt uploaded ──▶ Receipts Confirmation Accountant confirms ──▶ contribution on the plan + receipt posted.
--
--   * Payment receipts (client_payment_proofs) can be uploaded by the staff member who brought the client in, as
--     before, and now also by Operations (contributions.record) for any member of their branch.
--   * Only the holder of accounts.members.credit (the Receipts Confirmation Accountant) confirms or rejects them.
--     Confirming names the plan and the account the money reached, records the contribution (already verified),
--     and raises and posts the receipt in one step. The uploader counts as the preparer, so four eyes still apply:
--     nobody confirms a receipt they uploaded.
--   * Contributions already recorded in a branch (for example from an inflow the branch logged, or recorded before
--     this change) can also be confirmed straight away by the Receipts Confirmation Accountant, without waiting for the
--     Branch Manager or Savings pay-ins. The old path still works for anything already part way along it.

-- ---------------------------------------------------------------------------
-- Proofs now end in a posted receipt
-- ---------------------------------------------------------------------------

alter table public.client_payment_proofs
  add column if not exists contribution_id uuid unique references public.contributions (id),
  add column if not exists transaction_id uuid unique references public.finance_transactions (id);

alter table public.client_payment_proofs drop constraint if exists client_payment_proofs_accepted;
alter table public.client_payment_proofs add constraint client_payment_proofs_accepted
  check ((status = 'accepted') = (top_up_request_id is not null or transaction_id is not null));

comment on table public.client_payment_proofs is
  'Receipts (proof of a member''s payment) uploaded by staff or Operations. The Receipts Confirmation Accountant confirms them, which records the contribution and posts the receipt.';

-- Operations can see the receipts uploaded for their branch, not only their own.
drop policy if exists "senders and accounts see client payment proofs" on public.client_payment_proofs;
create policy "senders and accounts see client payment proofs" on public.client_payment_proofs for select to authenticated
  using (
    submitted_by = auth.uid()
    or app.has_branch_permission('accounts.read', branch_id)
    or app.has_branch_permission('contributions.record', branch_id)
  );

-- ---------------------------------------------------------------------------
-- Uploading: the client's staff member, or Operations in the member's branch
-- ---------------------------------------------------------------------------

create or replace function public.submit_client_payment_proof(
  p_member_id uuid, p_amount numeric, p_paid_on date, p_payment_method text, p_reference text, p_inflow_type text,
  p_member_plan_id uuid, p_note text, p_file_name text, p_storage_path text, p_mime_type text, p_size_bytes integer
)
returns public.client_payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.members;
  v_plan public.member_plans;
  v_row public.client_payment_proofs;
begin
  if auth.uid() is null or not exists (select 1 from public.staff where id = auth.uid() and is_active) then
    raise exception 'sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into v_member from public.members where id = p_member_id;
  if not found or (
    v_member.introduced_by is distinct from auth.uid()
    and not app.has_branch_permission('contributions.record', v_member.branch_id)
  ) then
    raise exception 'you can only send receipts for clients you brought in, or for members of your branch'
      using errcode = 'insufficient_privilege';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'enter the amount the client paid' using errcode = 'check_violation';
  end if;
  if p_paid_on is null or p_paid_on > current_date then
    raise exception 'the date paid can''t be in the future' using errcode = 'check_violation';
  end if;
  if p_payment_method is null or p_payment_method not in ('bank_transfer', 'cash', 'pos', 'cheque') then
    raise exception 'choose how it was paid' using errcode = 'check_violation';
  end if;
  if p_inflow_type is null or p_inflow_type not in ('contribution', 'top_up') then
    raise exception 'say what the money is for: a regular contribution or a top up' using errcode = 'check_violation';
  end if;
  if p_member_plan_id is not null then
    select * into v_plan from public.member_plans where id = p_member_plan_id;
    if not found or v_plan.member_id <> p_member_id or v_plan.status <> 'active' then
      raise exception 'choose one of the client''s active plans' using errcode = 'check_violation';
    end if;
  end if;
  if p_storage_path is null
     or app.storage_path_branch(p_storage_path) is distinct from v_member.branch_id
     or (storage.foldername(p_storage_path))[2] is distinct from auth.uid()::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'client-payment-proofs' and o.name = p_storage_path) then
    raise exception 'upload the proof of payment first' using errcode = 'check_violation';
  end if;
  if p_mime_type is null or p_mime_type not in ('application/pdf', 'image/jpeg', 'image/png') then
    raise exception 'upload a PDF, JPEG or PNG' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  insert into public.client_payment_proofs (
    proof_no, member_id, branch_id, member_plan_id, amount, paid_on, payment_method, reference, inflow_type, note,
    file_name, storage_path, mime_type, size_bytes, submitted_by
  ) values (
    'PRF-' || lpad(nextval('public.client_payment_proof_no_seq')::text, 6, '0'), p_member_id, v_member.branch_id,
    p_member_plan_id, p_amount, p_paid_on, p_payment_method, nullif(trim(coalesce(p_reference, '')), ''), p_inflow_type,
    nullif(trim(coalesce(p_note, '')), ''), left(coalesce(nullif(trim(p_file_name), ''), 'proof'), 200), p_storage_path,
    p_mime_type, greatest(coalesce(p_size_bytes, 1), 1), auth.uid()
  ) returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Raising and posting the receipt for a contribution, as the Receipts Confirmation Accountant
-- ---------------------------------------------------------------------------

-- The contribution must be a savings payment (regular or top up) on an active plan with no receipt yet. It is verified
-- if it wasn't, and a member savings receipt is raised from the chosen account, approved by the caller and posted.
-- p_prepared_by is who brought the money in (uploader or recorder): the receipt shows them as its preparer.
create or replace function app.confirm_contribution_receipt(
  p_contribution_id uuid, p_bank_account_id uuid, p_prepared_by uuid, p_prepared_at timestamptz, p_description text
)
returns public.finance_transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contributions;
  v_bank public.bank_accounts;
  v_txn public.finance_transactions;
begin
  select * into v_c from public.contributions where id = p_contribution_id for update;
  if not found then
    raise exception 'contribution not found' using errcode = 'no_data_found';
  end if;
  if v_c.kind::text not in ('scheduled', 'top_up') then
    raise exception 'only regular contributions and top ups are confirmed here' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.finance_transactions t where t.contribution_id = v_c.id and t.status <> 'rejected') then
    raise exception 'Accounts already has a receipt for this payment' using errcode = 'check_violation';
  end if;
  select * into v_bank from public.bank_accounts where id = p_bank_account_id;
  if not found or v_bank.branch_id <> v_c.branch_id or not v_bank.is_active then
    raise exception 'choose one of the branch''s active accounts the money reached' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  if v_c.verified_at is null then
    update public.contributions set verified_by = auth.uid(), verified_at = now() where id = v_c.id returning * into v_c;
  end if;
  perform app.end_workflow();

  begin
    insert into public.finance_transactions (
      direction, transaction_type, bank_account_id, branch_id, txn_date, amount, member_id, member_plan_id, reference,
      description, contribution_id
    ) values (
      'receipt', 'member_savings', v_bank.id, v_bank.branch_id, v_c.paid_on, v_c.amount, v_c.member_id, v_c.member_plan_id,
      v_c.reference, p_description, v_c.id
    ) returning * into v_txn;
  exception when unique_violation then
    raise exception 'a receipt with reference % is already on that account: check it isn''t the same payment', v_c.reference
      using errcode = 'check_violation';
  end;

  perform app.begin_workflow();
  update public.finance_transactions
     set status = 'approved', created_by = p_prepared_by,
         submitted_by = p_prepared_by, submitted_at = coalesce(p_prepared_at, now()),
         approved_by = auth.uid(), approved_at = now()
   where id = v_txn.id;
  perform app.end_workflow();

  perform app.post_finance_transaction(v_txn.id);
  select * into v_txn from public.finance_transactions where id = v_txn.id;
  return v_txn;
end;
$$;
revoke all on function app.confirm_contribution_receipt(uuid, uuid, uuid, timestamptz, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Confirming and rejecting uploaded receipts
-- ---------------------------------------------------------------------------

-- The Receipts Confirmation Accountant has checked the money arrived: record it on the plan and post the receipt.
-- What it is for and the plan default to what the uploader said.
create or replace function public.accept_client_payment_proof(
  p_id uuid, p_bank_account_id uuid, p_inflow_type text default null, p_member_plan_id uuid default null, p_note text default null
)
returns public.client_payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.client_payment_proofs;
  v_member public.members;
  v_plan public.member_plans;
  v_type text;
  v_sender text;
  v_contribution_id uuid;
  v_txn public.finance_transactions;
begin
  select * into v_row from public.client_payment_proofs where id = p_id for update;
  if not found or not app.has_branch_permission('accounts.read', v_row.branch_id) then
    raise exception 'payment receipt not found' using errcode = 'no_data_found';
  end if;
  if not app.has_branch_permission('accounts.members.credit', v_row.branch_id) then
    raise exception 'only the Receipts Confirmation Accountant can confirm a member''s receipt' using errcode = 'insufficient_privilege';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'this receipt isn''t waiting for confirmation any more' using errcode = 'check_violation';
  end if;
  if v_row.submitted_by = auth.uid() then
    raise exception 'you sent this receipt, so you can''t confirm it' using errcode = 'insufficient_privilege';
  end if;
  select * into v_member from public.members where id = v_row.member_id;
  if v_member.status <> 'approved' then
    raise exception 'the client''s member file isn''t approved yet; confirm the receipt once the Branch Manager approves it'
      using errcode = 'check_violation';
  end if;
  v_type := coalesce(nullif(trim(coalesce(p_inflow_type, '')), ''), v_row.inflow_type);
  if v_type not in ('contribution', 'top_up') then
    raise exception 'say what the money is for: a regular contribution or a top up' using errcode = 'check_violation';
  end if;
  select * into v_plan from public.member_plans where id = coalesce(p_member_plan_id, v_row.member_plan_id);
  if not found or v_plan.member_id <> v_row.member_id or v_plan.status <> 'active' then
    raise exception 'choose the member''s active plan the money is for' using errcode = 'check_violation';
  end if;
  select full_name into v_sender from public.staff where id = v_row.submitted_by;

  perform app.begin_workflow();
  insert into public.contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method, reference, notes)
  values (
    v_plan.id, v_plan.member_id, v_plan.branch_id,
    (case v_type when 'top_up' then 'top_up' else 'scheduled' end)::public.contribution_kind,
    v_row.amount, v_row.paid_on, v_row.payment_method, v_row.reference,
    concat_ws(' · ', 'Receipt ' || v_row.proof_no || ' sent by ' || v_sender, nullif(trim(coalesce(p_note, '')), ''))
  ) returning id into v_contribution_id;
  -- The guard stamps the confirmer as recorder; the person who brought the money in recorded it.
  update public.contributions set recorded_by = v_row.submitted_by, recorded_at = v_row.submitted_at where id = v_contribution_id;
  perform app.end_workflow();

  v_txn := app.confirm_contribution_receipt(
    v_contribution_id, p_bank_account_id, v_row.submitted_by, v_row.submitted_at,
    (case v_type when 'top_up' then 'Top-up' else 'Contribution' end) || ' from '
      || concat_ws(' ', v_member.first_name, v_member.middle_name, v_member.last_name) || ' (receipt ' || v_row.proof_no || ')'
  );

  perform app.begin_workflow();
  update public.client_payment_proofs
     set status = 'accepted', decided_by = auth.uid(), decided_at = now(), inflow_type = v_type, member_plan_id = v_plan.id,
         decision_note = nullif(trim(coalesce(p_note, '')), ''), contribution_id = v_contribution_id, transaction_id = v_txn.id
   where id = p_id returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- The money isn't there, or the receipt is wrong: back to the uploader with the reason.
create or replace function public.reject_client_payment_proof(p_id uuid, p_reason text)
returns public.client_payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.client_payment_proofs;
begin
  select * into v_row from public.client_payment_proofs where id = p_id for update;
  if not found or not app.has_branch_permission('accounts.read', v_row.branch_id) then
    raise exception 'payment receipt not found' using errcode = 'no_data_found';
  end if;
  if not app.has_branch_permission('accounts.members.credit', v_row.branch_id) then
    raise exception 'only the Receipts Confirmation Accountant can reject a member''s receipt' using errcode = 'insufficient_privilege';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'this receipt isn''t waiting for confirmation any more' using errcode = 'check_violation';
  end if;
  if v_row.submitted_by = auth.uid() then
    raise exception 'you sent this receipt, so you can''t decide on it' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'say why, so the sender can put it right' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.client_payment_proofs
     set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_reason)
   where id = p_id returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Contributions already recorded in a branch: confirm them straight away
-- ---------------------------------------------------------------------------

create or replace function public.confirm_branch_contribution(p_contribution_id uuid, p_bank_account_id uuid)
returns public.finance_transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contributions;
  v_name text;
begin
  select * into v_c from public.contributions where id = p_contribution_id;
  if not found or not app.has_branch_permission('accounts.read', v_c.branch_id) then
    raise exception 'contribution not found' using errcode = 'no_data_found';
  end if;
  if not app.has_branch_permission('accounts.members.credit', v_c.branch_id) then
    raise exception 'only the Receipts Confirmation Accountant can confirm a member''s receipt' using errcode = 'insufficient_privilege';
  end if;
  if v_c.recorded_by = auth.uid() then
    raise exception 'you recorded this payment, so you can''t confirm it' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.contributions r where r.reverses_id = v_c.id) then
    raise exception 'this payment was reversed' using errcode = 'check_violation';
  end if;
  select concat_ws(' ', m.first_name, m.middle_name, m.last_name) into v_name from public.members m where m.id = v_c.member_id;
  return app.confirm_contribution_receipt(
    v_c.id, p_bank_account_id, v_c.recorded_by, v_c.recorded_at,
    (case v_c.kind::text when 'top_up' then 'Top-up' else 'Contribution' end) || ' from ' || v_name
  );
end;
$$;
revoke all on function public.confirm_branch_contribution(uuid, uuid) from public, anon;
grant execute on function public.confirm_branch_contribution(uuid, uuid) to authenticated;

-- Regular contributions and top ups recorded in branches that have no receipt yet, verified or not.
create or replace function public.contributions_to_confirm()
returns table (
  id uuid, member_id uuid, member_name text, membership_no text, branch_id uuid, branch_name text, member_plan_id uuid,
  plan_name text, kind text, amount numeric, paid_on date, payment_method text, reference text, notes text,
  recorded_by uuid, recorded_by_name text, recorded_at timestamptz, verified_at timestamptz, inflow_no text,
  inflow_bank_account_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.member_id, concat_ws(' ', m.first_name, m.middle_name, m.last_name), m.membership_no, c.branch_id, b.name,
         c.member_plan_id, pt.name, c.kind::text, c.amount, c.paid_on, c.payment_method::text, c.reference, c.notes,
         c.recorded_by, s.full_name, c.recorded_at, c.verified_at, t.top_up_no, t.bank_account_id
  from public.contributions c
  join public.members m on m.id = c.member_id
  join public.branches b on b.id = c.branch_id
  join public.member_plans p on p.id = c.member_plan_id
  left join public.plan_types pt on pt.code = p.plan_type
  left join public.staff s on s.id = c.recorded_by
  left join public.top_up_requests t on t.contribution_id = c.id
  where c.kind::text in ('scheduled', 'top_up')
    and m.status = 'approved'
    and app.has_branch_permission('accounts.members.credit', c.branch_id)
    and not exists (select 1 from public.finance_transactions f where f.contribution_id = c.id and f.status <> 'rejected')
    and not exists (select 1 from public.contributions r where r.reverses_id = c.id)
  order by c.paid_on, c.recorded_at
  limit 500;
$$;
revoke all on function public.contributions_to_confirm() from public, anon;
grant execute on function public.contributions_to_confirm() to authenticated;

-- ---------------------------------------------------------------------------
-- List: who can see a receipt, and the posted receipt number
-- ---------------------------------------------------------------------------

drop function if exists public.client_payment_proof_list();
create or replace function public.client_payment_proof_list()
returns table (
  id uuid, proof_no text, member_id uuid, member_name text, membership_no text, member_status text,
  branch_id uuid, branch_name text, member_plan_id uuid, plan_name text,
  amount numeric, paid_on date, payment_method text, reference text, inflow_type text, note text,
  file_name text, storage_path text, mime_type text, status text,
  submitted_by uuid, submitted_by_name text, submitted_at timestamptz,
  decided_by_name text, decided_at timestamptz, decision_note text,
  inflow_no text, inflow_status text, receipt_no text, receipt_status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.proof_no, p.member_id, concat_ws(' ', m.first_name, m.middle_name, m.last_name), m.membership_no, m.status::text,
         p.branch_id, b.name, p.member_plan_id, pt.name,
         p.amount, p.paid_on, p.payment_method, p.reference, p.inflow_type, p.note,
         p.file_name, p.storage_path, p.mime_type, p.status,
         p.submitted_by, ss.full_name, p.submitted_at,
         ds.full_name, p.decided_at, p.decision_note,
         t.top_up_no, t.status, f.txn_no, f.status::text
  from public.client_payment_proofs p
  join public.members m on m.id = p.member_id
  join public.branches b on b.id = p.branch_id
  join public.staff ss on ss.id = p.submitted_by
  left join public.staff ds on ds.id = p.decided_by
  left join public.member_plans mp on mp.id = p.member_plan_id
  left join public.plan_types pt on pt.code = mp.plan_type
  left join public.top_up_requests t on t.id = p.top_up_request_id
  left join public.finance_transactions f on f.id = p.transaction_id
  where p.submitted_by = auth.uid()
     or app.has_branch_permission('accounts.read', p.branch_id)
     or app.has_branch_permission('contributions.record', p.branch_id)
  order by p.submitted_at desc
  limit 500;
$$;
revoke all on function public.client_payment_proof_list() from public, anon;
grant execute on function public.client_payment_proof_list() to authenticated;
