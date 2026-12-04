"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { getCurrentStaff } from "@/lib/auth/session";
import { friendlyDbError } from "@/lib/db-errors";
import { extractText } from "@/lib/files/extract-text";
import { createClient } from "@/lib/supabase/server";
import { formFile } from "@/lib/uploads/server";
import { fieldErrors } from "@/modules/administration/schemas";
import { DOCUMENT_CATEGORIES, libraryFileType, MAX_LIBRARY_BYTES } from "./constants";

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .transform((v) => v || null);

const detailsSchema = z
  .object({
    title: z.string().trim().min(1, "Give the document a title").max(200, "At most 200 characters"),
    description: optional(2000),
    tags: z
      .string()
      .max(800)
      .transform((v) =>
        [...new Set(v.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20),
      ),
    category: z.enum(Object.keys(DOCUMENT_CATEGORIES) as [keyof typeof DOCUMENT_CATEGORIES]),
    // "private", "everyone", or a module permission such as "module.credit".
    share_with: z.string().regex(/^(private|everyone|module\.[a-z_]+)$/, "Choose who can see it"),
    branch_id: z
      .string()
      .transform((v) => v || null)
      .pipe(z.uuid("Choose a branch").nullable()),
  })
  .transform(({ share_with, ...rest }) => ({
    ...rest,
    audience: share_with.startsWith("module.") ? ("permission" as const) : (share_with as "private" | "everyone"),
    required_permission: share_with.startsWith("module.") ? share_with : null,
    department_code: share_with.startsWith("module.") ? share_with.slice("module.".length) : null,
  }));

function formDetails(formData: FormData) {
  return detailsSchema.safeParse(
    Object.fromEntries(
      ["title", "description", "tags", "category", "share_with", "branch_id"].map((k) => [k, (formData.get(k) as string | null) ?? ""]),
    ),
  );
}

/** Uploads a file into the library: the file goes to <new document id>/<file>, then the row is saved for it. */
export async function uploadLibraryDocument(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = formDetails(formData);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const file = await formFile(formData);
  if (!file) return { fieldErrors: { file: "Choose a file to upload" } };
  const type = libraryFileType(file.name, file.type);
  if (!type) return { fieldErrors: { file: "Upload a PDF, Word, Excel, CSV, text, JPEG or PNG file" } };
  if (file.size > MAX_LIBRARY_BYTES) return { fieldErrors: { file: "Files can be at most 10 MB" } };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = randomUUID();
  const safeName = file.name.replace(/[^\w.-]+/g, "_").replace(/\.{2,}/g, ".").slice(-100) || "document";
  const storagePath = `${id}/${safeName}`;

  const supabase = await createClient();
  const upload = await supabase.storage.from("documents").upload(storagePath, bytes, { contentType: type, upsert: false });
  if (upload.error) return { error: friendlyDbError({ message: upload.error.message }) };

  const { error } = await supabase.from("documents").insert({
    id,
    ...parsed.data,
    file_name: file.name.slice(0, 200),
    storage_path: storagePath,
    mime_type: type,
    size_bytes: file.size,
    content_text: (await extractText({ type, bytes })) || null,
  });
  // The stored file stays behind if the row is refused; nobody can open it without a row.
  if (error) return { error: friendlyDbError(error) };

  revalidatePath("/documents");
  redirect(`/documents/${id}?uploaded=1`);
}

export async function updateLibraryDocument(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await getCurrentStaff();
  const parsed = formDetails(formData);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase.from("documents").update(parsed.data).eq("id", id).select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change this document." };
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  return { ok: true };
}

/** Archiving hides a document from everyone but its uploader and document managers; it can be restored. */
export async function setDocumentArchived(id: string, archived: boolean): Promise<ActionState> {
  await getCurrentStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .select("id");
  if (error) return { error: friendlyDbError(error) };
  if (!data?.length) return { error: "You can't change this document." };
  revalidatePath("/documents");
  revalidatePath(`/documents/${id}`);
  return { ok: true };
}
