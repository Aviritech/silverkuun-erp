"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { getCurrentStaff, requireModule, requirePermission } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { setLoginBlocked } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { requireMyEmployee } from "@/modules/me/queries";
import { hrModule } from "../module";
import * as notices from "../notices";
import { storeEmployeeFile } from "../onboarding/files";
import { clearanceSchema, clearSchema, exitQuestionSchema, interviewSchema, resignationSchema, reviewSchema } from "./schemas";

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]));
}

function refresh(caseId?: string) {
  revalidatePath("/hr/offboarding");
  if (caseId) revalidatePath(`/hr/offboarding/${caseId}`);
  revalidatePath("/me/resignation");
  revalidatePath("/me/clearances");
}

/** What each step tells people by email; steps not listed send nothing. */
const EMAILS: Partial<Record<string, Parameters<typeof notices.resignationEvent>[1]>> = {
  withdraw_resignation: "withdrawn",
  submit_exit_questionnaire: "questionnaireDone",
  schedule_exit_interview: "interview",
  send_exit_questionnaire: "questionnaire",
  send_resignation_to_clearance: "clearance",
  clear_resignation: "cleared",
};

async function rpc(fn: string, args: Record<string, unknown>, caseId?: string): Promise<ActionState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return { error: friendlyDbError(error) };
  const email = EMAILS[fn];
  if (email && caseId) await notices.resignationEvent(caseId, email);
  refresh(caseId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The employee
// ---------------------------------------------------------------------------

export async function submitResignation(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const parsed = resignationSchema.safeParse(formObject(formData, ["letter_text", "proposed_last_day"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  // Check before uploading anything, so a resignation without a letter doesn't leave a stray file.
  const hasFile = formData.get("file") instanceof File ? (formData.get("file") as File).size > 0 : !!formData.get("file");
  if (!parsed.data.letter_text && !hasFile) return { fieldErrors: { letter_text: "Write your resignation letter or upload it" } };

  const result = await storeEmployeeFile(formData, employee.id);
  if ("fieldErrors" in result) return { fieldErrors: result.fieldErrors };
  if ("error" in result) return { error: result.error };

  const state = await rpc("submit_resignation", {
    p_letter_text: parsed.data.letter_text,
    p_proposed_last_day: parsed.data.proposed_last_day,
    p_file_name: result.stored?.file_name ?? null,
    p_storage_path: result.stored?.storage_path ?? null,
    p_mime_type: result.stored?.mime_type ?? null,
    p_size_bytes: result.stored?.size_bytes ?? null,
  });
  if (state.ok) await notices.resignationSubmitted(employee.id);
  return state;
}

export async function withdrawResignation(caseId: string): Promise<ActionState> {
  await requireMyEmployee();
  return rpc("withdraw_resignation", { p_case_id: caseId }, caseId);
}

export async function acceptExitInterview(caseId: string): Promise<ActionState> {
  await requireMyEmployee();
  return rpc("accept_exit_interview", { p_case_id: caseId }, caseId);
}

export async function startExitQuestionnaire(caseId: string): Promise<ActionState> {
  await requireMyEmployee();
  return rpc("start_exit_questionnaire", { p_case_id: caseId }, caseId);
}

export async function submitExitQuestionnaire(caseId: string, count: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireMyEmployee();
  const answers = Array.from({ length: count }, (_, i) => String(formData.get(`answer_${i}`) ?? "").trim());
  const blank = answers.findIndex((a) => a === "");
  if (blank >= 0) {
    return {
      fieldErrors: Object.fromEntries(answers.flatMap((a, i) => (a === "" ? [[`answer_${i}`, "Answer this question"]] : []))),
    };
  }
  const tooLong = answers.findIndex((a) => a.length > 4000);
  if (tooLong >= 0) return { fieldErrors: { [`answer_${tooLong}`]: "Keep it under 4,000 characters" } };
  return rpc("submit_exit_questionnaire", { p_case_id: caseId, p_answers: answers }, caseId);
}

// ---------------------------------------------------------------------------
// HR
// ---------------------------------------------------------------------------

export async function scheduleExitInterview(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = interviewSchema.safeParse(formObject(formData, ["interview_at", "venue"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return rpc("schedule_exit_interview", { p_case_id: caseId, p_at: parsed.data.interview_at, p_venue: parsed.data.venue }, caseId);
}

export async function sendExitQuestionnaire(caseId: string): Promise<ActionState> {
  await requireModule(hrModule);
  return rpc("send_exit_questionnaire", { p_case_id: caseId }, caseId);
}

export async function reviewResignation(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = reviewSchema.safeParse(formObject(formData, ["last_working_day", "note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return rpc(
    "review_resignation",
    { p_case_id: caseId, p_last_working_day: parsed.data.last_working_day, p_note: parsed.data.note },
    caseId,
  );
}

export async function sendToClearance(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = clearanceSchema.safeParse({ officer_ids: formData.getAll("officer_ids").map(String), note: formData.get("note") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return rpc("send_resignation_to_clearance", { p_case_id: caseId, p_officer_ids: parsed.data.officer_ids, p_note: parsed.data.note }, caseId);
}

/** A named clearance officer (from My HR) or HR clears the employee. */
export async function clearResignation(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = clearSchema.safeParse(formObject(formData, ["note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  return rpc("clear_resignation", { p_case_id: caseId, p_note: parsed.data.note }, caseId);
}

/** The Head of HR closes the file now, or schedules it to close after the last working day. */
export async function closeResignation(caseId: string, onLastDay: boolean): Promise<ActionState> {
  await requireModule(hrModule);
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("close_resignation", { p_case_id: caseId, p_on_last_day: onLastDay })
    .single<{ status: string; employee_id: string }>();
  if (error) return { error: friendlyDbError(error) };
  refresh(caseId);
  revalidatePath(`/hr/employees/${data.employee_id}`);
  if (data.status !== "completed") return { ok: true };

  // The database has already switched the account off; also stop any open session from refreshing.
  const { data: employee } = await supabase.from("employees").select("staff_id").eq("id", data.employee_id).maybeSingle();
  if (employee?.staff_id) {
    const blockError = await setLoginBlocked(employee.staff_id as string, true);
    if (blockError) {
      console.error("Couldn't block sign-in after closing a resignation", { caseId, blockError });
      return { ok: true, message: "File closed and ERP access removed. Their sign-in couldn't be blocked; tell the system administrator." };
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Exit questions (hr.config)
// ---------------------------------------------------------------------------

function refreshQuestions() {
  revalidatePath("/hr/settings/exit-questions");
}

export async function addExitQuestion(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePermission("hr.config");
  const parsed = exitQuestionSchema.safeParse(formObject(formData, ["text", "sort_order"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("exit_questions").insert(parsed.data);
  if (error) return { error: friendlyDbError(error) };
  refreshQuestions();
  return { ok: true };
}

export async function updateExitQuestion(questionId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePermission("hr.config");
  const parsed = exitQuestionSchema.safeParse(formObject(formData, ["text", "sort_order"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase.from("exit_questions").update(parsed.data).eq("id", questionId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change the exit questions." };
  refreshQuestions();
  return { ok: true };
}

export async function setExitQuestionActive(questionId: string, isActive: boolean): Promise<ActionState> {
  await requirePermission("hr.config");
  const supabase = await createClient();
  const { data, error } = await supabase.from("exit_questions").update({ is_active: isActive }).eq("id", questionId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change the exit questions." };
  refreshQuestions();
  return { ok: true };
}
