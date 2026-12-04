import "server-only";
import type { CurrentStaff } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { DEPARTMENT_AUDIENCES, DOCUMENT_SOURCES, type DocumentSource } from "./constants";

export type DocumentHit = {
  source: DocumentSource;
  id: string;
  title: string;
  document_type: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  branch_id: string | null;
  branch_name: string | null;
  record_id: string | null;
  record_label: string | null;
  uploaded_by: string;
  uploaded_by_name: string | null;
  uploaded_at: string;
  archived_at: string | null;
  audience: string | null;
  required_permission: string | null;
  rank: number;
  snippet: string | null;
  total_count: number;
};

export const SEARCH_PAGE_SIZE = 25;

/** Every document the signed-in staff member may see that matches, best first. The database decides what's visible. */
export async function searchDocuments(params: {
  q?: string;
  source?: DocumentSource | null;
  archived?: boolean;
  page?: number;
}): Promise<{ hits: DocumentHit[]; total: number }> {
  const supabase = await createClient();
  const page = Math.max(1, params.page ?? 1);
  const { data, error } = await supabase.rpc("search_documents", {
    p_query: params.q?.trim() || null,
    p_source: params.source ?? null,
    p_include_archived: params.archived ?? false,
    p_limit: SEARCH_PAGE_SIZE,
    p_offset: (page - 1) * SEARCH_PAGE_SIZE,
  });
  if (error) throw dbFailure(error);
  const hits = (data ?? []) as DocumentHit[];
  return { hits, total: hits.length ? Number(hits[0].total_count) : 0 };
}

export type LibraryDocument = {
  id: string;
  title: string;
  description: string | null;
  tags: string[];
  category: string;
  department_code: string | null;
  branch_id: string | null;
  audience: "private" | "everyone" | "permission";
  required_permission: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string;
  uploaded_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
  has_text: boolean;
};

export async function getLibraryDocument(id: string): Promise<LibraryDocument | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .select(
      "id, title, description, tags, category, department_code, branch_id, audience, required_permission, file_name, mime_type, size_bytes, uploaded_by, uploaded_at, updated_at, archived_at, archived_by, content_text",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw dbFailure(error);
  if (!data) return null;
  const { content_text, ...doc } = data as LibraryDocument & { content_text: string | null };
  return { ...doc, has_text: !!content_text };
}

/** Names of staff members, for showing who uploaded or archived a document. */
export async function staffNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Map();
  const supabase = await createClient();
  const { data } = await supabase.rpc("staff_display_names", { p_ids: wanted });
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((r) => [r.id, r.full_name]));
}

/** A short-lived download link for a document, if the signed-in staff member may open it. */
export async function documentFileUrl(source: DocumentSource, id: string, download = false): Promise<string | null> {
  const supabase = await createClient();
  const { table, bucket } = DOCUMENT_SOURCES[source];
  const { data } = await supabase.from(table).select("storage_path, file_name").eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: signed } = await supabase.storage
    .from(bucket)
    .createSignedUrl(data.storage_path as string, 120, download ? { download: data.file_name as string } : undefined);
  return signed?.signedUrl ?? null;
}

/** The audiences this staff member may share with: themselves, everyone, or a department they belong to. */
export function audienceChoices(staff: CurrentStaff) {
  return DEPARTMENT_AUDIENCES.filter((a) => staff.permissions.has(a.permission));
}

/** Branches this staff member works at (home branch, or covered by one of their roles). */
export function workBranches<T extends { id: string; region_id: string }>(staff: CurrentStaff, branches: T[]): T[] {
  return branches.filter(
    (b) =>
      b.id === staff.homeBranchId ||
      staff.permissions.hasForBranch("module.administration", b) ||
      [...DEPARTMENT_AUDIENCES.map((a) => a.permission), "documents.manage", "documents.read_all"].some((p) =>
        staff.permissions.hasForBranch(p, b),
      ),
  );
}
