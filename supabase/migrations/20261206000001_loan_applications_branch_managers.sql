-- Loan applications (sosa, 6 Dec 2026):
--   * Only Branch Managers start a loan application (new permission credit.initiate). The account officer they choose
--     then adds the guarantors and documents and submits it, as before.
--   * An application is for an approved member (details filled in from their file) or for someone who is not a member
--     (the branch, name and bank details are typed in). loans.member_id is null for a non-member.
--   * The first repayment date is required.
-- Re-runnable.

insert into public.permissions (code, description) values
  ('credit.initiate', 'Start loan applications for the branch and choose the account officer who completes them')
on conflict (code) do nothing;
insert into public.role_permissions (role_code, permission_code) values ('branch_manager', 'credit.initiate')
on conflict do nothing;

-- Applicants who are not members.
alter table public.loans alter column member_id drop not null;
alter table public.loans add column if not exists applicant_name text;
alter table public.loans add column if not exists applicant_bank_name text;
alter table public.loans add column if not exists applicant_bank_account_no text;
alter table public.loans drop constraint if exists loans_member_or_applicant;
alter table public.loans add constraint loans_member_or_applicant
  check (member_id is not null or nullif(trim(coalesce(applicant_name, '')), '') is not null);

CREATE OR REPLACE FUNCTION app.loans_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member public.members;
  v_product public.loan_products;
  v_branch_code text;
begin
  if tg_op = 'UPDATE' and app.in_workflow() then
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.member_id is not null then
      select * into v_member from public.members where id = new.member_id;
      if v_member.status is distinct from 'approved' then
        raise exception 'loans can only be raised for approved members' using errcode = 'check_violation';
      end if;
      new.branch_id := v_member.branch_id;
      new.applicant_name := null;
      new.applicant_bank_name := null;
      new.applicant_bank_account_no := null;
    elsif nullif(trim(coalesce(new.applicant_name, '')), '') is null then
      raise exception 'enter the applicant''s full name' using errcode = 'check_violation';
    end if;
    select code into v_branch_code from public.branches where id = new.branch_id;
    if v_branch_code is null then
      raise exception 'choose the branch' using errcode = 'check_violation';
    end if;
    new.loan_no := 'LN-' || v_branch_code || '-' || lpad(nextval('public.loan_no_seq')::text, 6, '0');
    new.status := 'draft';
    new.account_officer_id := coalesce(new.account_officer_id, auth.uid());
    new.created_by := auth.uid();
    new.created_at := now();
    new.submitted_by := null;
    new.submitted_at := null;
  else
    if old.status not in ('draft', 'returned') then
      raise exception 'this loan is % and can''t be edited', old.status using errcode = 'check_violation';
    end if;
    if new.loan_no is distinct from old.loan_no
       or new.branch_id is distinct from old.branch_id
       or new.member_id is distinct from old.member_id
       or new.status is distinct from old.status
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at
       or new.submitted_by is distinct from old.submitted_by
       or new.submitted_at is distinct from old.submitted_at then
      raise exception 'status and approval details change only through the loan workflow' using errcode = 'insufficient_privilege';
    end if;
    new.updated_at := now();
  end if;

  -- Appraisal, decision and disbursement details are written only by the workflow functions.
  new.bureau_check := case when tg_op = 'UPDATE' then old.bureau_check end;
  new.bureau_name := case when tg_op = 'UPDATE' then old.bureau_name end;
  new.bureau_score := case when tg_op = 'UPDATE' then old.bureau_score end;
  new.risk_rating := case when tg_op = 'UPDATE' then old.risk_rating end;
  new.recommendation := case when tg_op = 'UPDATE' then old.recommendation end;
  new.recommended_amount := case when tg_op = 'UPDATE' then old.recommended_amount end;
  new.appraisal_notes := case when tg_op = 'UPDATE' then old.appraisal_notes end;
  new.appraised_by := case when tg_op = 'UPDATE' then old.appraised_by end;
  new.appraised_at := case when tg_op = 'UPDATE' then old.appraised_at end;
  new.approved_amount := null;
  new.approval_note := null;
  new.decision_reason := case when tg_op = 'UPDATE' then old.decision_reason end;
  new.approved_by := null;
  new.approved_at := null;
  new.decided_by := case when tg_op = 'UPDATE' then old.decided_by end;
  new.decided_at := case when tg_op = 'UPDATE' then old.decided_at end;
  new.disbursement_txn_id := null;
  new.disbursement_txn_no := null;
  new.disbursement_status := null;
  new.disbursed_on := null;
  new.schedule_version := 0;
  new.maturity_date := null;
  new.closed_on := null;

  select * into v_product from public.loan_products where code = new.product_code;
  if not v_product.is_active then
    raise exception 'that loan product is not available' using errcode = 'check_violation';
  end if;
  if new.amount_requested < v_product.min_amount or new.amount_requested > coalesce(v_product.max_amount, new.amount_requested) then
    raise exception '% loans are between ₦% and ₦%', v_product.name, v_product.min_amount, coalesce(v_product.max_amount::text, 'no limit')
      using errcode = 'check_violation';
  end if;
  if new.tenor_months > v_product.max_tenor_months then
    raise exception '% loans run for at most % months', v_product.name, v_product.max_tenor_months using errcode = 'check_violation';
  end if;
  if new.repayment_frequency = 'quarterly' and new.tenor_months % 3 <> 0 then
    raise exception 'a quarterly loan''s tenor must be a whole number of quarters' using errcode = 'check_violation';
  end if;
  if new.first_repayment_date is null then
    raise exception 'enter the first repayment date' using errcode = 'check_violation';
  end if;
  if new.member_id is null and nullif(trim(coalesce(new.applicant_name, '')), '') is null then
    raise exception 'enter the applicant''s full name' using errcode = 'check_violation';
  end if;
  if new.first_repayment_date <= current_date then
    raise exception 'the first repayment date must be in the future' using errcode = 'check_violation';
  end if;
  if not app.staff_has_branch_permission(new.account_officer_id, 'credit.manage', new.branch_id) then
    raise exception 'the account officer must be a Credit account officer for this branch' using errcode = 'check_violation';
  end if;
  return new;
