"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireModule } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { requireMyEmployee } from "@/modules/me/queries";
import { hrModule } from "../module";
import * as notices from "../notices";
import { documentTypeFor } from "./constants";
import { storeEmployeeFile } from "./files";
import { finishSchema, onboardingDocumentSchema, respondSchema, startOnboardingSchema, updateOnboardingSchema } from "./schemas";

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]));
}

function refresh(caseId?: string) {
  revalidatePath("/hr/onboarding");
  if (caseId) revalidatePath(`/hr/onboarding/${caseId}`);
  revalidatePath("/me/onboarding");
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Uploads the offer letter HR attached and files it on the employee's record. */
async function fileOfferLetter(
  supabase: Supabase,
  employeeId: string,
  formData: FormData,
): Promise<{ documentId: string | null } | { failure: ActionState }> {
  const result = await storeEmployeeFile(formData, employeeId);
  if ("fieldErrors" in result) return { failure: { fieldErrors: result.fieldErrors } };
  if ("error" in result) return { failure: { error: result.error } };
  if (!result.stored) return { documentId: null };
  const { data, error } = await supabase
    .from("employee_documents")
    .insert({ employee_id: employeeId, document_type: "offer_letter", ...result.stored })
    .select("id")
    .single();
  if (error) return { failure: { error: friendlyDbError(error) } };
  return { documentId: data.id as string };
}

// ---------------------------------------------------------------------------
// HR
// ---------------------------------------------------------------------------

export async function startOnboarding(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = startOnboardingSchema.safeParse(formObject(formData, ["employee_id", "start_date", "offer_message", "required_documents"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const letter = await fileOfferLetter(supabase, parsed.data.employee_id, formData);
  if ("failure" in letter) return letter.failure;
  if (!letter.documentId) return { fieldErrors: { file: "Attach the offer letter" } };

  const { data, error } = await supabase
    .rpc("start_onboarding", {
      p_employee_id: parsed.data.employee_id,
      p_start_date: parsed.data.start_date,
      p_offer_letter_id: letter.documentId,
      p_offer_message: parsed.data.offer_message,
      p_required_documents: parsed.data.required_documents,
    })
    .single<{ id: string }>();
  if (error) return { error: friendlyDbError(error) };
  await notices.onboardingStarted(data.id);
  refresh();
  redirect(`/hr/onboarding/${data.id}`);
}

export async function updateOnboarding(caseId: string, employeeId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = updateOnboardingSchema.safeParse(formObject(formData, ["start_date", "offer_message", "required_documents"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const letter = await fileOfferLetter(supabase, employeeId, formData);
  if ("failure" in letter) return letter.failure;

  const { error } = await supabase.rpc("update_onboarding", {
    p_case_id: caseId,
    p_start_date: parsed.data.start_date,
    p_offer_message: parsed.data.offer_message,
    p_required_documents: parsed.data.required_documents,
    p_offer_letter_id: letter.documentId,
  });
  if (error) return { error: friendlyDbError(error) };
  refresh(caseId);
  return { ok: true };
}

export async function finishOnboarding(caseId: string, complete: boolean, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireModule(hrModule);
  const parsed = finishSchema.safeParse(formObject(formData, ["note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.rpc("finish_onboarding", { p_case_id: caseId, p_complete: complete, p_note: parsed.data.note });
  if (error) return { error: friendlyDbError(error) };
  await notices.onboardingFinished(caseId, complete);
  refresh(caseId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The new hire
// ---------------------------------------------------------------------------

export async function respondToOffer(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const parsed = respondSchema.safeParse(formObject(formData, ["decision", "note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const result = await storeEmployeeFile(formData, employee.id);
  if ("fieldErrors" in result) return { fieldErrors: result.fieldErrors };
  if ("error" in result) return { error: result.error };
  if (!result.stored) return { fieldErrors: { file: "Upload your signed letter" } };

  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_to_offer", {
    p_case_id: caseId,
    p_accept: parsed.data.decision === "accept",
    p_note: parsed.data.note,
    p_file_name: result.stored.file_name,
    p_storage_path: result.stored.storage_path,
    p_mime_type: result.stored.mime_type,
    p_size_bytes: result.stored.size_bytes,
  });
  if (error) return { error: friendlyDbError(error) };
  await notices.offerAnswered(caseId, parsed.data.decision === "accept");
  refresh(caseId);
  return { ok: true };
}

export async function addOnboardingDocument(caseId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const parsed = onboardingDocumentSchema.safeParse(formObject(formData, ["document", "other_name"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const result = await storeEmployeeFile(formData, employee.id);
  if ("fieldErrors" in result) return { fieldErrors: result.fieldErrors };
  if ("error" in result) return { error: result.error };
  if (!result.stored) return { fieldErrors: { file: "Choose a file to upload" } };
  const type = documentTypeFor(parsed.data.label);
  if (type === "passport_photo" && !result.stored.mime_type.startsWith("image/")) {
    return { fieldErrors: { file: "Upload the photo as a JPEG or PNG" } };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("add_onboarding_document", {
    p_case_id: caseId,
    p_label: parsed.data.label,
    p_document_type: type,
    p_file_name: result.stored.file_name,
    p_storage_path: result.stored.storage_path,
    p_mime_type: result.stored.mime_type,
    p_size_bytes: result.stored.size_bytes,
  });
  if (error) return { error: friendlyDbError(error) };
  refresh(caseId);
  return { ok: true };
}
