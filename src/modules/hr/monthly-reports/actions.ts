"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { requireModule } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { requireMyEmployee } from "@/modules/me/queries";
import { hrModule } from "../module";
import { MAX_REPORT_BYTES, monthOf, REPORT_FILE_TYPES } from "./constants";
import { reportSchema, reviewSchema } from "./schemas";

function refresh() {
  revalidatePath("/hr/monthly-reports");
  revalidatePath("/me/reports");
}

/**
 * The signed-in employee hands in (or replaces) their report for a month. The document goes into their own folder
 * in "hr-documents"; leaving it out when the month already has a report keeps the current document.
 */
export async function submitMonthlyReport(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const parsed = reportSchema.safeParse({
    month: formData.get("month") ?? "",
    title: formData.get("title") ?? "",
    summary: formData.get("summary") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.month > monthOf()) return { fieldErrors: { month: "You can't submit a report for a future month" } };

  const supabase = await createClient();
  const file = await formFile(formData);
  let stored: { name: string; path: string; type: string; size: number } | null = null;
  if (file) {
    if (!(REPORT_FILE_TYPES as readonly string[]).includes(file.type)) return { fieldErrors: { file: "Upload a PDF, Word document, JPEG or PNG" } };
    if (file.size > MAX_REPORT_BYTES) return { fieldErrors: { file: "Files can be at most 10 MB" } };
    const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100) || "report";
    const path = `${employee.id}/monthly-reports/${randomUUID()}-${safeName}`;
    const upload = await supabase.storage.from("hr-documents").upload(path, file, { contentType: file.type, upsert: false });
    if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };
    stored = { name: file.name.slice(0, 200), path, type: file.type, size: file.size };
  }

  const { error } = await supabase.rpc("submit_monthly_report", {
    p_period: `${parsed.data.month}-01`,
    p_title: parsed.data.title,
    p_summary: parsed.data.summary,
    p_file_name: stored?.name ?? null,
    p_storage_path: stored?.path ?? null,
    p_mime_type: stored?.type ?? null,
    p_size_bytes: stored?.size ?? null,
  });
  if (error) return /attach your report/i.test(error.message) ? { fieldErrors: { file: "Attach your report document" } } : { error: friendlyDbError(error) };
  refresh();
  return { ok: true };
}

export async function deleteMonthlyReport(reportId: string): Promise<ActionState> {
  await requireMyEmployee();
  const supabase = await createClient();
  const { data, error } = await supabase.from("monthly_reports").delete().eq("id", reportId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "This report has been reviewed, so it can't be deleted. Submit it again to replace it." };
  refresh();
  return { ok: true };
}

export async function reviewMonthlyReport(reportId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.manage") && !staff.permissions.has("performance.review")) {
    return { error: "You don't have permission to do that." };
  }
  const parsed = reviewSchema.safeParse({ comment: formData.get("comment") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("review_monthly_report", { p_report_id: reportId, p_comment: parsed.data.comment });
  if (error) return { error: friendlyDbError(error) };
  refresh();
  return { ok: true };
}
