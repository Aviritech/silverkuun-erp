import Link from "next/link";
import { Badge, ButtonLink, Card, EmptyState, Input, PageHeader, Select } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { uploadLibraryDocument } from "@/modules/documents/actions";
import { UploadDocumentForm } from "@/modules/documents/components";
import {
  audienceLabel,
  DOCUMENT_CATEGORIES,
  DOCUMENT_SOURCES,
  fileKind,
  formatSize,
  isDocumentSource,
  prettyTypeName,
  type DocumentSource,
} from "@/modules/documents/constants";
import { audienceChoices, SEARCH_PAGE_SIZE, searchDocuments, workBranches, type DocumentHit } from "@/modules/documents/queries";

const SOURCE_TONES: Record<DocumentSource, "gray" | "amber" | "blue" | "green" | "red"> = {
  library: "amber",
  member: "blue",
  loan: "green",
  employee: "gray",
  payment: "red",
};

/** Shows the matched words the database marked with << >> in bold, without rendering any HTML from the file. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(<<[^>]*>>)/g);
  return (
    <p className="mt-1 text-xs leading-relaxed text-zinc-600">
      …
      {parts.map((part, i) =>
        part.startsWith("<<") && part.endsWith(">>") ? (
          <mark key={i} className="rounded bg-brand-200 px-0.5 font-medium text-ink">
            {part.slice(2, -2)}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
      …
    </p>
  );
}

function typeLabel(hit: DocumentHit): string {
  if (hit.source === "library") return DOCUMENT_CATEGORIES[hit.document_type as keyof typeof DOCUMENT_CATEGORIES] ?? hit.title;
  return hit.title;
}

function Result({ hit }: { hit: DocumentHit }) {
  const source = DOCUMENT_SOURCES[hit.source];
  const recordHref = source.recordPath && hit.record_id ? `${source.recordPath}${hit.record_id}` : null;
  const title = hit.source === "library" ? hit.title : `${prettyTypeName(hit.title)}${hit.record_label ? ` · ${hit.record_label}` : ""}`;
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          {hit.source === "library" ? (
            <Link href={`/documents/${hit.id}`} className="font-medium text-ink underline-offset-4 hover:underline">
              {title}
            </Link>
          ) : (
            <span className="font-medium text-ink">{title}</span>
          )}
          <Badge tone={SOURCE_TONES[hit.source]}>{source.label}</Badge>
          {hit.archived_at && <Badge tone="red">Archived</Badge>}
        </p>
        <p className="mt-0.5 text-xs text-zinc-500">
          {hit.source === "library" ? `${typeLabel(hit)} · ` : ""}
          {hit.file_name} · {fileKind(hit.mime_type)}, {formatSize(hit.size_bytes)}
          {hit.branch_name && ` · ${hit.branch_name}`}
          {" · "}
          {formatDate(hit.uploaded_at)}
          {hit.uploaded_by_name && ` by ${hit.uploaded_by_name}`}
          {hit.source === "library" && ` · ${audienceLabel(hit.audience, hit.required_permission, hit.branch_name)}`}
        </p>
        {hit.snippet && <Snippet text={hit.snippet} />}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <a
          href={`/documents/file/${hit.source}/${hit.id}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-ink shadow-sm hover:border-ink"
        >
          Open
        </a>
        {recordHref && (
          <Link href={recordHref} className="rounded-lg px-3 py-1.5 text-sm text-zinc-600 underline-offset-4 hover:text-ink hover:underline">
            Go to {hit.source === "payment" ? "payment" : hit.source}
          </Link>
        )}
      </div>
    </li>
  );
}

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; source?: string; archived?: string; page?: string }>;
}) {
  const staff = await getCurrentStaff();
  const params = await searchParams;
  const q = params.q?.slice(0, 200) ?? "";
  const source = isDocumentSource(params.source) ? params.source : null;
  const archived = params.archived === "1";
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);

  const [{ hits, total }, org] = await Promise.all([searchDocuments({ q, source, archived, page }), listOrg()]);
  const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const pageHref = (n: number) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (source) sp.set("source", source);
    if (archived) sp.set("archived", "1");
    if (n > 1) sp.set("page", String(n));
    const s = sp.toString();
    return s ? `/documents?${s}` : "/documents";
  };

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Documents"
        title="Documents"
        description="Search every document you're allowed to see: the shared library, and the files kept on members, loans, employees and payments. Results only include what your roles give you access to."
      />

      <UploadDocumentForm
        action={uploadLibraryDocument}
        audiences={audienceChoices(staff)}
        branches={workBranches(staff, org.branches)}
      />

      <form className="flex flex-wrap items-end gap-3" role="search">
        <div className="min-w-56 flex-[2]">
          <Input name="q" defaultValue={q} placeholder="Search titles, names, numbers, tags or words inside files" aria-label="Search" />
        </div>
        <div className="min-w-44 flex-1">
          <Select name="source" defaultValue={source ?? ""} aria-label="Where">
            <option value="">All documents</option>
            {(Object.keys(DOCUMENT_SOURCES) as DocumentSource[]).map((s) => (
              <option key={s} value={s}>
                {DOCUMENT_SOURCES[s].label}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex items-center gap-2 py-2 text-sm text-zinc-700">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived} className="accent-ink" />
          Include archived
        </label>
        <button type="submit" className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-800">
          Search
        </button>
      </form>

      <Card title={q ? `${total} result${total === 1 ? "" : "s"} for “${q}”` : `Latest documents (${total})`}>
        {hits.length === 0 ? (
          <EmptyState>
            {q ? "Nothing you can see matches. Try fewer or shorter words." : "There are no documents you can see yet."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {hits.map((hit) => (
              <Result key={`${hit.source}:${hit.id}`} hit={hit} />
            ))}
          </ul>
        )}
        {pages > 1 && (
          <div className="mt-4 flex items-center justify-between text-sm">
            {page > 1 ? <ButtonLink variant="secondary" href={pageHref(page - 1)}>Previous</ButtonLink> : <span />}
            <span className="text-zinc-500">
              Page {page} of {pages}
            </span>
            {page < pages ? <ButtonLink variant="secondary" href={pageHref(page + 1)}>Next</ButtonLink> : <span />}
          </div>
        )}
      </Card>
    </div>
  );
}
