"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireModule } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { formatMoney } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from "./constants";
import { administrationModule } from "./module";
import {
  addMonths,
  amendmentSchema,
  approvalSchema,
  contributionSchema,
  documentSchema,
  fieldErrors,
  issueSchema,
  liquidationSchema,
  logTopUpSchema,
  marketerReviewSchema,
  memberSchema,
  memberRow,
  payDayChangeSchema,
  planSchema,
  returnSchema,
  reversalSchema,
  rolloverSchema,
  sendToStaffSchema,
  specialRateSchema,
  targetSchema,
} from "./schemas";
import { formFile } from "@/lib/uploads/server";

export type { ActionState };

const MEMBER_FIELDS = Object.keys(memberSchema.shape);

/** A coded bank takes its name from the CBN list in the database; a bank without a code is entered by name. */
function bankProblem(v: {
  bank_code: string | null;
  bank_name: string | null;
  bank_account_no: string | null;
}): Record<string, string> | null {
  const hasBank = Boolean(v.bank_code || v.bank_name);
  if (hasBank && !v.bank_account_no)
    return { bank_account_no: "Enter the 10-digit account number" };
  if (!hasBank && v.bank_account_no) return { bank_code: "Choose the bank" };
  return null;
}

function withBank<
  T extends { bank_code: string | null; bank_name: string | null },
>(v: T): T {
  return v.bank_code ? { ...v, bank_name: null } : v;
}

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(
    keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]),
  );
}

function memberPath(memberId: string) {
  return `/administration/members/${memberId}`;
}

export async function createMember(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = memberSchema.safeParse(formObject(formData, MEMBER_FIELDS));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const bank = bankProblem(parsed.data);
  if (bank) return { fieldErrors: bank };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .insert(memberRow(withBank(parsed.data)))
    .select("id")
    .single();
  if (error) return { error: friendlyDbError(error) };

  revalidatePath("/administration", "layout");
  redirect(memberPath(data.id));
}

export async function updateMember(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = memberSchema
    .omit({ branch_id: true })
    .safeParse(formObject(formData, MEMBER_FIELDS));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const bank = bankProblem(parsed.data);
  if (bank) return { fieldErrors: bank };

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("members")
    .select("status")
    .eq("id", memberId)
    .maybeSingle();
  if (!current) return { error: "Member not found." };

  let update: Record<string, unknown> = memberRow(withBank(parsed.data));
  if (current.status === "approved") {
    const reason = amendmentSchema.safeParse({
      amendment_reason: formData.get("amendment_reason") ?? "",
    });
    if (!reason.success) return { fieldErrors: fieldErrors(reason.error) };
    update = { ...update, amendment_reason: reason.data.amendment_reason };
  }

  const { data, error } = await supabase
    .from("members")
    .update(update)
    .eq("id", memberId)
    .select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't edit this member right now." };

  revalidatePath(memberPath(memberId));
  redirect(memberPath(memberId));
}

export async function uploadDocument(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = documentSchema.safeParse({
    document_type: formData.get("document_type") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const file = await formFile(formData);
  if (!(file instanceof File) || file.size === 0)
    return { fieldErrors: { file: "Choose a file to upload" } };
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(file.type)) {
    return { fieldErrors: { file: "Upload a PDF, JPEG or PNG" } };
  }
  if (file.size > MAX_UPLOAD_BYTES)
    return { fieldErrors: { file: "Files can be at most 10 MB" } };

  const supabase = await createClient();
  const { data: member } = await supabase
    .from("members")
    .select("id, branch_id")
    .eq("id", memberId)
    .maybeSingle();
  if (!member) return { error: "Member not found." };

  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100);
  const storagePath = `${member.branch_id}/${member.id}/${randomUUID()}-${safeName}`;

  const upload = await supabase.storage
    .from("member-documents")
    .upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error)
    return { error: friendlyDbError({ message: upload.error.message }) };

  const { error } = await supabase.from("member_documents").insert({
    member_id: member.id,
    branch_id: member.branch_id,
    document_type: parsed.data.document_type,
    file_name: file.name.slice(0, 200),
    storage_path: storagePath,
    mime_type: file.type,
    size_bytes: file.size,
  });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath(memberPath(memberId));
  return { ok: true };
}

export async function removeDocument(
  memberId: string,
  documentId: string,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("member_documents")
    .delete()
    .eq("id", documentId)
    .select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't remove this document." };
  revalidatePath(memberPath(memberId));
  return { ok: true };
}

