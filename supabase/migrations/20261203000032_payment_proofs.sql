-- Proof of payment between staff. A staff member who has paid money in (a staff loan repayment, a refund, cash
-- they collected) uploads the receipt and addresses it to the account officer who should confirm it.
--
-- How a proof moves through the system
--   sender uploads (receipt, amount, date, reference) to an officer ──▶ pending
--     ──officer confirms receipt──▶ confirmed (final)
--     ──officer adds a note, e.g. "not in the account yet"──▶ still pending, with the note
--
--   * Any signed-in staff member can send one; it needn't be someone with an employee record. The officer is another
--     active staff member, picked from a department with public.payment_officers().
--   * The sender, the officer and Accounts staff who read the books (accounts.read) for the officer's branch see it.
--     accounts.read is the permission every Accounts role holds for the branches it covers, and these proofs are
--     Accounts' business, so it is the closest fit. The branch is the officer's home branch when the proof was sent.
--   * Only the officer confirms or adds a note, through public.answer_payment_proof(). Confirmed is final.
--   * The ERP has no email: the officer sees proofs waiting for them under "Received" on My payments, and the sender
--     sees the answer under "Sent".
--   * Receipts live in the private "payment-proofs" bucket at <sender_staff_id>/<file>.

create table if not exists public.payment_proofs (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null default auth.uid() references public.staff (id),
  officer_id uuid not null references public.staff (id),
  department_code text not null references public.departments (code),
  branch_id uuid references public.branches (id),
  amount numeric(14, 2) check (amount is null or amount > 0),
  payment_date date,
  reference text check (reference is null or length(reference) <= 150),
  description text check (description is null or length(description) <= 2000),
  file_name text not null,
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  officer_note text check (officer_note is null or length(officer_note) <= 2000),
  confirmed_by uuid references public.staff (id),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_proofs_not_to_self check (officer_id <> sender_id),
  constraint payment_proofs_confirmation check ((status = 'confirmed') = (confirmed_at is not null)
                                                and (confirmed_at is null) = (confirmed_by is null))
);
create index if not exists payment_proofs_sender_idx on public.payment_proofs (sender_id, created_at desc);
create index if not exists payment_proofs_officer_idx on public.payment_proofs (officer_id, status);
create index if not exists payment_proofs_branch_idx on public.payment_proofs (branch_id, created_at desc);

create or replace function app.payment_proofs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_officer public.staff;
begin
  if app.in_workflow() then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'only the account officer answers a payment proof, with the buttons on My payments'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_officer from public.staff where id = new.officer_id;
  if not found or not v_officer.is_active then
    raise exception 'choose an active member of staff as the account officer' using errcode = 'check_violation';
  end if;
  if new.officer_id = auth.uid() then
    raise exception 'choose someone other than yourself' using errcode = 'check_violation';
  end if;
  if v_officer.department_code <> new.department_code then
    raise exception 'that officer isn''t in the department you chose' using errcode = 'check_violation';
  end if;
  if new.payment_date is not null and new.payment_date > current_date then
    raise exception 'the payment date can''t be in the future' using errcode = 'check_violation';
  end if;
  if new.storage_path not like auth.uid()::text || '/%' or new.storage_path like '%..%' then
    raise exception 'the receipt must be uploaded to your own folder' using errcode = 'insufficient_privilege';
  end if;

  new.sender_id := auth.uid();
  new.branch_id := v_officer.home_branch_id;
  new.reference := nullif(trim(new.reference), '');
  new.description := nullif(trim(new.description), '');
  new.status := 'pending';
  new.officer_note := null;
  new.confirmed_by := null;
  new.confirmed_at := null;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists payment_proofs_guard on public.payment_proofs;
create trigger payment_proofs_guard
  before insert or update on public.payment_proofs
  for each row execute function app.payment_proofs_guard();

-- The officer confirms receipt (final), or leaves the proof pending with a note for the sender.
create or replace function public.answer_payment_proof(p_proof_id uuid, p_confirm boolean, p_note text default null)
returns public.payment_proofs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.payment_proofs;
begin
  select * into v_row from public.payment_proofs where id = p_proof_id for update;
  if not found or not (v_row.officer_id = auth.uid() or v_row.sender_id = auth.uid()
                       or app.has_branch_permission('accounts.read', v_row.branch_id)) then
    raise exception 'payment not found' using errcode = 'no_data_found';
  end if;
  if v_row.officer_id <> auth.uid() then
    raise exception 'only the account officer it was sent to can answer this' using errcode = 'insufficient_privilege';
  end if;
  if v_row.status = 'confirmed' then
    raise exception 'this payment has already been confirmed' using errcode = 'check_violation';
  end if;
  if not coalesce(p_confirm, false) and nullif(trim(p_note), '') is null then
    raise exception 'write a note for the sender, or confirm the payment' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  update public.payment_proofs
     set officer_note = coalesce(left(nullif(trim(p_note), ''), 2000), officer_note),
         status = case when p_confirm then 'confirmed' else 'pending' end,
         confirmed_by = case when p_confirm then auth.uid() end,
         confirmed_at = case when p_confirm then now() end,
         updated_at = now()
   where id = p_proof_id
   returning * into v_row;
  perform app.end_workflow();
  return v_row;
end;
$$;

-- Active staff in a department, for choosing who to send the proof to: names and department only.
create or replace function public.payment_officers(p_department_code text)
returns table (id uuid, full_name text, department_code text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.full_name, s.department_code
  from public.staff s
  where s.department_code = p_department_code
    and s.is_active
    and s.id <> auth.uid()
    and app.is_active_staff()
  order by s.full_name;
$$;

-- ---------------------------------------------------------------------------
-- Audit and row level security
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.payment_proofs'::regclass) then
    perform app.enable_audit('public.payment_proofs');
  end if;
end;
$$;

alter table public.payment_proofs enable row level security;

drop policy if exists "sender, officer and accounts see payment proofs" on public.payment_proofs;
create policy "sender, officer and accounts see payment proofs" on public.payment_proofs for select to authenticated
  using (sender_id = auth.uid() or officer_id = auth.uid() or app.has_branch_permission('accounts.read', branch_id));
drop policy if exists "staff send payment proofs" on public.payment_proofs;
create policy "staff send payment proofs" on public.payment_proofs for insert to authenticated
  with check (sender_id = auth.uid() and app.is_active_staff());
-- No update policy (answers go through public.answer_payment_proof()) and no delete: proofs are kept.

-- ---------------------------------------------------------------------------
-- Storage: receipts
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create or replace function app.can_read_payment_proof_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.payment_proofs p
    where p.storage_path = p_name
      and (p.sender_id = auth.uid() or p.officer_id = auth.uid() or app.has_branch_permission('accounts.read', p.branch_id))
  );
$$;
revoke all on function app.can_read_payment_proof_file(text) from public, anon;
grant execute on function app.can_read_payment_proof_file(text) to authenticated;

drop policy if exists "staff upload their own payment receipts" on storage.objects;
create policy "staff upload their own payment receipts" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and (storage.foldername(name))[1] = auth.uid()::text and app.is_active_staff());
drop policy if exists "people who see a payment proof download its receipt" on storage.objects;
create policy "people who see a payment proof download its receipt" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and ((storage.foldername(name))[1] = auth.uid()::text or app.can_read_payment_proof_file(name)));

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function public.answer_payment_proof(uuid, boolean, text) from public, anon;
revoke all on function public.payment_officers(text) from public, anon;
grant execute on function public.answer_payment_proof(uuid, boolean, text) to authenticated;
grant execute on function public.payment_officers(text) to authenticated;
