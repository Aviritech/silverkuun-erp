"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireModule } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { ALLOWED_LOAN_UPLOAD_TYPES, MAX_LOAN_UPLOAD_BYTES } from "./constants";
import { creditModule } from "./module";
import {
  penaltySchema,
  appraisalSchema,
  businessDecisionSchema,
  checklistSchema,
  collateralSchema,
  decisionSchema,
  guarantorConfirmationSchema,
  guarantorSchema,
  loanDocumentSchema,
  loanSchema,
  productSchema,
  reasonSchema,
  reminderSchema,
  restructureDecisionSchema,
  restructureSchema,
} from "./schemas";
import { formFile } from "@/lib/uploads/server";
import { FORMS, isKuunForm, parseFormDetails, type FormDetails, type FormSection } from "./loan-forms";

/** The Kuun form a product follows, read from the database. */
async function productForm(supabase: Awaited<ReturnType<typeof createClient>>, productCode: string) {
  const { data } = await supabase.from("loan_products").select("application_form").eq("code", productCode).maybeSingle();
  const form = data?.application_form as string | undefined;
  return isKuunForm(form) ? FORMS[form] : null;
}

/** Reads the extra answers for the given sections, or returns their errors. */
function details(sections: FormSection[] | undefined, formData: FormData): { details: FormDetails } | { fieldErrors: Record<string, string> } {
  if (!sections) return { details: {} };
  const parsed = parseFormDetails(sections, formData);
  return parsed.ok ? { details: parsed.details } : { fieldErrors: parsed.fieldErrors };
}

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]));
}

const loanPath = (id: string) => `/credit/loans/${id}`;

