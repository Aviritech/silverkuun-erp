import { Badge } from "@/components/ui";
import { formatDate } from "@/lib/format";
import type { ChecklistItem, FiledDocument } from "./queries";

export function FileLink({ doc }: { doc: FiledDocument | undefined }) {
  if (!doc) return <span className="text-zinc-500">—</span>;
  return doc.url ? (
    <a href={doc.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
      {doc.file_name}
    </a>
  ) : (
    <span>{doc.file_name}</span>
  );
}

/** The documents HR asked for, each with the files on record for it. */
export function DocumentChecklist({ items }: { items: ChecklistItem[] }) {
  const done = items.filter((i) => i.documents.length > 0).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-600">
        {done} of {items.length} uploaded
      </p>
      <ul className="divide-y divide-zinc-100 text-sm">
        {items.map((item) => (
          <li key={item.name} className="flex flex-wrap items-start justify-between gap-3 py-2">
            <span className="font-medium">{item.name}</span>
            {item.documents.length === 0 ? (
              <Badge tone="amber">Not uploaded</Badge>
            ) : (
              <span className="flex flex-col items-end gap-1">
                {item.documents.map((d) => (
                  <span key={d.id} className="text-xs">
                    <FileLink doc={d} /> <span className="text-zinc-500">· {formatDate(d.uploaded_at)}</span>
                  </span>
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
