import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/action-button";
import { Badge, Card, PageHeader } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { setDocumentArchived, updateLibraryDocument } from "@/modules/documents/actions";
import { EditDocumentForm } from "@/modules/documents/components";
import { audienceLabel, DEPARTMENT_AUDIENCES, DOCUMENT_CATEGORIES, fileKind, formatSize } from "@/modules/documents/constants";
import { audienceChoices, getLibraryDocument, staffNames, workBranches } from "@/modules/documents/queries";

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ uploaded?: string }>;
}) {
  const staff = await getCurrentStaff();
  const { id } = await params;
  const { uploaded } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const doc = await getLibraryDocument(id);
  if (!doc) notFound();

  const [org, names] = await Promise.all([listOrg(), staffNames([doc.uploaded_by, doc.archived_by])]);
  const branch = org.branches.find((b) => b.id === doc.branch_id) ?? null;
  const isUploader = doc.uploaded_by === staff.id;
  const canManage =
    isUploader ||
    (branch ? staff.permissions.hasForBranch("documents.manage", branch) : staff.permissions.has("documents.manage"));

  // A document manager may edit a document shared with a group they're not in: keep its current audience selectable.
  const audiences = audienceChoices(staff);
  if (doc.required_permission && !audiences.some((a) => a.permission === doc.required_permission)) {
    const known = DEPARTMENT_AUDIENCES.find((a) => a.permission === doc.required_permission);
    audiences.push({ permission: doc.required_permission, label: known?.label ?? doc.required_permission } as (typeof audiences)[number]);
  }
  const branches = workBranches(staff, org.branches);
  if (branch && !branches.some((b) => b.id === branch.id)) branches.push(branch);

  const rows: [string, React.ReactNode][] = [
    ["Kind of document", DOCUMENT_CATEGORIES[doc.category as keyof typeof DOCUMENT_CATEGORIES] ?? doc.category],
    ["Who can see it", audienceLabel(doc.audience, doc.required_permission, branch?.name)],
    ["File", `${doc.file_name} · ${fileKind(doc.mime_type)}, ${formatSize(doc.size_bytes)}`],
    ["Uploaded", `${formatDateTime(doc.uploaded_at)}${names.get(doc.uploaded_by) ? ` by ${names.get(doc.uploaded_by)}` : ""}`],
    [
      "Search",
      doc.has_text
        ? "Title, tags, description and the words inside the file are searchable"
        : "Title, tags and description are searchable (no text could be read from this file, e.g. a scan or photo)",
    ],
  ];
  if (doc.tags.length) rows.splice(2, 0, ["Tags", doc.tags.join(", ")]);
  if (doc.archived_at)
    rows.push(["Archived", `${formatDateTime(doc.archived_at)}${doc.archived_by && names.get(doc.archived_by) ? ` by ${names.get(doc.archived_by)}` : ""}`]);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        eyebrow={
          <Link href="/documents" className="hover:underline">
            Documents
          </Link>
        }
        title={doc.title}
        description={doc.description ?? undefined}
        actions={
          <>
            <a
              href={`/documents/file/library/${doc.id}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-ink shadow-sm hover:bg-brand-300"
            >
              Open
            </a>
            <a
              href={`/documents/file/library/${doc.id}?download=1`}
              className="inline-flex items-center rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm font-medium text-ink shadow-sm hover:border-ink"
            >
              Download
            </a>
          </>
        }
      />

      {uploaded && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Uploaded. It now shows up in searches for everyone it&apos;s shared with.
        </p>
      )}

      <Card title="Details" actions={doc.archived_at ? <Badge tone="red">Archived</Badge> : undefined}>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[12rem_1fr]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-zinc-500">{label}</dt>
              <dd className="text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {canManage && (
        <div className="flex flex-wrap items-start gap-3">
          <EditDocumentForm
            action={updateLibraryDocument.bind(null, doc.id)}
            audiences={audiences}
            branches={branches}
            defaults={{
              title: doc.title,
              description: doc.description,
              tags: doc.tags,
              category: doc.category,
              share_with: doc.audience === "permission" ? (doc.required_permission ?? undefined) : doc.audience,
              branch_id: doc.branch_id,
            }}
          />
          {doc.archived_at ? (
            <ActionButton action={setDocumentArchived.bind(null, doc.id, false)} label="Restore" variant="secondary" />
          ) : (
            <ActionButton
              action={setDocumentArchived.bind(null, doc.id, true)}
              label="Archive"
              variant="danger"
              confirm="Archive this document? It will be hidden from everyone it was shared with. You can restore it later."
            />
          )}
        </div>
      )}
    </div>
  );
}
