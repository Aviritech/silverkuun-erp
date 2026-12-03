-- Human Resources: onboarding a new hire (the offer letter and their joining documents).
--
-- How an onboarding moves
--   invited ──new hire accepts──▶ offer_accepted ──HR completes──▶ completed
--      │    ──new hire declines─▶ offer_declined           (they may change their answer until HR closes it)
--      └──────────────── HR cancels (any time before completion) ──────────────▶ cancelled
--
--   * The old HR system emailed the new hire an invitation and created their account at once. The ERP has no email,
--     so HR first enters the employee record (on probation) and, separately, gives them an ERP login; HR then starts
--     an onboarding for that record with the offer letter, a message and the documents the new hire must bring.
--   * The new hire signs in, reads the offer on My HR, downloads the letter, accepts or declines it with their signed
--     letter, and uploads each document asked for. Every file they upload goes on their HR file as an ordinary
--     employee document, labelled with the name HR asked for, so it stays on the record after onboarding ends.
--   * Only HR adds documents to an employee's file, except for leave evidence and, here, a new hire adding the
--     documents for their own open onboarding. That goes through public.add_onboarding_document, never a direct
--     insert, so a new hire can't file anything once their onboarding is closed or anywhere but their own folder.
--   * HR (hr.manage for the employee's branch) starts, edits, completes and cancels onboardings, but never their own.
--     Completing needs the offer accepted. Cancelling doesn't record an exit: if the person won't join, HR records
--     the exit on the employee record as usual.
--   * Re-runnable: safe to apply more than once.

-- ---------------------------------------------------------------------------
-- Employee documents: a label for what the document is when the type list doesn't say ("Bank details")
-- ---------------------------------------------------------------------------

alter table public.employee_documents
  add column if not exists label text check (label is null or length(trim(label)) between 1 and 200);

-- Files an employee's own document on their file. Only for workflow functions that have already checked the
-- employee may add it (an open onboarding, their own resignation). The file must already be in the employee's
-- folder of the hr-documents bucket, which the employee may write to (see the leave migration).
create or replace function app.add_own_employee_document(
  p_employee_id uuid,
  p_document_type public.employee_document_type,
  p_label text,
  p_file_name text,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes integer
)
returns public.employee_documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.employee_documents;
begin
  if not app.is_own_employee_record(p_employee_id) then
    raise exception 'you can only add documents to your own file' using errcode = 'insufficient_privilege';
  end if;
  if p_storage_path is null or app.storage_path_employee(p_storage_path) is distinct from p_employee_id then
    raise exception 'the file must be in your own folder' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'hr-documents' and o.name = p_storage_path) then
    raise exception 'the file hasn''t been uploaded; try again' using errcode = 'no_data_found';
  end if;
  if p_file_name is null or length(trim(p_file_name)) = 0 then
    raise exception 'the file needs a name' using errcode = 'check_violation';
  end if;

  insert into public.employee_documents (employee_id, document_type, label, file_name, storage_path, mime_type, size_bytes)
  values (p_employee_id, p_document_type, nullif(trim(p_label), ''), left(trim(p_file_name), 200), p_storage_path,
          p_mime_type, p_size_bytes)
  returning * into v_doc;
  return v_doc;
end;
$$;
revoke all on function app.add_own_employee_document(uuid, public.employee_document_type, text, text, text, text, integer)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Onboardings
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type where typname = 'onboarding_status' and typnamespace = 'public'::regnamespace) then
    create type public.onboarding_status as enum ('invited', 'offer_accepted', 'offer_declined', 'completed', 'cancelled');
  end if;
end;
$$;

