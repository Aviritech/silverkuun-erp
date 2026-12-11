-- The Operations officer decides which plan a member's receipt goes to (sosa, 2026-12-11: "this should be for the
-- operations officer to decide").
--
--   uploaded by the client's staff member ──▶ Operations officer chooses the plan (and opens one if the member has none)
--                                          ──▶ Receipts Confirmation Accountant confirms
--   uploaded by Operations from a plan     ──▶ already has its plan ──▶ Receipts Confirmation Accountant confirms
--
-- The Receipts Confirmation Accountant no longer picks or changes the plan: confirming uses the plan Operations chose.

alter table public.client_payment_proofs
  add column if not exists plan_chosen_by uuid references public.staff (id),
  add column if not exists plan_chosen_at timestamptz;

-- Receipts Operations uploaded from a plan already carry the plan they chose.
do $backfill$
begin
  perform app.begin_workflow();
  update public.client_payment_proofs p
     set plan_chosen_by = p.submitted_by, plan_chosen_at = p.submitted_at
   where p.member_plan_id is not null and p.plan_chosen_by is null;
  perform app.end_workflow();
end;
$backfill$;

-- The Operations officer in the member's branch chooses (or changes) the plan, and can correct what the money is for,
-- while the receipt waits for confirmation.
create or replace function public.choose_payment_receipt_plan(p_id uuid, p_member_plan_id uuid, p_inflow_type text default null)
returns public.client_payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.client_payment_proofs;
  v_plan public.member_plans;
  v_type text;
begin
  select * into v_row from public.client_payment_proofs where id = p_id for update;
  if not found or not app.has_branch_permission('contributions.record', v_row.branch_id) then
    raise exception 'payment receipt not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'this receipt isn''t waiting for confirmation any more' using errcode = 'check_violation';
  end if;
  select * into v_plan from public.member_plans where id = p_member_plan_id;
  if not found or v_plan.member_id <> v_row.member_id or v_plan.status <> 'active' then
    raise exception 'choose one of the member''s active plans' using errcode = 'check_violation';
  end if;
  v_type := coalesce(nullif(trim(coalesce(p_inflow_type, '')), ''), v_row.inflow_type);
  if v_type not in ('contribution', 'top_up') then
    raise exception 'say what the money is for: a regular contribution or a top up' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  update public.client_payment_proofs
     set member_plan_id = v_plan.id, inflow_type = v_type, plan_chosen_by = auth.uid(), plan_chosen_at = now()
   where id = p_id returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;
revoke all on function public.choose_payment_receipt_plan(uuid, uuid, text) from public, anon;
grant execute on function public.choose_payment_receipt_plan(uuid, uuid, text) to authenticated;

-- Operations uploading from a plan has chosen it.
create or replace function app.client_payment_proofs_plan_chosen()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.member_plan_id is not null and new.plan_chosen_by is null then
    new.plan_chosen_by := new.submitted_by;
    new.plan_chosen_at := new.submitted_at;
  end if;
  return new;
end;
$$;
drop trigger if exists client_payment_proofs_plan_chosen on public.client_payment_proofs;
create trigger client_payment_proofs_plan_chosen
  before insert on public.client_payment_proofs
  for each row execute function app.client_payment_proofs_plan_chosen();

-- Confirming uses the plan Operations chose. p_member_plan_id is kept for callers but must match it when given.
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
  if v_row.member_plan_id is null then
    raise exception 'the Operations officer hasn''t chosen the plan for this receipt yet' using errcode = 'check_violation';
  end if;
  if p_member_plan_id is not null and p_member_plan_id <> v_row.member_plan_id then
    raise exception 'the Operations officer chooses the plan; ask them to change it' using errcode = 'check_violation';
  end if;
  v_type := coalesce(nullif(trim(coalesce(p_inflow_type, '')), ''), v_row.inflow_type);
  if v_type not in ('contribution', 'top_up') then
    raise exception 'say what the money is for: a regular contribution or a top up' using errcode = 'check_violation';
  end if;
  select * into v_plan from public.member_plans where id = v_row.member_plan_id;
  if not found or v_plan.member_id <> v_row.member_id or v_plan.status <> 'active' then
    raise exception 'the chosen plan is no longer active; ask the Operations officer to choose another' using errcode = 'check_violation';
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
  update public.contributions set recorded_by = v_row.submitted_by, recorded_at = v_row.submitted_at where id = v_contribution_id;
  perform app.end_workflow();

  v_txn := app.confirm_contribution_receipt(
    v_contribution_id, p_bank_account_id, v_row.submitted_by, v_row.submitted_at,
    (case v_type when 'top_up' then 'Top-up' else 'Contribution' end) || ' from '
      || concat_ws(' ', v_member.first_name, v_member.middle_name, v_member.last_name) || ' (receipt ' || v_row.proof_no || ')'
  );

  perform app.begin_workflow();
  update public.client_payment_proofs
     set status = 'accepted', decided_by = auth.uid(), decided_at = now(), inflow_type = v_type,
         decision_note = nullif(trim(coalesce(p_note, '')), ''), contribution_id = v_contribution_id, transaction_id = v_txn.id
   where id = p_id returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- The list also says who chose the plan.
drop function if exists public.client_payment_proof_list();
create or replace function public.client_payment_proof_list()
returns table (
  id uuid, proof_no text, member_id uuid, member_name text, membership_no text, member_status text,
  branch_id uuid, branch_name text, member_plan_id uuid, plan_name text,
  amount numeric, paid_on date, payment_method text, reference text, inflow_type text, note text,
  file_name text, storage_path text, mime_type text, status text,
  submitted_by uuid, submitted_by_name text, submitted_at timestamptz,
  decided_by_name text, decided_at timestamptz, decision_note text,
  inflow_no text, inflow_status text, receipt_no text, receipt_status text, plan_chosen_by_name text, plan_chosen_at timestamptz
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
         t.top_up_no, t.status, f.txn_no, f.status::text, cs.full_name, p.plan_chosen_at
  from public.client_payment_proofs p
  join public.members m on m.id = p.member_id
  join public.branches b on b.id = p.branch_id
  join public.staff ss on ss.id = p.submitted_by
  left join public.staff ds on ds.id = p.decided_by
  left join public.staff cs on cs.id = p.plan_chosen_by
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
