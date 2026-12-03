"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireModule, requirePermission } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { requireMyEmployee } from "@/modules/me/queries";
import { hrModule } from "../module";
import * as notices from "../notices";
import { concludeSchema, hearingResponseSchema, newCaseSchema, recommendationSchema, updateCaseSchema } from "./schemas";

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]));
}

function ids(formData: FormData, key: string) {
  return formData.getAll(key).map(String).filter(Boolean);
}

function refresh(caseId?: string) {
  revalidatePath("/hr/disciplinary");
  if (caseId) revalidatePath(`/hr/disciplinary/${caseId}`);
  revalidatePath("/me/hearings");
}

const CASE_FIELDS = ["title", "description", "hearing_at", "venue"] as const;

export async function createCase(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.manage");
  const parsed = newCaseSchema.safeParse({
    ...formObject(formData, ["employee_id", "staff_query_id", ...CASE_FIELDS]),
    member_ids: ids(formData, "member_ids"),
    witness_ids: ids(formData, "witness_ids"),
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("create_disciplinary_case", {
      p_employee_id: v.employee_id,
      p_title: v.title,
      p_description: v.description,
      p_hearing_at: v.hearing_at,
      p_venue: v.venue,
      p_member_ids: v.member_ids,
      p_witness_ids: v.witness_ids,
      p_staff_query_id: v.staff_query_id,
    })
    .single();
  if (error) return { error: friendlyDbError(error) };
  const caseId = (data as { id: string }).id;
  if (v.hearing_at) await notices.hearingScheduled(caseId, false);
  refresh();
  redirect(`/hr/disciplinary/${caseId}`);
}

export async function updateCase(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = updateCaseSchema.safeParse({
    ...formObject(formData, CASE_FIELDS),
    member_ids: ids(formData, "member_ids"),
    witness_ids: ids(formData, "witness_ids"),
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const supabase = await createClient();
  const { data: before } = await supabase.from("disciplinary_cases").select("hearing_at, venue").eq("id", caseId).maybeSingle();
  const { error } = await supabase.rpc("update_disciplinary_case", {
    p_case_id: caseId,
    p_title: v.title,
    p_description: v.description,
    p_hearing_at: v.hearing_at,
    p_venue: v.venue,
    p_member_ids: v.member_ids,
    p_witness_ids: v.witness_ids,
  });
  if (error) return { error: friendlyDbError(error) };
  const { data: after } = await supabase.from("disciplinary_cases").select("hearing_at, venue").eq("id", caseId).maybeSingle();
  const time = (t: string | null | undefined) => (t ? new Date(t).getTime() : null);
  if (before && after?.hearing_at && (time(before.hearing_at) !== time(after.hearing_at) || before.venue !== after.venue)) {
    await notices.hearingScheduled(caseId, !!before.hearing_at);
  }
  refresh(caseId);
  return { ok: true };
}

export async function setCaseStatus(caseId: string, status: "pending" | "in_progress"): Promise<ActionState> {
  await requireModule(hrModule);
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_disciplinary_case_status", { p_case_id: caseId, p_status: status });
  if (error) return { error: friendlyDbError(error) };
  refresh(caseId);
  return { ok: true };
}

export async function concludeCase(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  await requirePermission("hr.approve");
  const parsed = concludeSchema.safeParse(formObject(formData, ["outcome", "conclusion"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("conclude_disciplinary_case", {
    p_case_id: caseId,
    p_outcome: parsed.data.outcome,
    p_conclusion: parsed.data.conclusion,
  });
  if (error) return { error: friendlyDbError(error) };
  await notices.caseConcluded(caseId);
  refresh(caseId);
  return { ok: true };
}

/** HR (from the case page) or a committee member (from My HR) adds a recommendation. */
export async function addRecommendation(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = recommendationSchema.safeParse(formObject(formData, ["recommendation"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_disciplinary_recommendation", { p_case_id: caseId, p_recommendation: parsed.data.recommendation });
  if (error) return { error: friendlyDbError(error) };
  refresh(caseId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// My hearings
// ---------------------------------------------------------------------------

export async function answerHearing(caseId: string, accept: boolean, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const parsed = hearingResponseSchema.safeParse(formObject(formData, ["note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_to_hearing", { p_case_id: caseId, p_accept: accept, p_note: parsed.data.note });
  if (error) return { error: friendlyDbError(error) };
  await notices.hearingAnswered(caseId, employee.id, accept);
  refresh(caseId);
  return { ok: true };
}