create table if not exists public.onboarding_cases (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  status public.onboarding_status not null default 'invited',
  start_date date not null,
  offer_message text check (offer_message is null or length(offer_message) <= 4000),
  offer_letter_id uuid not null references public.employee_documents (id),
  required_documents text[] not null default array[
    'Passport photograph', 'Means of identification', 'Educational certificates', 'Guarantor form', 'Medical report',
    'Bank details'
  ],

  -- The new hire's answer.
  response_letter_id uuid references public.employee_documents (id),
  response_note text check (response_note is null or length(response_note) <= 2000),
  responded_at timestamptz,
  first_seen_at timestamptz,

  -- Closing.
  hr_note text check (hr_note is null or length(hr_note) <= 2000),
  completed_by uuid references public.staff (id),
  completed_at timestamptz,

  created_by uuid not null default auth.uid() references public.staff (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint onboarding_cases_answered check (
    status not in ('offer_accepted', 'offer_declined') or (responded_at is not null and response_letter_id is not null)
  ),
  constraint onboarding_cases_closed check ((status in ('completed', 'cancelled')) = (completed_at is not null))
);
-- One open onboarding per employee.
create unique index if not exists onboarding_cases_open_idx on public.onboarding_cases (employee_id)
  where status in ('invited', 'offer_accepted', 'offer_declined');
create index if not exists onboarding_cases_status_idx on public.onboarding_cases (status, created_at desc);

create or replace function app.onboarding_cases_guard()
returns trigger
language plpgsql
as $$
begin
  if not app.in_workflow() then
    raise exception 'onboardings change only through starting, answering, completing and cancelling them'
      using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists onboarding_cases_guard on public.onboarding_cases;
create trigger onboarding_cases_guard
  before insert or update or delete on public.onboarding_cases
  for each row execute function app.onboarding_cases_guard();

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'audit_log_changes' and tgrelid = 'public.onboarding_cases'::regclass) then
    perform app.enable_audit('public.onboarding_cases');
  end if;
end;
$$;

alter table public.onboarding_cases enable row level security;

drop policy if exists "HR and the new hire see onboardings" on public.onboarding_cases;
create policy "HR and the new hire see onboardings" on public.onboarding_cases for select to authenticated
  using (app.has_branch_permission('hr.read', app.employee_branch(employee_id)) or app.is_own_employee_record(employee_id));
-- Written only by the functions below.

-- The cleaned list of documents asked for: trimmed, blanks and repeats dropped, the default list when none.
create or replace function app.onboarding_document_list(p_documents text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (select array_agg(d order by first_at)
       from (select distinct on (lower(left(trim(x), 200))) left(trim(x), 200) as d, ord as first_at
               from unnest(p_documents) with ordinality as u(x, ord)
              where length(trim(coalesce(x, ''))) > 0
              order by lower(left(trim(x), 200)), ord) s),
    array['Passport photograph', 'Means of identification', 'Educational certificates', 'Guarantor form',
          'Medical report', 'Bank details']
  );
$$;

-- Checks the offer letter HR uploaded: an offer letter on this employee's file.
create or replace function app.check_offer_letter(p_employee_id uuid, p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.employee_documents d
    where d.id = p_document_id and d.employee_id = p_employee_id and d.document_type = 'offer_letter'
  ) then
    raise exception 'attach the offer letter' using errcode = 'check_violation';
  end if;
end;
$$;
revoke all on function app.check_offer_letter(uuid, uuid) from public, anon, authenticated;

-- Locks an onboarding for HR to act on: hr.manage for the employee's branch, and not their own.
create or replace function app.onboarding_for_hr(p_case_id uuid)
returns public.onboarding_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.onboarding_cases;
begin
  select * into v_case from public.onboarding_cases where id = p_case_id for update;
  if not found or not app.has_branch_permission('hr.manage', app.employee_branch(v_case.employee_id)) then
    raise exception 'onboarding not found' using errcode = 'no_data_found';
  end if;
  if app.is_own_employee_record(v_case.employee_id) then
    raise exception 'someone else in HR has to handle your own onboarding' using errcode = 'insufficient_privilege';
  end if;
  return v_case;
end;
$$;
revoke all on function app.onboarding_for_hr(uuid) from public, anon, authenticated;