end;
$function$;

-- Branch Managers start applications; account officers (and the Branch Manager) edit drafts.
drop policy if exists "account officers start applications" on public.loans;
drop policy if exists "branch managers start applications" on public.loans;
create policy "branch managers start applications" on public.loans for insert to authenticated
  with check (app.has_branch_permission('credit.initiate', branch_id));

drop policy if exists "account officers edit draft applications" on public.loans;
create policy "account officers edit draft applications" on public.loans for update to authenticated
  using (status in ('draft', 'returned')
         and (app.has_branch_permission('credit.manage', branch_id) or app.has_branch_permission('credit.initiate', branch_id)))
  with check (app.has_branch_permission('credit.manage', branch_id) or app.has_branch_permission('credit.initiate', branch_id));

-- The Branch Manager uploads the applicant's passport photograph with the application.
drop policy if exists "credit staff upload loan documents" on public.loan_documents;
create policy "credit staff upload loan documents" on public.loan_documents for insert to authenticated
  with check (
    app.has_branch_permission('credit.manage', (select l.branch_id from public.loans l where l.id = loan_documents.loan_id))
    or app.has_branch_permission('credit.appraise', (select l.branch_id from public.loans l where l.id = loan_documents.loan_id))
    or (document_type = 'passport_photo'
        and app.has_branch_permission('credit.initiate', (select l.branch_id from public.loans l where l.id = loan_documents.loan_id)))
  );
drop policy if exists "credit staff upload loan documents" on storage.objects;
create policy "credit staff upload loan documents" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'loan-documents' and (
      app.has_branch_permission('credit.manage', app.storage_path_branch(name))
      or app.has_branch_permission('credit.appraise', app.storage_path_branch(name))
      or app.has_branch_permission('credit.initiate', app.storage_path_branch(name))
    )
  );