/** Sends the file to the staff member (any department) who brought the client in, to confirm they know them. */
export async function sendToStaff(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = sendToStaffSchema.safeParse({ staff_id: formData.get("staff_id") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("send_member_to_staff", {
    p_member_id: memberId,
    p_staff_id: parsed.data.staff_id,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

/** Operations has checked a receipt Accounts recorded against the member's records. */
export async function confirmReceipt(
  transactionId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = marketerReviewSchema.safeParse({
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_member_receipt", {
    p_id: transactionId,
    p_note: parsed.data.note,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

/** The receipt doesn't match the member's records: back to Accounts with the reason. */
export async function returnReceipt(
  transactionId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = returnSchema.safeParse({
    reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("return_member_receipt", {
    p_id: transactionId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

export async function marketerReview(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = marketerReviewSchema.safeParse({
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("marketer_review_member", {
    p_member_id: memberId,
    p_note: parsed.data.note,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

export async function submitMember(memberId: string): Promise<ActionState> {
  await requireModule(administrationModule);
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_member", {
    p_member_id: memberId,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

export async function approveMember(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = approvalSchema.safeParse({
    signature: formData.get("signature") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_member", {
    p_member_id: memberId,
    p_signature: parsed.data.signature,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

export async function returnMember(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = returnSchema.safeParse({
    reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("return_member", {
    p_member_id: memberId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

export async function addPlan(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = planSchema.safeParse(
    formObject(formData, [
      "plan_type",
      "contribution_amount",
      "contribution_frequency",
      "start_date",
      "maturity_date",
      "tenure_months",
      "interest_pay_day",
    ]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const { tenure_months, ...plan } = parsed.data;

  const supabase = await createClient();
  const { data: member } = await supabase
    .from("members")
    .select("id, branch_id")
    .eq("id", memberId)
    .maybeSingle();
  if (!member) return { error: "Member not found." };

  // Fixed-tenure plans (Target and Child savings) mature that many months after they start. The database checks the
  // tenure and minimum amount again.
  const { data: planType } = await supabase
    .from("plan_types")
    .select("tenure_months, min_amount, dividends_at_maturity")
    .eq("code", plan.plan_type)
    .maybeSingle();
  if (!planType) return { fieldErrors: { plan_type: "Choose a plan" } };
  // Monthly interest is paid on the day chosen here; plans that pay at maturity have no pay day.
  if (planType.dividends_at_maturity) plan.interest_pay_day = null;
  else if (!plan.interest_pay_day) return { fieldErrors: { interest_pay_day: "Choose the day of the month interest is paid" } };
  const tenures = planType.tenure_months as number[] | null;
  if (tenures) {
    if (!tenure_months || !tenures.includes(tenure_months)) {
      return { fieldErrors: { tenure_months: `Choose ${tenures.join(", ")} months` } };
    }
    plan.maturity_date = addMonths(plan.start_date, tenure_months);
  } else if (!plan.maturity_date) {
    return { fieldErrors: { maturity_date: "Enter a maturity date" } };
  }
  if (planType.min_amount && plan.contribution_amount < Number(planType.min_amount)) {
    return { fieldErrors: { contribution_amount: `At least ${formatMoney(planType.min_amount)} for this plan` } };
  }

  const { error } = await supabase
    .from("member_plans")
    .insert({
      ...plan,
      member_id: member.id,
      branch_id: member.branch_id,
    });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath(memberPath(memberId));
  return { ok: true };
}

/** Changes the day an active plan's monthly interest is paid. Needs members.amend and a reason; the database checks both. */
export async function changePlanPayDay(
  memberId: string,
  planId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = payDayChangeSchema.safeParse(formObject(formData, ["interest_pay_day", "reason"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("change_plan_interest_pay_day", {
    p_plan_id: planId,
    p_day: parsed.data.interest_pay_day,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath(memberPath(memberId));
  return { ok: true };
}

export async function recordContribution(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = contributionSchema.safeParse(
    formObject(formData, [
      "member_plan_id",
      "kind",
      "amount",
      "paid_on",
      "payment_method",
      "reference",
    ]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data: plan } = await supabase
    .from("member_plans")
    .select("id, member_id, branch_id")
    .eq("id", parsed.data.member_plan_id)
    .maybeSingle();
  if (!plan || plan.member_id !== memberId) return { error: "Plan not found." };

  // member_id and branch_id are overwritten from the plan by the database; they're sent only to satisfy NOT NULL.
  const { error } = await supabase
    .from("contributions")
    .insert({
      ...parsed.data,
      member_id: plan.member_id,
      branch_id: plan.branch_id,
    });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath(memberPath(memberId));
  return { ok: true };
}

export async function reverseContribution(
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = reversalSchema.safeParse(
    formObject(formData, ["contribution_id", "notes"]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data: original } = await supabase
    .from("contributions")
    .select("id, member_plan_id, member_id, branch_id, amount, payment_method")
    .eq("id", parsed.data.contribution_id)
    .maybeSingle();
  if (!original || original.member_id !== memberId)
    return { error: "Entry not found." };

  const { error } = await supabase.from("contributions").insert({
    member_plan_id: original.member_plan_id,
    member_id: original.member_id,
    branch_id: original.branch_id,
    kind: "reversal",
    amount: -Number(original.amount),
    paid_on: new Date().toISOString().slice(0, 10),
    payment_method: original.payment_method,
    reverses_id: original.id,
    notes: parsed.data.notes,
  });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath(memberPath(memberId));
  return { ok: true };
}

export async function verifyContribution(
  memberId: string,
  contributionId: string,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const supabase = await createClient();
  const { error } = await supabase.rpc("verify_contribution", {
    p_contribution_id: contributionId,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath(memberPath(memberId));
  return { ok: true };
}

export async function recordDocumentIssue(
  memberId: string,
  documentId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = issueSchema.safeParse(
    formObject(formData, ["issued_on", "issue_channel", "issue_note"]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_document_issue", {
    p_document_id: documentId,
    p_issued_on: parsed.data.issued_on,
    p_channel: parsed.data.issue_channel,
    p_note: parsed.data.issue_note,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath(memberPath(memberId));
  return { ok: true };
}

export async function saveBranchTarget(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = targetSchema.safeParse(
    formObject(formData, [
      "branch_id",
      "month",
      "registrations",
      "collections",
    ]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { month, ...target } = parsed.data;
  const { data, error } = await supabase
    .from("branch_targets")
    .upsert(
      { ...target, month: `${month}-01` },
      { onConflict: "branch_id,month" },
    )
    .select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't set targets for this branch." };
  revalidatePath("/administration/targets");
  return { ok: true, message: "Target saved." };
}

// ---------------------------------------------------------------------------
// Liquidation of a member's savings: Operations requests, the Branch Manager approves, Accounts pays.
// ---------------------------------------------------------------------------

const LIQUIDATION_FIELDS = [
  "amount",
  "beneficiary_account_name",
  "bank_code",
  "bank_name",
  "bank_account_no",
  "note",
  "new_plan_type",
  "new_contribution_amount",
  "new_contribution_frequency",
  "new_tenure_months",
  "new_interest_pay_day",
] as const;

function liquidationDone() {
  revalidatePath("/administration", "layout");
  revalidatePath("/accounts/liquidations");
  return { ok: true };
}

/** Raises a request for a plan, or (with `liquidationId`) corrects and resends one that was sent back. */
export async function requestLiquidation(
  planId: string | null,
  liquidationId: string | null,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = liquidationSchema.safeParse(formObject(formData, LIQUIDATION_FIELDS));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_liquidation", {
    p_id: liquidationId,
    p_plan_id: planId,
    p_amount: v.amount,
    p_account_name: v.beneficiary_account_name,
    p_bank_code: v.bank_code,
    p_bank_name: v.bank_code ? null : v.bank_name,
    p_account_no: v.bank_account_no,
    p_note: v.note,
    // Only a part payout carries a new plan; the database asks for one when the amount is below the savings.
    p_new_plan: v.new_plan_type
      ? {
          plan_type: v.new_plan_type,
          contribution_amount: v.new_contribution_amount,
          contribution_frequency: v.new_contribution_frequency ?? "one_off",
          tenure_months: v.new_tenure_months,
          interest_pay_day: v.new_interest_pay_day,
        }
      : null,
  });
  if (error) return { error: friendlyDbError(error) };
  return liquidationDone();
}

/** The Branch Manager approves (optional note) or rejects (reason required). */
export async function decideLiquidation(
  liquidationId: string,
  approve: boolean,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = approve
    ? marketerReviewSchema.safeParse({ note: formData.get("note") ?? "" })
    : returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const note = "note" in parsed.data ? parsed.data.note : parsed.data.reason;
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_liquidation", { p_id: liquidationId, p_approve: approve, p_note: note });
  if (error) return { error: friendlyDbError(error) };
  return liquidationDone();
}

/** Back to the officer for correction (Branch Manager before deciding, or Accounts before paying). */
export async function returnLiquidation(liquidationId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("return_liquidation", { p_id: liquidationId, p_reason: parsed.data.reason });
  if (error) return { error: friendlyDbError(error) };
  return liquidationDone();
}

export async function cancelLiquidation(liquidationId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_liquidation", { p_id: liquidationId, p_reason: parsed.data.reason });
  if (error) return { error: friendlyDbError(error) };
  return liquidationDone();
}

// ---------------------------------------------------------------------------
// Special rate on one plan: officer, Branch Manager, Head of Operations, Regional Manager, BDM, then the CEO.
// ---------------------------------------------------------------------------

function specialRateDone() {
  revalidatePath("/administration", "layout");
  return { ok: true };
}

export async function requestPlanRate(planId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = specialRateSchema.safeParse(formObject(formData, ["monthly_rate", "reason"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_plan_rate", {
    p_plan_id: planId,
    p_monthly_rate: parsed.data.monthly_rate,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: friendlyDbError(error) };
  return specialRateDone();
}

/** The person at the current step approves (optional note) or declines (reason required). */
export async function decidePlanRate(id: string, approve: boolean, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = approve
    ? marketerReviewSchema.safeParse({ note: formData.get("note") ?? "" })
    : returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const note = "note" in parsed.data ? parsed.data.note : parsed.data.reason;
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_plan_rate", { p_id: id, p_approve: approve, p_note: note });
  if (error) return { error: friendlyDbError(error) };
  return specialRateDone();
}

export async function cancelPlanRate(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_plan_rate", { p_id: id, p_note: parsed.data.reason });
  if (error) return { error: friendlyDbError(error) };
  return specialRateDone();
}

// ---------------------------------------------------------------------------
// Roll-over of a matured plan: Operations asks, the Branch Manager approves and the capital moves to a new plan.
// ---------------------------------------------------------------------------

export async function requestRollover(planId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = rolloverSchema.safeParse({
    tenure_months: formData.get("tenure_months") ?? "",
    include_earnings: formData.get("include_earnings") ?? "capital",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_plan_rollover", {
    p_plan_id: planId,
    p_tenure_months: parsed.data.tenure_months,
    p_include_earnings: parsed.data.include_earnings,
    p_note: parsed.data.note,
  });
  if (error) return { error: friendlyDbError(error) };
  return liquidationDone();
}

export async function decideRollover(id: string, approve: boolean, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = approve
    ? marketerReviewSchema.safeParse({ note: formData.get("note") ?? "" })
    : returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const note = "note" in parsed.data ? parsed.data.note : parsed.data.reason;
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_plan_rollover", { p_id: id, p_approve: approve, p_note: note });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/accounts", "layout");
  return liquidationDone();
}

export async function cancelRollover(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_plan_rollover", { p_id: id, p_note: parsed.data.reason });
  if (error) return { error: friendlyDbError(error) };
  return liquidationDone();
}

// ---------------------------------------------------------------------------
// Inflows from Accounts: the branch logs each one against the member's plan, or sends it back.
// ---------------------------------------------------------------------------

export async function logTopUp(topUpId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = logTopUpSchema.safeParse({
    member_plan_id: formData.get("member_plan_id") ?? "",
    note: formData.get("note") ?? "",
    inflow_type: formData.get("inflow_type") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("log_top_up", {
      p_id: topUpId,
      p_plan_id: parsed.data.member_plan_id,
      p_note: parsed.data.note,
      p_inflow_type: parsed.data.inflow_type,
    })
    .single<{ member_id: string }>();
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  revalidatePath(memberPath(data.member_id));
  return { ok: true };
}

export async function returnTopUp(topUpId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(administrationModule);
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("return_top_up", { p_id: topUpId, p_reason: parsed.data.reason });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration", "layout");
  return { ok: true };
}

/** The Operations officer chooses the plan (and what it is for) for a payment receipt waiting for confirmation. */
export async function choosePaymentReceiptPlan(
  receiptId: string,
  memberId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireModule(administrationModule);
  const planId = String(formData.get("member_plan_id") ?? "");
  const inflowType = String(formData.get("inflow_type") ?? "");
  if (!planId) return { fieldErrors: { member_plan_id: "Choose the plan" } };
  if (inflowType !== "contribution" && inflowType !== "top_up") return { fieldErrors: { inflow_type: "Say what the money is for" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("choose_payment_receipt_plan", { p_id: receiptId, p_member_plan_id: planId, p_inflow_type: inflowType });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/administration/payment-receipts");
  revalidatePath(memberPath(memberId));
  revalidatePath("/accounts/client-proofs");
  return { ok: true, message: "Plan saved. It's with the Receipts Confirmation Accountant now." };
}
