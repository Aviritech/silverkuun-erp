"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { requireMyEmployee } from "@/modules/me/queries";

const PHOTO_TYPES = ["image/jpeg", "image/png"];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** The signed-in person adds a passport photo to their own HR record. The newest one is the one shown. */
export async function uploadMyPassport(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const file = await formFile(formData);
  if (!file) return { fieldErrors: { file: "Choose a photo" } };
  if (!PHOTO_TYPES.includes(file.type)) return { fieldErrors: { file: "Upload the photo as a JPEG or PNG" } };
  if (file.size > MAX_PHOTO_BYTES) return { fieldErrors: { file: "Photos can be at most 5 MB" } };

  const supabase = await createClient();
  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100);
  const storagePath = `${employee.id}/${randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from("hr-documents").upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };
  const { error } = await supabase.from("employee_documents").insert({
    employee_id: employee.id,
    document_type: "passport_photo",
    file_name: file.name.slice(0, 200),
    storage_path: storagePath,
    mime_type: file.type,
    size_bytes: file.size,
  });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/me");
  revalidatePath(`/hr/employees/${employee.id}`);
  return { ok: true };
}

/** The signed-in person saves the signature they drew or typed. */
export async function saveMySignature(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { employee } = await requireMyEmployee();
  const image = String(formData.get("signature") ?? "");
  const method = String(formData.get("method") ?? "");
  if (!image.startsWith("data:image/png;base64,")) return { fieldErrors: { signature: "Draw or type your signature first" } };
  if (image.length > 300_000) return { fieldErrors: { signature: "That signature is too large; clear it and sign again" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_my_signature", { p_image: image, p_method: method === "typed" ? "typed" : "drawn" });
  if (error) return { error: friendlyDbError(error) };
  revalidatePath("/me");
  revalidatePath(`/hr/employees/${employee.id}`);
  return { ok: true };
}