-- The Branch Manager may add the passport photograph while the application is a draft (unchanged otherwise).
create or replace function app.loan_documents_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan public.loans;
begin
  select * into v_loan from public.loans where id = coalesce(new.loan_id, old.loan_id);
  if tg_op = 'DELETE' then
    if v_loan.status not in ('draft', 'returned') then
      raise exception 'documents can only be removed while the application is a draft or returned' using errcode = 'check_violation';
    end if;
    return old;
  end if;

  new.branch_id := v_loan.branch_id;
  new.uploaded_by := auth.uid();
  new.uploaded_at := now();
  if new.storage_path not like v_loan.branch_id::text || '/' || v_loan.id::text || '/%' then
    raise exception 'storage path must sit under the loan''s folder' using errcode = 'check_violation';
  end if;

  if v_loan.status in ('draft', 'returned') then
    if not app.has_branch_permission('credit.manage', v_loan.branch_id)
       and not (new.document_type = 'credit_bureau_report' and app.has_branch_permission('credit.appraise', v_loan.branch_id))
       and not (new.document_type = 'passport_photo' and app.has_branch_permission('credit.initiate', v_loan.branch_id)) then
      raise exception 'only the account officer adds documents to an application' using errcode = 'insufficient_privilege';
    end if;
  elsif v_loan.status = 'submitted' then
    if new.document_type <> 'credit_bureau_report' or not app.has_branch_permission('credit.appraise', v_loan.branch_id) then
      raise exception 'while the application is being appraised, only the credit analyst can add the bureau report' using errcode = 'check_violation';
    end if;
  elsif v_loan.status in ('approved', 'active', 'closed') then
    if new.document_type not in ('offer_letter', 'other') or not app.has_branch_permission('credit.manage', v_loan.branch_id) then
      raise exception 'once a loan is approved, only the signed offer letter or other correspondence can be added' using errcode = 'check_violation';
    end if;
  else
    raise exception 'documents can''t be added to a % application', v_loan.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- A loan's money is linked to the member when there is one; a non-member's loan has none.
update public.posting_rules set requires_member = false
 where transaction_type in ('loan_disbursement', 'loan_repayment') and requires_member;

