"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { getCurrentStaff, requirePermission } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/modules/administration/schemas";
import type { SenderThread } from "./constants";
import { accessSchema, messageSchema, replySchema, statusSchema } from "./schemas";

// ---------------------------------------------------------------------------
// The sender. Nothing here logs or stores who is asking: the database keeps messages untraceable, the reference and
// access code travel only in the request body, and visits to the page aren't logged. HR isn't emailed either, so the
// time of an email can't be matched to who was signed in.
// ---------------------------------------------------------------------------

const text = (formData: FormData, key: string) => (formData.get(key) as string | null) ?? "";

/** Sends a message. Returns the reference as `message` and the access code as `secret`, shown once. */
export async function sendAnonymousMessage(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = messageSchema.safeParse({ category: text(formData, "category"), subject: text(formData, "subject"), body: text(formData, "body") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("send_anonymous_message", { p_category: parsed.data.category, p_subject: parsed.data.subject, p_body: parsed.data.body })
    .single<{ reference: string; access_code: string }>();
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/hr/messages");
  return { ok: true, message: data.reference, secret: data.access_code };
}

export type ThreadLookup = { error?: string; fieldErrors?: Record<string, string>; thread?: SenderThread };

export async function lookUpMessage(reference: string, code: string): Promise<ThreadLookup> {
  await getCurrentStaff();
  const parsed = accessSchema.safeParse({ reference, code });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("anonymous_message_thread", { p_reference: parsed.data.reference, p_access_code: parsed.data.code })
    .maybeSingle<SenderThread>();
  if (error) return { error: friendlyDbError(error) };
  if (!data) return { error: "That reference and access code don't match a message. Check both and try again." };
  return { thread: data };
}

export async function replyAsSender(reference: string, code: string, body: string): Promise<ActionState> {
  await getCurrentStaff();
  const access = accessSchema.safeParse({ reference, code });
  if (!access.success) return { error: "That reference and access code don't match a message." };
  const reply = replySchema.safeParse({ body });
  if (!reply.success) return { fieldErrors: fieldErrors(reply.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("anonymous_message_reply", {
    p_reference: access.data.reference,
    p_access_code: access.data.code,
    p_body: reply.data.body,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/hr/messages", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// HR
// ---------------------------------------------------------------------------

function refresh(id: string): ActionState {
  revalidatePath("/hr/messages");
  revalidatePath(`/hr/messages/${id}`);
  return { ok: true };
}

export async function replyToSender(messageId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePermission("hr.messages");
  const parsed = replySchema.safeParse({ body: text(formData, "body") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("anonymous_message_replies").insert({ message_id: messageId, from_sender: false, body: parsed.data.body });
  if (error) return { error: friendlyDbError(error) };
  // Replying means HR has picked it up.
  await supabase.from("anonymous_messages").update({ status: "in_review" }).eq("id", messageId).eq("status", "new");
  return refresh(messageId);
}

export async function setMessageStatus(messageId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePermission("hr.messages");
  const parsed = statusSchema.safeParse({ status: text(formData, "status") });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase.from("anonymous_messages").update({ status: parsed.data.status }).eq("id", messageId).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "That message can't be found." };
  return { ...refresh(messageId), message: "Saved." };
}
