"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { siteOrigin } from "@/lib/site";
import type { ActionState } from "@/lib/action-state";
import { getCurrentStaff } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors, marketerReviewSchema, returnSchema } from "@/modules/administration/schemas";
import { formFile } from "@/lib/uploads/server";
import { PROOF_FILE_TYPES, PROOF_MAX_BYTES } from "./proof-constants";
import { fixLinkSchema, linkSchema, paymentProofSchema } from "./schemas";
import { hashSignupToken, newSignupToken } from "./tokens";

/** Where the app is served: the configured site address, or the address this request came in on. */

/** Any staff member creates a one-time sign-up link. The link is shown once; only its hash is kept. */
export async function createSignupLink(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = linkSchema.safeParse({
    branch_id: formData.get("branch_id") ?? "",
    client_name: formData.get("client_name") ?? "",
    days: formData.get("days") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const token = newSignupToken();
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_member_signup_link", {
    p_token_hash: hashSignupToken(token),
    p_branch_id: parsed.data.branch_id,
    p_client_name: parsed.data.client_name,
    p_days: parsed.data.days,
  });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath("/clients/links");
  return { ok: true, secret: `${await siteOrigin()}/join/${token}` };
}

export async function revokeSignupLink(linkId: string): Promise<ActionState> {
  await getCurrentStaff();
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_member_signup_link", { p_id: linkId });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/clients/links");
  return { ok: true };
}

/**
 * A client's own sign-up came back: the staff member who brought them in, or the branch's officer, sends the client a
 * one-time link to their form, with their answers and the reason. Shown once; only its hash is kept.
 */
export async function createFixLink(memberId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = fixLinkSchema.safeParse({ days: formData.get("days") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const token = newSignupToken();
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_member_fix_link", {
    p_token_hash: hashSignupToken(token),
    p_member_id: memberId,
    p_days: parsed.data.days,
  });
  if (error) return { error: friendlyDbError(error) };

  revalidatePath(`/clients/${memberId}`);
  revalidatePath(`/administration/members/${memberId}`);
  return { ok: true, secret: `${await siteOrigin()}/join/fix/${token}` };
}

/** Switches off a fix link that was sent to the wrong person or is no longer needed. */
export async function revokeFixLink(linkId: string, memberId: string): Promise<ActionState> {
  await getCurrentStaff();
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_member_fix_link", { p_id: linkId });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath(`/clients/${memberId}`);
  revalidatePath(`/administration/members/${memberId}`);
  return { ok: true };
}

/** The staff member who brought the client in confirms them; the file goes to the Operations Officer. */
export async function confirmClient(memberId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = marketerReviewSchema.safeParse({ note: formData.get("note") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("marketer_review_member", { p_member_id: memberId, p_note: parsed.data.note });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/clients", "layout");
  return { ok: true };
}

/** Not their client, or details wrong: back to the officer with the reason. */
export async function returnClient(memberId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("return_member", { p_member_id: memberId, p_reason: parsed.data.reason });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/clients", "layout");
  return { ok: true };
}

/**
 * A staff member sends Accounts proof of a payment one of their clients made. The file goes to
 * <client's branch>/<sender>/..., then the database checks the client is theirs and records the proof.
 */
export async function sendPaymentProof(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await getCurrentStaff();
  const parsed = paymentProofSchema.safeParse({
    member_id: formData.get("member_id") ?? "",
    amount: formData.get("amount") ?? "",
    paid_on: formData.get("paid_on") ?? "",
    payment_method: formData.get("payment_method") ?? "",
    reference: formData.get("reference") ?? "",
    inflow_type: formData.get("inflow_type") ?? "",
    member_plan_id: formData.get("member_plan_id") ?? "",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const file = await formFile(formData);
  if (!file) return { fieldErrors: { file: "Attach the proof of payment" } };
  if (!(PROOF_FILE_TYPES as readonly string[]).includes(file.type)) return { fieldErrors: { file: "Upload a PDF, JPEG or PNG" } };
  if (file.size > PROOF_MAX_BYTES) return { fieldErrors: { file: "Files can be at most 10 MB" } };

  const supabase = await createClient();
  // Members the person brought in (or, for Operations, their branch's members) are readable to them, so this stops
  // anyone else's client early. The database checks who may send it.
  const { data: member } = await supabase.from("members").select("id, branch_id").eq("id", parsed.data.member_id).maybeSingle();
  if (!member) return { fieldErrors: { member_id: "Choose one of your clients" } };

  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100);
  const storagePath = `${member.branch_id}/${staff.id}/${randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from("client-payment-proofs").upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };

  const v = parsed.data;
  const { error } = await supabase.rpc("submit_client_payment_proof", {
    p_member_id: v.member_id,
    p_amount: v.amount,
    p_paid_on: v.paid_on,
    p_payment_method: v.payment_method,
    p_reference: v.reference,
    p_inflow_type: v.inflow_type,
    p_member_plan_id: v.member_plan_id,
    p_note: v.note,
    p_file_name: file.name.slice(0, 200),
    p_storage_path: storagePath,
    p_mime_type: file.type,
    p_size_bytes: file.size,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/clients", "layout");
  revalidatePath(`/administration/members/${v.member_id}`);
  revalidatePath("/accounts/client-proofs");
  return { ok: true, message: "Sent to the Receipts Confirmation Accountant. You'll see here when it's confirmed." };
}

export async function withdrawPaymentProof(id: string): Promise<ActionState> {
  await getCurrentStaff();
  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_client_payment_proof", { p_id: id });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/clients", "layout");
  revalidatePath("/accounts/client-proofs");
  return { ok: true };
}