-- The loan book and the payout queue show the applicant's name when the loan isn't a member's.
create or replace view public.loan_book with (security_invoker = true) as
SELECT l.id,
    l.loan_no,
    l.branch_id,
    b.region_id,
    l.member_id,
    CASE WHEN (m.id IS NULL) THEN l.applicant_name ELSE concat_ws(' '::text, m.first_name, m.middle_name, m.last_name) END AS member_name,
    m.membership_no,
    l.product_code,
    p.name AS product_name,
    l.customer_category,
    l.account_officer_id,
    l.status,
    l.amount_requested,
    l.approved_amount,
    l.tenor_months,
    l.repayment_frequency,
    l.interest_rate,
    l.rate_basis,
    l.interest_method,
    l.risk_rating,
    l.created_at,
    l.submitted_at,
    l.appraised_at,
    l.approved_at,
    l.decided_at,
    l.disbursement_status,
    l.disbursed_on,
    l.maturity_date,
    l.closed_on,
    (COALESCE(s.principal_due, (0)::numeric))::numeric(16,2) AS schedule_principal,
    (COALESCE(s.interest_due, (0)::numeric))::numeric(16,2) AS schedule_interest,
    (COALESCE(r.principal, (0)::numeric))::numeric(16,2) AS principal_repaid,
    (COALESCE(r.interest, (0)::numeric))::numeric(16,2) AS interest_repaid,
    ((COALESCE(s.principal_due, (0)::numeric) - COALESCE(s.principal_paid, (0)::numeric)))::numeric(16,2) AS outstanding_principal,
    ((COALESCE(s.interest_due, (0)::numeric) - COALESCE(s.interest_paid, (0)::numeric)))::numeric(16,2) AS outstanding_interest,
    ((((((COALESCE(r.principal, (0)::numeric) + COALESCE(r.interest, (0)::numeric)) + COALESCE(s.principal_due, (0)::numeric)) + COALESCE(s.interest_due, (0)::numeric)) - COALESCE(s.principal_paid, (0)::numeric)) - COALESCE(s.interest_paid, (0)::numeric)))::numeric(16,2) AS total_expected,
    (COALESCE(s.overdue_amount, (0)::numeric))::numeric(16,2) AS overdue_amount,
    (COALESCE(s.overdue_principal, (0)::numeric))::numeric(16,2) AS overdue_principal,
    (COALESCE(s.missed, (0)::bigint))::integer AS missed_repayments,
        CASE
            WHEN (s.oldest_overdue IS NOT NULL) THEN (CURRENT_DATE - s.oldest_overdue)
            ELSE 0
        END AS days_past_due,
    s.next_due_date,
    (COALESCE(s.next_due_amount, (0)::numeric))::numeric(16,2) AS next_due_amount,
    (COALESCE(s.remaining, (0)::bigint))::integer AS remaining_installments,
    r.last_paid_on,
    p.late_penalty_rate,
    (COALESCE(r.penalty, (0)::numeric))::numeric(16,2) AS penalty_repaid,
    (pen.outstanding)::numeric(16,2) AS penalty_outstanding
   FROM ((((((loans l
     JOIN branches b ON ((b.id = l.branch_id)))
     LEFT JOIN members m ON ((m.id = l.member_id)))
     JOIN loan_products p ON ((p.code = l.product_code)))
     LEFT JOIN LATERAL ( SELECT sum(x.principal_due) AS principal_due,
            sum(x.interest_due) AS interest_due,
            sum(x.principal_paid) AS principal_paid,
            sum(x.interest_paid) AS interest_paid,
            sum(x.outstanding) FILTER (WHERE (x.due_date < CURRENT_DATE)) AS overdue_amount,
            sum((x.principal_due - x.principal_paid)) FILTER (WHERE (x.due_date < CURRENT_DATE)) AS overdue_principal,
            count(*) FILTER (WHERE ((x.due_date < CURRENT_DATE) AND (x.outstanding > (0)::numeric))) AS missed,
            min(x.due_date) FILTER (WHERE ((x.due_date < CURRENT_DATE) AND (x.outstanding > (0)::numeric))) AS oldest_overdue,
            min(x.due_date) FILTER (WHERE ((x.due_date >= CURRENT_DATE) AND (x.outstanding > (0)::numeric))) AS next_due_date,
            (array_agg(x.outstanding ORDER BY x.installment_no) FILTER (WHERE ((x.due_date >= CURRENT_DATE) AND (x.outstanding > (0)::numeric))))[1] AS next_due_amount,
            count(*) FILTER (WHERE (x.outstanding > (0)::numeric)) AS remaining
           FROM loan_schedule_status x
          WHERE (x.loan_id = l.id)) s ON (true))
     LEFT JOIN LATERAL ( SELECT sum(rp.principal) AS principal,
            sum(rp.interest) AS interest,
            sum(rp.penalty) AS penalty,
            max(rp.paid_on) AS last_paid_on,
            sum(rp.penalty) FILTER (WHERE (rp.schedule_version = l.schedule_version)) AS penalty_this_schedule
           FROM loan_repayments rp
          WHERE ((rp.loan_id = l.id) AND (rp.reversed_at IS NULL))) r ON (true))
     LEFT JOIN LATERAL ( SELECT
                CASE
                    WHEN (l.status = 'active'::loan_status) THEN GREATEST((0)::numeric, (app.loan_penalty_accrued(l.id, CURRENT_DATE) - COALESCE(r.penalty_this_schedule, (0)::numeric)))
                    ELSE (0)::numeric
                END AS outstanding) pen ON (true));
grant select on public.loan_book to authenticated;

create or replace view public.loans_awaiting_disbursement with (security_invoker = true) as
SELECT l.id,
    l.loan_no,
    l.branch_id,
    l.member_id,
    CASE WHEN (m.id IS NULL) THEN l.applicant_name ELSE concat_ws(' '::text, m.first_name, m.middle_name, m.last_name) END AS member_name,
    m.membership_no,
    l.product_code,
    p.name AS product_name,
    l.approved_amount,
    l.approved_at,
    l.disbursement_status,
    l.disbursement_txn_no
   FROM ((loans l
     LEFT JOIN members m ON ((m.id = l.member_id)))
     JOIN loan_products p ON ((p.code = l.product_code)))
  WHERE ((l.status = 'approved'::loan_status) AND ((l.disbursement_status IS NULL) OR (l.disbursement_status = ANY (ARRAY['rejected'::text, 'reversed'::text]))));
grant select on public.loans_awaiting_disbursement to authenticated;