async function run(fn: string, args: Record<string, unknown>, loanId: string): Promise<ActionState> {
  await requireModule(creditModule);
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/credit", "layout");
  revalidatePath(loanPath(loanId));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

const LOAN_FIELDS = [
  "applicant_type",
  "member_id",
  "branch_id",
  "applicant_name",
  "applicant_bank_name",
  "applicant_bank_account_no",
  "product_code",
  "account_officer_id",
  "phone",
  "address",
  "address_landmark",
  "customer_category",
  "employer_name",
  "occupation",
  "employer_address",
  "monthly_income",
  "amount_requested",
  "purpose",
  "tenor_months",
  "repayment_frequency",
  "interest_rate",
  "rate_basis",
  "interest_method",
  "repayment_mode",
  "first_repayment_date",
] as const;

/** Checks an uploaded loan file's type and size; returns the problem, if any. */
function loanFileProblem(file: File): string | null {
  if (!(ALLOWED_LOAN_UPLOAD_TYPES as readonly string[]).includes(file.type)) return "Upload a PDF, JPEG or PNG";
  if (file.size > MAX_LOAN_UPLOAD_BYTES) return "Files can be at most 10 MB";
  return null;
}

/** Stores a file against a loan and records it as one of the loan's documents. Returns the error, if any. */
async function storeLoanFile(
  supabase: Awaited<ReturnType<typeof createClient>>,
  loan: { id: string; branch_id: string },
  documentType: string,
  file: File,
): Promise<string | null> {
  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100);
  const storagePath = `${loan.branch_id}/${loan.id}/${randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from("loan-documents").upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error) return friendlyDbError({ message: upload.error.message });
  const { error } = await supabase.from("loan_documents").insert({
    loan_id: loan.id,
    branch_id: loan.branch_id,
    document_type: documentType,
    file_name: file.name.slice(0, 200),
    storage_path: storagePath,
    mime_type: file.type,
    size_bytes: file.size,
  });
  return error ? friendlyDbError(error) : null;
}

/** Whether the form sent a file under `key`, without reading it (reading a staged file uses it up). */
function hasFile(formData: FormData, key: string) {
  const v = formData.get(key);
  return v instanceof File ? v.size > 0 : typeof v === "string" && v.length > 0;
}

export async function saveLoan(id: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(creditModule);
  const parsed = loanSchema.safeParse(formObject(formData, LOAN_FIELDS));
  const supabase = await createClient();
  const productCode = String(formData.get("product_code") ?? "");
  const form = productCode ? await productForm(supabase, productCode) : null;
  const extra = details(form?.application, formData);
  // A new application needs the applicant's passport photograph.
  const passportMissing = !id && !hasFile(formData, "passport");
  if (!parsed.success || "fieldErrors" in extra || passportMissing) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : fieldErrors(parsed.error)),
        ...("fieldErrors" in extra ? extra.fieldErrors : {}),
        ...(passportMissing ? { passport: "Upload the applicant's passport photograph" } : {}),
      },
    };
  }
  const form_details = extra.details;
  const { applicant_type, member_id, branch_id, applicant_name, applicant_bank_name, applicant_bank_account_no, ...terms } = parsed.data;
  const nonMember = { applicant_name, applicant_bank_name, applicant_bank_account_no };

  if (id) {
    // Who the loan is for and its branch are fixed once the application exists; a non-member's details can be corrected.
    const { data: current } = await supabase.from("loans").select("member_id").eq("id", id).maybeSingle();
    if (!current) return { error: "Loan not found." };
    const changes = current.member_id ? terms : { ...terms, ...nonMember };
    const { data, error } = await supabase.from("loans").update({ ...changes, form_details }).eq("id", id).select("id");
    if (error) return { error: friendlyDbError(error) };
    if (!data?.length) return { error: "You can't edit this application right now." };
    revalidatePath(loanPath(id));
    redirect(loanPath(id));
  }

  const passport = await formFile(formData, "passport");
  if (!passport) return { fieldErrors: { passport: "Upload the applicant's passport photograph" } };
  const problem = passport.type.startsWith("image/") ? loanFileProblem(passport) : "Upload the photograph as a JPEG or PNG";
  if (problem) return { fieldErrors: { passport: problem } };

  let row;
  if (applicant_type === "member") {
    const { data: member } = await supabase.from("members").select("branch_id").eq("id", member_id).maybeSingle();
    if (!member) return { fieldErrors: { member_id: "Choose an approved member" } };
    // branch_id is set from the member by the database too.
    row = { ...terms, member_id, branch_id: member.branch_id };
  } else {
    row = { ...terms, ...nonMember, member_id: null, branch_id };
  }
  const { data, error } = await supabase
    .from("loans")
    .insert({ ...row, form_details, loan_no: "pending" })
    .select("id, branch_id")
    .single();
  if (error) return { error: friendlyDbError(error) };
  const uploadError = await storeLoanFile(supabase, data, "passport_photo", passport);
  revalidatePath("/credit", "layout");
  // The application exists either way; if the photo didn't save, it can be added from the loan's page.
  redirect(uploadError ? `${loanPath(data.id)}?passport=failed` : loanPath(data.id));
}

export async function addGuarantor(loanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(creditModule);
  const parsed = guarantorSchema.safeParse(
    formObject(formData, ["full_name", "phone", "address", "relationship", "occupation", "employer", "monthly_income", "is_member"]),
  );
  const supabase = await createClient();
  const { data: loan } = await supabase.from("loans").select("branch_id, product_code").eq("id", loanId).maybeSingle();
  if (!loan) return { error: "Loan not found." };
  const extra = details((await productForm(supabase, loan.product_code))?.guarantor, formData);
  if (!parsed.success || "fieldErrors" in extra) {
    return { fieldErrors: { ...(parsed.success ? {} : fieldErrors(parsed.error)), ...("fieldErrors" in extra ? extra.fieldErrors : {}) } };
  }
  const { error } = await supabase
    .from("loan_guarantors")
    .insert({ ...parsed.data, form_details: extra.details, loan_id: loanId, branch_id: loan.branch_id });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath(loanPath(loanId));
  return { ok: true };
}

export async function addCollateral(loanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(creditModule);
  const parsed = collateralSchema.safeParse(formObject(formData, ["collateral_type", "description", "estimated_value", "valuation_date", "valued_by"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data: loan } = await supabase.from("loans").select("branch_id").eq("id", loanId).maybeSingle();
  if (!loan) return { error: "Loan not found." };
  const { error } = await supabase.from("loan_collaterals").insert({ ...parsed.data, loan_id: loanId, branch_id: loan.branch_id });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath(loanPath(loanId));
  return { ok: true };
}

export async function removeLoanPart(loanId: string, table: "loan_guarantors" | "loan_collaterals" | "loan_documents", id: string): Promise<ActionState> {
  await requireModule(creditModule);
  const supabase = await createClient();
  const { data, error } = await supabase.from(table).delete().eq("id", id).eq("loan_id", loanId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't remove this right now." };
  revalidatePath(loanPath(loanId));
  return { ok: true };
}

export async function uploadLoanDocument(loanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(creditModule);
  const parsed = loanDocumentSchema.safeParse({ document_type: formData.get("document_type") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const file = await formFile(formData);
  if (!(file instanceof File) || file.size === 0) return { fieldErrors: { file: "Choose a file to upload" } };
  const problem = loanFileProblem(file);
  if (problem) return { fieldErrors: { file: problem } };

  const supabase = await createClient();
  const { data: loan } = await supabase.from("loans").select("id, branch_id").eq("id", loanId).maybeSingle();
  if (!loan) return { error: "Loan not found." };
  const error = await storeLoanFile(supabase, loan, parsed.data.document_type, file);
  if (error) return { error };
  revalidatePath(loanPath(loanId));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------

export async function submitLoan(id: string): Promise<ActionState> {
  return run("submit_loan", { p_loan_id: id }, id);
}

export async function appraiseLoan(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = appraisalSchema.safeParse(
    formObject(formData, ["bureau_check", "bureau_name", "bureau_score", "risk_rating", "recommendation", "recommended_amount", "notes"]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  return run(
    "appraise_loan",
    {
      p_loan_id: id,
      p_bureau_check: v.bureau_check,
      p_bureau_name: v.bureau_name,
      p_bureau_score: v.bureau_score,
      p_risk_rating: v.risk_rating,
      p_recommendation: v.recommendation,
      p_recommended_amount: v.recommendation === "approve" ? v.recommended_amount : null,
      p_notes: v.notes,
    },
    id,
  );
}

export async function returnLoan(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = reasonSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return run("return_loan", { p_loan_id: id, p_reason: parsed.data.reason }, id);
}

export async function decideLoan(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = decisionSchema.safeParse(formObject(formData, ["decision", "approved_amount", "note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const approve = parsed.data.decision === "approve";
  return run(
    "decide_loan",
    { p_loan_id: id, p_approve: approve, p_approved_amount: approve ? parsed.data.approved_amount : null, p_note: parsed.data.note },
    id,
  );
}

export async function businessDecideLoan(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = businessDecisionSchema.safeParse(formObject(formData, ["decision", "note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return run("business_decide_loan", { p_loan_id: id, p_approve: parsed.data.decision === "approve", p_note: parsed.data.note }, id);
}

export async function confirmGuarantor(loanId: string, guarantorId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = guarantorConfirmationSchema.safeParse({ note: formData.get("note") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return run("confirm_loan_guarantor", { p_guarantor_id: guarantorId, p_note: parsed.data.note }, loanId);
}

export async function recordChecklist(loanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = checklistSchema.safeParse({
    items: formData.getAll("item").map((item) => ({
      item: String(item),
      answer: String(formData.get(`answer_${item}`) ?? ""),
      remark: String(formData.get(`remark_${item}`) ?? ""),
    })),
    verification_methods: formData.getAll("verification_methods").map(String),
    kyc_status: formData.get("kyc_status") ?? "",
    kyc_recommendation: formData.get("kyc_recommendation") ?? "",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  return run(
    "record_loan_checklist",
    {
      p_loan_id: loanId,
      p_items: v.items,
      p_verification_methods: v.verification_methods,
      p_kyc_status: v.kyc_status,
      p_kyc_recommendation: v.kyc_recommendation,
      p_note: v.note,
    },
    loanId,
  );
}

export async function cancelLoan(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = reasonSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return run("cancel_loan", { p_loan_id: id, p_reason: parsed.data.reason }, id);
}

export async function reassignOfficer(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const officer = String(formData.get("account_officer_id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(officer)) return { fieldErrors: { account_officer_id: "Choose an account officer" } };
  return run("reassign_loan_officer", { p_loan_id: id, p_officer_id: officer }, id);
}

export async function requestRestructure(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = restructureSchema.safeParse(
    formObject(formData, ["tenor_months", "repayment_frequency", "interest_rate", "rate_basis", "interest_method", "first_repayment_date", "reason"]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  return run(
    "request_loan_restructure",
    {
      p_loan_id: id,
      p_tenor_months: v.tenor_months,
      p_frequency: v.repayment_frequency,
      p_interest_rate: v.interest_rate,
      p_rate_basis: v.rate_basis,
      p_interest_method: v.interest_method,
      p_first_due: v.first_repayment_date,
      p_reason: v.reason,
    },
    id,
  );
}

export async function decideRestructure(loanId: string, restructureId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = restructureDecisionSchema.safeParse(formObject(formData, ["decision", "note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return run("decide_loan_restructure", { p_id: restructureId, p_approve: parsed.data.decision === "approve", p_note: parsed.data.note }, loanId);
}

export async function applyPenalty(loanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = penaltySchema.safeParse(formObject(formData, ["basis", "rate", "amount", "reason"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  return run(
    "apply_loan_penalty",
    { p_loan_id: loanId, p_rate: v.basis === "rate" ? v.rate : null, p_amount: v.basis === "amount" ? v.amount : null, p_reason: v.reason },
    loanId,
  );
}

export async function withdrawPenalty(loanId: string, chargeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = reasonSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return run("withdraw_loan_penalty", { p_charge_id: chargeId, p_reason: parsed.data.reason }, loanId);
}

export async function recordReminder(loanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(creditModule);
  const parsed = reminderSchema.safeParse(formObject(formData, ["kind", "channel", "due_date", "amount", "note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data: loan } = await supabase.from("loans").select("branch_id").eq("id", loanId).maybeSingle();
  if (!loan) return { error: "Loan not found." };
  const { error } = await supabase.from("loan_reminders").insert({ ...parsed.data, loan_id: loanId, branch_id: loan.branch_id });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/credit/reminders");
  revalidatePath(loanPath(loanId));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Loan products
// ---------------------------------------------------------------------------

const PRODUCT_FIELDS = [
  "code",
  "name",
  "description",
  "interest_rate",
  "rate_basis",
  "interest_method",
  "min_amount",
  "max_amount",
  "max_tenor_months",
  "requires_guarantor",
  "requires_collateral",
  "requires_proforma",
  "is_active",
] as const;

export async function saveProduct(code: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(creditModule);
  const parsed = productSchema.safeParse({ ...formObject(formData, PRODUCT_FIELDS), ...(code ? { code } : {}) });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { code: newCode, ...values } = parsed.data;
  const { data, error } = code
    ? await supabase.from("loan_products").update(values).eq("code", code).select("code")
    : await supabase.from("loan_products").insert({ code: newCode, ...values, sort_order: 100 }).select("code");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change loan products." };
  revalidatePath("/credit/products");
  return { ok: true };
}