-- Locks the signed-in new hire's own onboarding, which must still be open.
create or replace function app.own_open_onboarding(p_case_id uuid)
returns public.onboarding_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.onboarding_cases;
begin
  select * into v_case from public.onboarding_cases where id = p_case_id for update;
  if not found or not app.is_own_employee_record(v_case.employee_id) then
    raise exception 'onboarding not found' using errcode = 'no_data_found';
  end if;
  if v_case.status in ('completed', 'cancelled') then
    raise exception 'this onboarding is closed; ask HR' using errcode = 'check_violation';
  end if;
  return v_case;
end;
$$;
revoke all on function app.own_open_onboarding(uuid) from public, anon, authenticated;

-- HR starts an onboarding for an employee on probation. The offer letter is uploaded to their file first.
create or replace function public.start_onboarding(
  p_employee_id uuid,
  p_start_date date,
  p_offer_letter_id uuid,
  p_offer_message text default null,
  p_required_documents text[] default null
)
returns public.onboarding_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees := app.employee_for_action(p_employee_id, 'hr.manage');
  v_case public.onboarding_cases;
begin
  if v_employee.status <> 'probation' then
    raise exception 'only staff on probation can be onboarded' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.onboarding_cases
    where employee_id = p_employee_id and status in ('invited', 'offer_accepted', 'offer_declined')
  ) then
    raise exception 'this employee already has an onboarding in progress' using errcode = 'check_violation';
  end if;
  if p_start_date is null then
    raise exception 'give the start date' using errcode = 'check_violation';
  end if;
  perform app.check_offer_letter(p_employee_id, p_offer_letter_id);

  perform app.begin_workflow();
  insert into public.onboarding_cases (employee_id, start_date, offer_message, offer_letter_id, required_documents, created_by)
  values (p_employee_id, p_start_date, nullif(trim(p_offer_message), ''), p_offer_letter_id,
          app.onboarding_document_list(p_required_documents), auth.uid())
  returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- HR changes the start date, message or documents asked for, or replaces the offer letter, while it is open.
create or replace function public.update_onboarding(
  p_case_id uuid,
  p_start_date date,
  p_offer_message text,
  p_required_documents text[],
  p_offer_letter_id uuid default null
)
returns public.onboarding_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.onboarding_cases := app.onboarding_for_hr(p_case_id);
begin
  if v_case.status in ('completed', 'cancelled') then
    raise exception 'this onboarding is closed' using errcode = 'check_violation';
  end if;
  if p_start_date is null then
    raise exception 'give the start date' using errcode = 'check_violation';
  end if;
  if p_offer_letter_id is not null then
    perform app.check_offer_letter(v_case.employee_id, p_offer_letter_id);
  end if;

  perform app.begin_workflow();
  update public.onboarding_cases
     set start_date = p_start_date,
         offer_message = nullif(trim(p_offer_message), ''),
         required_documents = app.onboarding_document_list(p_required_documents),
         offer_letter_id = coalesce(p_offer_letter_id, offer_letter_id)
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- HR completes an onboarding once the offer is accepted, or cancels it.
create or replace function public.finish_onboarding(p_case_id uuid, p_complete boolean, p_note text default null)
returns public.onboarding_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.onboarding_cases := app.onboarding_for_hr(p_case_id);
begin
  if v_case.status in ('completed', 'cancelled') then
    raise exception 'this onboarding is already %', v_case.status using errcode = 'check_violation';
  end if;
  if p_complete and v_case.status <> 'offer_accepted' then
    raise exception 'the new hire hasn''t accepted the offer yet' using errcode = 'check_violation';
  end if;

  perform app.begin_workflow();
  update public.onboarding_cases
     set status = case when p_complete then 'completed' else 'cancelled' end::public.onboarding_status,
         hr_note = nullif(left(trim(p_note), 2000), ''),
         completed_by = auth.uid(),
         completed_at = now()
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- The new hire opened their onboarding page for the first time, so HR can see they have signed in.
create or replace function public.mark_onboarding_seen(p_case_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.onboarding_cases
    where id = p_case_id and first_seen_at is null and app.is_own_employee_record(employee_id)
  ) then
    perform app.begin_workflow();
    update public.onboarding_cases set first_seen_at = now() where id = p_case_id;
    perform app.end_workflow();
  end if;
