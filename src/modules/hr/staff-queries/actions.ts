"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireModule, requirePermission } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { getMyEmployee } from "@/modules/me/queries";
import * as notices from "../notices";
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from "../constants";
import { hrModule } from "../module";
import { closeQuerySchema, deductionSchema, issueQuerySchema, queryTypeSchema, respondSchema, supervisorsSchema } from "./schemas";

type Supabase = Awaited<ReturnType<typeof createClient>>;

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]));
}

function refresh(queryId?: string) {
  revalidatePath("/hr/queries");
  if (queryId) revalidatePath(`/hr/queries/${queryId}`);
  revalidatePath("/me/queries");
}

/**
 * Puts the chosen file in the employee's folder of the hr-documents bucket and returns its path and name. HR uploads
 * there under the hr.manage storage policy; employees upload into their own folder under the staff evidence policy.
 */
async function storeFile(
  supabase: Supabase,
  employeeId: string,
  formData: FormData,
): Promise<{ path: string | null; name: string | null } | { failure: ActionState }> {
  const file = await formFile(formData);
  if (!(file instanceof File) || file.size === 0) return { path: null, name: null };
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(file.type)) return { failure: { fieldErrors: { file: "Upload a PDF, JPEG or PNG" } } };
  if (file.size > MAX_UPLOAD_BYTES) return { failure: { fieldErrors: { file: "Files can be at most 10 MB" } } };
  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100);
  const path = `${employeeId}/queries/${randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from("hr-documents").upload(path, file, { contentType: file.type, upsert: false });
  if (upload.error) return { failure: { error: friendlyDbError({ message: upload.error.message }) } };
  return { path, name: file.name.slice(0, 200) };
}

// ---------------------------------------------------------------------------
// Query types (Head of HR)
// ---------------------------------------------------------------------------

function parseType(formData: FormData) {
  return queryTypeSchema.safeParse({
    ...formObject(formData, ["name", "description", "default_deduction_amount"]),
    deducts_pay: formData.get("deducts_pay") === "on",
  });
}

export async function addQueryType(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.config");
  const parsed = parseType(formData);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("query_types").insert({
    ...parsed.data,
    default_deduction_amount: parsed.data.deducts_pay && parsed.data.default_deduction_amount ? parsed.data.default_deduction_amount : null,
  });
  if (error) return { error: error.code === "23505" ? "There is already a query type with that name." : friendlyDbError(error) };
  revalidatePath("/hr/settings/query-types");
  return { ok: true };
}

export async function updateQueryType(typeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.config");
  const parsed = parseType(formData);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("query_types")
    .update({
      ...parsed.data,
      default_deduction_amount: parsed.data.deducts_pay && parsed.data.default_deduction_amount ? parsed.data.default_deduction_amount : null,
    })
    .eq("id", typeId)
    .select("id");
  if (error) return { error: error.code === "23505" ? "There is already a query type with that name." : friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change query types." };
  revalidatePath("/hr/settings/query-types");
  return { ok: true };
}

export async function setQueryTypeActive(typeId: string, active: boolean): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.config");
  const supabase = await createClient();
  const { data, error } = await supabase.from("query_types").update({ is_active: active }).eq("id", typeId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change query types." };
  revalidatePath("/hr/settings/query-types");
  return { ok: true };
}

export async function removeQueryType(typeId: string): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.config");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_query_type", { p_query_type_id: typeId });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/hr/settings/query-types");
  return { ok: true, message: data === "deactivated" ? "It has been used, so it was switched off instead." : undefined };
}

// ---------------------------------------------------------------------------
// Queries (HR)
// ---------------------------------------------------------------------------

export async function issueQuery(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.manage");
  const parsed = issueQuerySchema.safeParse({
    ...formObject(formData, ["employee_id", "query_type_id", "subject", "details", "response_due_on", "deduction_amount", "deduction_month"]),
    supervisor_ids: formData.getAll("supervisor_ids").map(String).filter(Boolean),
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;

  const supabase = await createClient();
  const letter = await storeFile(supabase, v.employee_id, formData);
  if ("failure" in letter) return letter.failure;

  const { data, error } = await supabase
    .rpc("issue_staff_query", {
      p_employee_id: v.employee_id,
      p_query_type_id: v.query_type_id,
      p_subject: v.subject,
      p_details: v.details,
      p_response_due_on: v.response_due_on,
      p_deduction_amount: v.deduction_amount,
      p_deduction_month: v.deduction_month,
      p_supervisor_ids: v.supervisor_ids,
      p_letter_path: letter.path,
      p_letter_name: letter.name,
    })
    .single();
  if (error) return { error: friendlyDbError(error) };
  const queryId = (data as { id: string }).id;
  await notices.queryIssued(queryId);
  refresh();
  redirect(`/hr/queries/${queryId}`);
}

export async function setQuerySupervisors(queryId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = supervisorsSchema.safeParse({ supervisor_ids: formData.getAll("supervisor_ids").map(String).filter(Boolean) });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data: before } = await supabase.from("staff_query_supervisors").select("employee_id").eq("query_id", queryId);
  const { error } = await supabase.rpc("set_staff_query_supervisors", { p_query_id: queryId, p_supervisor_ids: parsed.data.supervisor_ids });
  if (error) return { error: friendlyDbError(error) };
  await notices.querySupervisorsChanged(queryId, (before ?? []).map((s) => s.employee_id as string));
  refresh(queryId);
  return { ok: true };
}

export async function closeQuery(queryId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = closeQuerySchema.safeParse(formObject(formData, ["outcome", "deduction_amount", "deduction_month"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_staff_query", {
    p_query_id: queryId,
    p_outcome: parsed.data.outcome,
    p_deduction_amount: parsed.data.deduction_amount,
    p_deduction_month: parsed.data.deduction_month,
  });
  if (error) return { error: friendlyDbError(error) };
  await notices.queryClosed(queryId);
  refresh(queryId);
  return { ok: true };
}

export async function changeQueryDeduction(queryId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = deductionSchema.safeParse(formObject(formData, ["deduction_amount", "deduction_month"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("change_staff_query_deduction", {
    p_query_id: queryId,
    p_amount: parsed.data.deduction_amount,
    p_month: parsed.data.deduction_month,
  });
  if (error) return { error: friendlyDbError(error) };
  refresh(queryId);
  return { ok: true };
}

export async function withdrawQuery(queryId: string): Promise<ActionState> {
  await requireModule(hrModule);
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_staff_query", { p_query_id: queryId });
  if (error) return { error: friendlyDbError(error) };
  refresh(queryId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// My queries (the queried employee)
// ---------------------------------------------------------------------------

export async function respondToQuery(queryId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const employee = await getMyEmployee();
  if (!employee) return { error: "Your login isn't linked to an employee record. Ask HR." };
  const parsed = respondSchema.safeParse(formObject(formData, ["response"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const file = await storeFile(supabase, employee.id, formData);
  if ("failure" in file) return file.failure;
  if (!parsed.data.response && !file.path) return { fieldErrors: { response: "Write your response or attach a document" } };

  const { error } = await supabase.rpc("respond_to_staff_query", {
    p_query_id: queryId,
    p_response: parsed.data.response,
    p_file_path: file.path,
    p_file_name: file.name,
  });
  if (error) return { error: friendlyDbError(error) };
  await notices.queryResponded(queryId);
  refresh(queryId);
  return { ok: true };
}
