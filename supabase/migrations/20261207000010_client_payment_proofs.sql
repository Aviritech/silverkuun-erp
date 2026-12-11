-- Staff send Accounts proof of a payment their client made, and Accounts turns it into a member inflow.
--
--   staff member (My clients) ──▶ submitted ──▶ Accounts accepts ──▶ inflow INF-… with the client's branch
--                                          └──▶ Accounts rejects (reason) ──▶ staff member sees why, sends a new one
--
-- Any staff member can bring in clients (members.introduced_by), so any staff member can send proof for those
-- clients: amount, date, how it was paid, reference, what it is for (regular contribution or top up), optionally the
-- plan, and the proof file (PDF, JPEG or PNG, up to 10 MB).
-- Accounts (accounts.receipts.record for the client's branch) checks the proof against the bank and accepts it, which
-- records a member inflow through initiate_top_up(): the branch's Operations officer then logs it on the plan, the
-- Branch Manager verifies it, and Accounts posts it in Savings pay-ins, exactly as for inflows Accounts records itself.
-- Nobody accepts a proof they sent. The person who sent it can withdraw it while it waits.

-- ---------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('client-payment-proofs', 'client-payment-proofs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- Paths are <branch id>/<sender's staff id>/<random>-<file name>.
drop policy if exists "staff upload proofs for their clients" on storage.objects;
create policy "staff upload proofs for their clients" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'client-payment-proofs'
    and app.storage_path_branch(name) is not null
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "senders and accounts read client payment proofs" on storage.objects;
create policy "senders and accounts read client payment proofs" on storage.objects for select to authenticated
  using (
    bucket_id = 'client-payment-proofs' and (
      (storage.foldername(name))[2] = auth.uid()::text
      or app.has_branch_permission('accounts.read', app.storage_path_branch(name))
      or app.has_branch_permission('contributions.record', app.storage_path_branch(name))
    )
  );
-- No update or delete policies: proofs are kept.

-- ---------------------------------------------------------------------------
-- Proofs
-- ---------------------------------------------------------------------------

create sequence if not exists public.client_payment_proof_no_seq;

create table if not exists public.client_payment_proofs (
  id uuid primary key default gen_random_uuid(),
  proof_no text not null unique,
  member_id uuid not null references public.members (id),
  branch_id uuid not null references public.branches (id),
  member_plan_id uuid references public.member_plans (id),
  amount numeric(14, 2) not null check (amount > 0),
  paid_on date not null,
  payment_method text not null check (payment_method in ('bank_transfer', 'cash', 'pos', 'cheque')),
  reference text,
  inflow_type text not null check (inflow_type in ('contribution', 'top_up')),
  note text,
  file_name text not null,
  storage_path text not null unique,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  status text not null default 'submitted' check (status in ('submitted', 'accepted', 'rejected', 'withdrawn')),
  submitted_by uuid not null references public.staff (id),
  submitted_at timestamptz not null default now(),
  decided_by uuid references public.staff (id),
  decided_at timestamptz,
  decision_note text,
  top_up_request_id uuid unique references public.top_up_requests (id),
  constraint client_payment_proofs_accepted check ((status = 'accepted') = (top_up_request_id is not null))
);
create index if not exists client_payment_proofs_branch_status_idx on public.client_payment_proofs (branch_id, status);
create index if not exists client_payment_proofs_submitted_by_idx on public.client_payment_proofs (submitted_by);

comment on table public.client_payment_proofs is
  'Proof of a client''s payment that a staff member sent to Accounts. Accepting it records a member inflow (top_up_requests).';

create or replace function app.client_payment_proofs_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment proofs are never deleted' using errcode = 'insufficient_privilege';
  end if;
  if not app.in_workflow() then
    raise exception 'payment proofs change only through sending, withdrawing, accepting and rejecting'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

drop trigger if exists client_payment_proofs_guard on public.client_payment_proofs;
create trigger client_payment_proofs_guard
  before insert or update or delete on public.client_payment_proofs
  for each row execute function app.client_payment_proofs_guard();

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.client_payment_proofs'::regclass) then
    perform app.enable_audit('public.client_payment_proofs');
  end if;
end;
$$;

alter table public.client_payment_proofs enable row level security;

drop policy if exists "senders and accounts see client payment proofs" on public.client_payment_proofs;
create policy "senders and accounts see client payment proofs" on public.client_payment_proofs for select to authenticated
  using (submitted_by = auth.uid() or app.has_branch_permission('accounts.read', branch_id));
-- Rows are written only by the functions below.

-- A staff member sends proof of a payment one of their clients made. The file is uploaded first, to
-- <client's branch>/<sender>/..., and named here.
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
  if not found or v_member.introduced_by is distinct from auth.uid() then
    raise exception 'you can only send proof for clients you brought in' using errcode = 'insufficient_privilege';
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
revoke all on function public.submit_client_payment_proof(uuid, numeric, date, text, text, text, uuid, text, text, text, text, integer) from public, anon;
grant execute on function public.submit_client_payment_proof(uuid, numeric, date, text, text, text, uuid, text, text, text, text, integer) to authenticated;

-- The sender takes back a proof Accounts hasn't decided yet (sent by mistake, wrong file).
create or replace function public.withdraw_client_payment_proof(p_id uuid)
returns public.client_payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.client_payment_proofs;
begin
  select * into v_row from public.client_payment_proofs where id = p_id for update;
  if not found or v_row.submitted_by <> auth.uid() then
    raise exception 'payment proof not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'Accounts has already dealt with this proof' using errcode = 'check_violation';
  end if;
  perform app.begin_workflow();
  update public.client_payment_proofs
     set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = 'Withdrawn by the sender'
   where id = p_id returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;
revoke all on function public.withdraw_client_payment_proof(uuid) from public, anon;
grant execute on function public.withdraw_client_payment_proof(uuid) to authenticated;

-- Accounts has checked the money arrived: record the member inflow for the client's branch. What it is for and the
-- plan default to what the sender said; Accounts may correct them and name the account it went into.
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
  v_sender text;
  v_inflow public.top_up_requests;
begin
  select * into v_row from public.client_payment_proofs where id = p_id for update;
  if not found or not app.has_branch_permission('accounts.receipts.record', v_row.branch_id) then
    raise exception 'payment proof not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'this proof isn''t waiting for Accounts any more' using errcode = 'check_violation';
  end if;
  if v_row.submitted_by = auth.uid() then
    raise exception 'you sent this proof, so someone else in Accounts must check it' using errcode = 'insufficient_privilege';
  end if;
  select * into v_member from public.members where id = v_row.member_id;
  if v_member.status <> 'approved' then
    raise exception 'the client''s member file isn''t approved yet; accept the proof once the Branch Manager approves it'
      using errcode = 'check_violation';
  end if;
  select full_name into v_sender from public.staff where id = v_row.submitted_by;

  v_inflow := public.initiate_top_up(
    null, v_row.branch_id, v_row.amount, v_row.paid_on, v_row.payment_method, v_row.reference, p_bank_account_id,
    concat_ws(' ', v_member.first_name, v_member.middle_name, v_member.last_name),
    concat_ws(' · ', 'Payment proof ' || v_row.proof_no || ' sent by ' || v_sender, v_row.note, nullif(trim(coalesce(p_note, '')), '')),
    v_row.member_id, coalesce(p_member_plan_id, v_row.member_plan_id),
    coalesce(nullif(trim(coalesce(p_inflow_type, '')), ''), v_row.inflow_type)
  );

  perform app.begin_workflow();
  update public.client_payment_proofs
     set status = 'accepted', decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(trim(coalesce(p_note, '')), ''), top_up_request_id = v_inflow.id
   where id = p_id returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;
revoke all on function public.accept_client_payment_proof(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function public.accept_client_payment_proof(uuid, uuid, text, uuid, text) to authenticated;

-- Accounts can't match the proof to money received (or it's wrong): back to the sender with the reason.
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
  if not found or not app.has_branch_permission('accounts.receipts.record', v_row.branch_id) then
    raise exception 'payment proof not found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'this proof isn''t waiting for Accounts any more' using errcode = 'check_violation';
  end if;
  if v_row.submitted_by = auth.uid() then
    raise exception 'you sent this proof, so someone else in Accounts must check it' using errcode = 'insufficient_privilege';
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
revoke all on function public.reject_client_payment_proof(uuid, text) from public, anon;
grant execute on function public.reject_client_payment_proof(uuid, text) to authenticated;

-- Proofs with the names the pages show: the sender sees their own; Accounts sees its branches'.
-- Dropped first so this file can be re-run after 20261211000001 widened the result.
drop function if exists public.client_payment_proof_list();
create or replace function public.client_payment_proof_list()
returns table (
  id uuid, proof_no text, member_id uuid, member_name text, membership_no text, member_status text,
  branch_id uuid, branch_name text, member_plan_id uuid, plan_name text,
  amount numeric, paid_on date, payment_method text, reference text, inflow_type text, note text,
  file_name text, storage_path text, mime_type text, status text,
  submitted_by uuid, submitted_by_name text, submitted_at timestamptz,
  decided_by_name text, decided_at timestamptz, decision_note text,
  inflow_no text, inflow_status text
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
         t.top_up_no, t.status
  from public.client_payment_proofs p
  join public.members m on m.id = p.member_id
  join public.branches b on b.id = p.branch_id
  join public.staff ss on ss.id = p.submitted_by
  left join public.staff ds on ds.id = p.decided_by
  left join public.member_plans mp on mp.id = p.member_plan_id
  left join public.plan_types pt on pt.code = mp.plan_type
  left join public.top_up_requests t on t.id = p.top_up_request_id
  where p.submitted_by = auth.uid() or app.has_branch_permission('accounts.read', p.branch_id)
  order by p.submitted_at desc
  limit 500;
$$;
revoke all on function public.client_payment_proof_list() from public, anon;
grant execute on function public.client_payment_proof_list() to authenticated;