end;
$$;

-- The new hire accepts or declines the offer with their signed letter (already uploaded to their own folder).
-- They may change their answer until HR closes the onboarding; a new letter is needed each time.
create or replace function public.respond_to_offer(
  p_case_id uuid,
  p_accept boolean,
  p_note text,
  p_file_name text,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes integer
)
returns public.onboarding_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.onboarding_cases := app.own_open_onboarding(p_case_id);
  v_doc public.employee_documents;
begin
  if p_accept is null then
    raise exception 'say whether you accept the offer' using errcode = 'check_violation';
  end if;
  if p_storage_path is null then
    raise exception 'upload your signed % letter', case when p_accept then 'acceptance' else 'rejection' end
      using errcode = 'check_violation';
  end if;
  v_doc := app.add_own_employee_document(
    v_case.employee_id, 'acceptance_letter',
    case when p_accept then 'Offer acceptance letter' else 'Offer rejection letter' end,
    p_file_name, p_storage_path, p_mime_type, p_size_bytes
  );

  perform app.begin_workflow();
  update public.onboarding_cases
     set status = case when p_accept then 'offer_accepted' else 'offer_declined' end::public.onboarding_status,
         response_letter_id = v_doc.id,
         response_note = nullif(left(trim(p_note), 2000), ''),
         responded_at = now()
   where id = p_case_id
   returning * into v_case;
  perform app.end_workflow();
  return v_case;
end;
$$;

-- The new hire uploads one of the documents asked for (or another one) to their own file while the onboarding is
-- open. Offer, acceptance, contract, query and exit letters come from HR or the steps above, never from here.
create or replace function public.add_onboarding_document(
  p_case_id uuid,
  p_label text,
  p_document_type public.employee_document_type,
  p_file_name text,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes integer
)
returns public.employee_documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.onboarding_cases := app.own_open_onboarding(p_case_id);
begin
  if p_label is null or length(trim(p_label)) = 0 then
    raise exception 'say which document this is' using errcode = 'check_violation';
  end if;
  if p_document_type is null
     or p_document_type in ('offer_letter', 'acceptance_letter', 'employment_contract', 'query_letter', 'exit_letter') then
    raise exception 'that kind of document comes from HR' using errcode = 'check_violation';
  end if;
  return app.add_own_employee_document(
    v_case.employee_id, p_document_type, p_label, p_file_name, p_storage_path, p_mime_type, p_size_bytes
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------

revoke all on function app.onboarding_document_list(text[]) from public, anon;
grant execute on function app.onboarding_document_list(text[]) to authenticated;

revoke all on function public.start_onboarding(uuid, date, uuid, text, text[]) from public, anon;
revoke all on function public.update_onboarding(uuid, date, text, text[], uuid) from public, anon;
revoke all on function public.finish_onboarding(uuid, boolean, text) from public, anon;
revoke all on function public.mark_onboarding_seen(uuid) from public, anon;
revoke all on function public.respond_to_offer(uuid, boolean, text, text, text, text, integer) from public, anon;
revoke all on function public.add_onboarding_document(uuid, text, public.employee_document_type, text, text, text, integer)
  from public, anon;

grant execute on function public.start_onboarding(uuid, date, uuid, text, text[]) to authenticated;
grant execute on function public.update_onboarding(uuid, date, text, text[], uuid) to authenticated;
grant execute on function public.finish_onboarding(uuid, boolean, text) to authenticated;
grant execute on function public.mark_onboarding_seen(uuid) to authenticated;
grant execute on function public.respond_to_offer(uuid, boolean, text, text, text, text, integer) to authenticated;
grant execute on function public.add_onboarding_document(uuid, text, public.employee_document_type, text, text, text, integer)
  to authenticated;
