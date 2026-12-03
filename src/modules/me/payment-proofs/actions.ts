"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { getCurrentStaff } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { notify, notifyLater } from "@/lib/mail/notify";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { MAX_PROOF_BYTES, PROOF_BUCKET, PROOF_FILE_TYPES, type Officer } from "./constants";
import { answerSchema, proofSchema } from "./schemas";

function formObject(formData: FormData, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, (formData.get(k) as string | null) ?? ""]));
}

/** Active staff in a department (not the caller), for choosing who to send a proof to. */
export async function loadPaymentOfficers(departmentCode: string): Promise<Officer[]> {
  await getCurrentStaff();
  if (!departmentCode) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("payment_officers", { p_department_code: departmentCode });
  if (error) return [];
  return (data ?? []) as Officer[];
}

export async function sendPaymentProof(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await getCurrentStaff();
  const parsed = proofSchema.safeParse(
    formObject(formData, ["department_code", "officer_id", "amount", "payment_date", "reference", "description"]),
  );
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.payment_date && parsed.data.payment_date > new Date().toISOString().slice(0, 10)) {
    return { fieldErrors: { payment_date: "The payment date can't be in the future" } };
  }

  const file = await formFile(formData);
  if (!file) return { fieldErrors: { file: "Attach the payment receipt or proof of payment" } };
  if (!(PROOF_FILE_TYPES as readonly string[]).includes(file.type)) return { fieldErrors: { file: "Upload a PDF, JPEG or PNG" } };
  if (file.size > MAX_PROOF_BYTES) return { fieldErrors: { file: "Files can be at most 10 MB" } };

  const supabase = await createClient();
  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100) || "receipt";
  const storagePath = `${staff.id}/${randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from(PROOF_BUCKET).upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };

  const { error } = await supabase.from("payment_proofs").insert({
    ...parsed.data,
    file_name: file.name.slice(0, 200),
    storage_path: storagePath,
    mime_type: file.type,
    size_bytes: file.size,
  });
  if (error) return { error: friendlyDbError(error) };
  await notify(
    { staffIds: [parsed.data.officer_id] },
    {
      subject: `${staff.fullName} has sent you a proof of payment`,
      lines: [`${staff.fullName} has sent you a proof of payment to confirm.`],
      link: { path: "/me/payments", label: "Open payment proofs" },
    },
  );
  revalidatePath("/me/payments");
  return { ok: true };
}

/** The officer confirms receipt (final), or keeps the proof pending with a note for the sender. */
export async function answerPaymentProof(proofId: string, confirm: boolean, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = answerSchema.safeParse(formObject(formData, ["note"]));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  if (!confirm && !parsed.data.note) return { fieldErrors: { note: "Write a note for the sender" } };

  const supabase = await createClient();
  const { error } = await supabase.rpc("answer_payment_proof", { p_proof_id: proofId, p_confirm: confirm, p_note: parsed.data.note });
  if (error) return { error: friendlyDbError(error) };
  await notifyLater(async (db) => {
    const { data } = await db.from("payment_proofs").select("sender_id").eq("id", proofId).maybeSingle();
    if (!data) return [];
    return [
      {
        to: { staffIds: [data.sender_id as string] },
        notice: confirm
          ? { subject: "Your payment has been confirmed", lines: ["A proof of payment you sent has been confirmed."], link: { path: "/me/payments", label: "Open payment proofs" } }
          : { subject: "A note on your proof of payment", lines: ["The officer has left a note on a proof of payment you sent."], link: { path: "/me/payments", label: "Open payment proofs" } },
      },
    ];
  });
  revalidatePath("/me/payments");
  return { ok: true };
}