-- A guarantee names the applicant when they are not a member.
CREATE OR REPLACE FUNCTION app.e_signatures_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_branch uuid;
  v_folder text;
  v_member_doc public.member_documents;
  v_loan_doc public.loan_documents;
  v_guarantor public.loan_guarantors;
  v_member public.members;
  v_loan public.loans;
begin
  if tg_op = 'UPDATE' then
    raise exception 'a signature can''t be changed once recorded' using errcode = 'insufficient_privilege';
  end if;

  if new.member_document_id is not null then
    select * into v_member_doc from public.member_documents where id = new.member_document_id;
    select * into v_member from public.members where id = v_member_doc.member_id;
    v_branch := v_member_doc.branch_id;
    v_folder := 'member';
    if v_member_doc.id is null
       or not (app.has_branch_permission('members.manage', v_branch) or app.has_branch_permission('members.approve', v_branch)) then
      raise exception 'document not found' using errcode = 'no_data_found';
    end if;
    if new.signer_role = 'guarantor' then
      raise exception 'guarantors sign loan documents, not a member''s file' using errcode = 'check_violation';
    end if;
    new.statement := format(
      '%s (%s) on the file of %s %s%s',
      initcap(replace(v_member_doc.document_type::text, '_', ' ')), v_member_doc.file_name,
      v_member.first_name, v_member.last_name, coalesce(', membership no. ' || v_member.membership_no, '')
    );
  elsif new.loan_document_id is not null then
    select * into v_loan_doc from public.loan_documents where id = new.loan_document_id;
    select * into v_loan from public.loans where id = v_loan_doc.loan_id;
    v_branch := v_loan_doc.branch_id;
    v_folder := 'loan';
    if v_loan_doc.id is null
       or not (app.has_branch_permission('credit.manage', v_branch) or app.has_branch_permission('credit.appraise', v_branch)
               or app.has_branch_permission('credit.approve', v_branch)) then
      raise exception 'document not found' using errcode = 'no_data_found';
    end if;
    new.statement := format(
      '%s (%s) for loan %s', initcap(replace(v_loan_doc.document_type::text, '_', ' ')), v_loan_doc.file_name, v_loan.loan_no
    );
  else
    select * into v_guarantor from public.loan_guarantors where id = new.loan_guarantor_id;
    select * into v_loan from public.loans where id = v_guarantor.loan_id;
    select * into v_member from public.members where id = v_loan.member_id;
    v_branch := v_guarantor.branch_id;
    v_folder := 'loan';
    if v_guarantor.id is null
       or not (app.has_branch_permission('credit.manage', v_branch) or app.has_branch_permission('credit.appraise', v_branch)) then
      raise exception 'guarantor not found' using errcode = 'no_data_found';
    end if;
    if v_loan.status not in ('draft', 'returned', 'submitted') then
      raise exception 'guarantors sign before the application is appraised' using errcode = 'check_violation';
    end if;
    if new.signer_role <> 'guarantor' then
      raise exception 'only the guarantor signs their guarantee' using errcode = 'check_violation';
    end if;
    new.signer_name := v_guarantor.full_name;
    new.statement := format(
      'I stand as guarantor for loan %s of %s %s (%s requested, %s months)',
      v_loan.loan_no, coalesce(v_member.first_name, v_loan.applicant_name), coalesce(v_member.last_name, ''),
      to_char(v_loan.amount_requested, 'FM999,999,999,990.00'), v_loan.tenor_months
    );
  end if;

  -- A staff member signs only as themselves, under the name on their login.
  if new.signer_role = 'staff' then
    new.signer_staff_id := auth.uid();
    select s.full_name into new.signer_name from public.staff s where s.id = auth.uid();
  else
    new.signer_staff_id := null;
  end if;

  if new.storage_path not like v_branch::text || '/' || v_folder || '/%.png' then
    raise exception 'signature image must sit under the branch''s % folder', v_folder using errcode = 'check_violation';
  end if;

  new.signer_name := btrim(new.signer_name);
  new.typed_text := nullif(btrim(new.typed_text), '');
  new.branch_id := v_branch;
  new.recorded_by := auth.uid();
  new.signed_at := now();
  return new;
end;
$function$;
