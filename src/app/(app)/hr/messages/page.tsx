import Link from "next/link";
import { Badge, EmptyState, PageHeader, Select } from "@/components/ui";
import { requireModule, requirePermission } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_CATEGORIES, MESSAGE_STATUSES, type MessageCategory, type MessageStatus } from "@/modules/hr/anonymous-messages/constants";
import { hrModule } from "@/modules/hr/module";

const FILTERS: Record<string, { label: string; statuses: MessageStatus[] }> = {
  open: { label: "Open", statuses: ["new", "in_review"] },
  new: { label: "New", statuses: ["new"] },
  in_review: { label: "In review", statuses: ["in_review"] },
  resolved: { label: "Resolved", statuses: ["resolved"] },
  all: { label: "All", statuses: ["new", "in_review", "resolved"] },
};

type Row = {
  id: string;
  reference: string;
  category: MessageCategory;
  subject: string;
  status: MessageStatus;
  received_on: string;
  anonymous_message_replies: { from_sender: boolean; seq: number }[];
};

export default async function AnonymousMessagesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireModule(hrModule);
  await requirePermission("hr.messages");
  const { status = "open" } = await searchParams;
  const filter = FILTERS[status] ?? FILTERS.open;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("anonymous_messages")
    .select("id, reference, category, subject, status, received_on, anonymous_message_replies(from_sender, seq)")
    .in("status", filter.statuses)
    .order("received_on", { ascending: false })
    .order("reference")
    .limit(500);
  if (error) throw dbFailure(error);
  const rows = (data as Row[]).map((m) => {
    const last = [...m.anonymous_message_replies].sort((a, b) => b.seq - a.seq)[0];
    // Waiting for HR: nothing answered yet, or the sender wrote last.
    return { ...m, waiting: m.status !== "resolved" ? !last || last.from_sender : !!last?.from_sender };
  });

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Anonymous messages"
        description="Suggestions, complaints and concerns sent to HR without a name. Nothing shows who sent them; reply here and the sender reads it with their reference and code."
      />
      <form className="mb-4 flex flex-wrap gap-3">
        <div className="w-48">
          <Select name="status" defaultValue={status in FILTERS ? status : "open"} aria-label="Status">
            {Object.entries(FILTERS).map(([value, f]) => (
              <option key={value} value={value}>
                {f.label}
              </option>
            ))}
          </Select>
        </div>
        <button type="submit" className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm">
          Filter
        </button>
      </form>
      <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
        {rows.length === 0 ? (
          <EmptyState>No messages match.</EmptyState>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Reference</th>
                <th className="px-4 py-2 font-medium">Received</th>
                <th className="px-4 py-2 font-medium">Category</th>
                <th className="px-4 py-2 font-medium">Subject</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50">
                  <td className="px-4 py-2">
                    <Link href={`/hr/messages/${m.id}`} className="font-mono text-xs font-medium hover:underline">
                      {m.reference}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2">{formatDate(m.received_on)}</td>
                  <td className="px-4 py-2">{MESSAGE_CATEGORIES[m.category]}</td>
                  <td className="px-4 py-2">
                    <Link href={`/hr/messages/${m.id}`} className="hover:underline">
                      {m.subject}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={MESSAGE_STATUSES[m.status].tone}>{MESSAGE_STATUSES[m.status].label}</Badge>
                      {m.waiting && m.anonymous_message_replies.length > 0 && <Badge tone="amber">Sender replied</Badge>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
