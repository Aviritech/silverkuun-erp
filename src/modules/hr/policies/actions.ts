"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { getCurrentStaff, requireModule, requirePermission } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { hrModule } from "../module";
import { MAX_POLICY_BYTES, POLICY_BUCKET, POLICY_FILE_TYPES } from "./constants";
import { policySchema } from "./schemas";

type StoredFile = { file_name: string; storage_path: string; mime_type: string; size_bytes: number };

async function requirePolicyManager() {
  await requireModule(hrModule);
  return requirePermission("hr.manage");
}

function refresh(policyId?: string) {
  revalidatePath("/hr/policies");
  if (policyId) revalidatePath(`/hr/policies/${policyId}`);
  revalidatePath("/me/policies");
}

/** Reads the chosen document, checks it and stores it in the policies bucket. Null when no file was chosen. */
async function storePolicyFile(formData: FormData): Promise<StoredFile | null | { error: string }> {
  const file = await formFile(formData);
  if (!file) return null;
  if (!(POLICY_FILE_TYPES as readonly string[]).includes(file.type)) return { error: "Attach a PDF, Word, text or image file" };
  if (file.size > MAX_POLICY_BYTES) return { error: "Policy documents can be at most 10 MB" };

  const supabase = await createClient();
  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100) || "policy";
  const storagePath = `${randomUUID()}/${safeName}`;
  const upload = await supabase.storage.from(POLICY_BUCKET).upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };
  return { file_name: file.name.slice(0, 200), storage_path: storagePath, mime_type: file.type, size_bytes: file.size };
}

export async function createPolicy(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePolicyManager();
  const parsed = policySchema.safeParse({ title: formData.get("title") ?? "", content: formData.get("content") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const stored = await storePolicyFile(formData);
  if (stored && "error" in stored) return { fieldErrors: { file: stored.error } };
  if (!parsed.data.content && !stored) return { fieldErrors: { content: "Add the policy text or attach the policy document" } };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("policies")
    .insert({ ...parsed.data, ...(stored ?? {}) })
    .select("id")
    .single();
  if (error) return { error: friendlyDbError(error) };
  refresh();
  redirect(`/hr/policies/${data.id}`);
}

/**
 * Saves changes to a policy. `version` is the version the form was opened on, so two people editing at once don't
 * overwrite each other. Ticking "everyone must acknowledge again" moves the policy to the next version.
 */
export async function updatePolicy(policyId: string, version: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePolicyManager();
  const parsed = policySchema.safeParse({ title: formData.get("title") ?? "", content: formData.get("content") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const removeFile = formData.get("remove_file") === "on";
  const reacknowledge = formData.get("reacknowledge") === "on";

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("policies").select("storage_path").eq("id", policyId).maybeSingle();
  if (readError) return { error: friendlyDbError(readError) };
  if (!current) return { error: "Policy not found." };

  const stored = await storePolicyFile(formData);
  if (stored && "error" in stored) return { fieldErrors: { file: stored.error } };
  const keepsFile = !!current.storage_path && !removeFile;
  if (!parsed.data.content && !stored && !keepsFile) {
    return { fieldErrors: { content: "A policy needs its text or an attached document" } };
  }

  const fileChange = stored
    ? stored
    : removeFile
      ? { file_name: null, storage_path: null, mime_type: null, size_bytes: null }
      : {};
  const { data, error } = await supabase
    .from("policies")
    .update({ ...parsed.data, ...fileChange, version: reacknowledge ? version + 1 : version })
    .eq("id", policyId)
    .eq("version", version)
    .select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "Someone else changed this policy while you were editing. Reload the page and try again." };
  refresh(policyId);
  return { ok: true, message: reacknowledge ? "Saved. Everyone has to acknowledge the new version." : "Saved." };
}

export async function setPolicyActive(policyId: string, active: boolean): Promise<ActionState> {
  await requirePolicyManager();
  const supabase = await createClient();
  const { data, error } = await supabase.from("policies").update({ is_active: active }).eq("id", policyId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "Policy not found." };
  refresh(policyId);
  return { ok: true };
}

/** The signed-in employee acknowledges the current version of a policy. */
export async function acknowledgePolicy(policyId: string): Promise<ActionState> {
  await getCurrentStaff();
  const supabase = await createClient();
  const { error } = await supabase.rpc("acknowledge_policy", { p_policy_id: policyId });
  if (error) return { error: friendlyDbError(error) };
  refresh(policyId);
  return { ok: true };
}
