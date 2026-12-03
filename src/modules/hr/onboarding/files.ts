import "server-only";
import { randomUUID } from "node:crypto";
import { friendlyDbError } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from "../constants";

export type StoredFile = { file_name: string; storage_path: string; mime_type: string; size_bytes: number };

/**
 * Puts the file the form sent under `key` into the employee's folder of the hr-documents bucket, as the signed-in
 * user (so the storage policies decide: HR for their branches, and each employee for their own folder only).
 * Returns null when no file was chosen. The database function that files it checks the folder again.
 */
export async function storeEmployeeFile(
  formData: FormData,
  employeeId: string,
  key = "file",
): Promise<{ stored: StoredFile | null } | { fieldErrors: Record<string, string> } | { error: string }> {
  const file = await formFile(formData, key);
  if (!(file instanceof File) || file.size === 0) return { stored: null };
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(file.type)) return { fieldErrors: { [key]: "Upload a PDF, JPEG or PNG" } };
  if (file.size > MAX_UPLOAD_BYTES) return { fieldErrors: { [key]: "Files can be at most 10 MB" } };

  const supabase = await createClient();
  const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100);
  const storagePath = `${employeeId}/${randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from("hr-documents").upload(storagePath, file, { contentType: file.type, upsert: false });
  if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };
  return { stored: { file_name: file.name.slice(0, 200), storage_path: storagePath, mime_type: file.type, size_bytes: file.size } };
}

/** Short-lived download links for files in the hr-documents bucket the signed-in user may read. */
export async function signedUrls(paths: string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map();
  const supabase = await createClient();
  const { data } = await supabase.storage.from("hr-documents").createSignedUrls(paths, 300);
  const urls = new Map<string, string>();
  for (const s of data ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  return urls;
}
