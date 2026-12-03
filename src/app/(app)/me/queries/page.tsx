import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { respondToQuery } from "@/modules/hr/staff-queries/actions";
import { RespondForm } from "@/modules/hr/staff-queries/components";
import { QUERY_STATUSES, monthLabel } from "@/modules/hr/staff-queries/constants";
import { listMyStaffQueries, signedHrFileUrls, type MyStaffQuery } from "@/modules/hr/staff-queries/queries";
import { requireMyEmployee } from "@/modules/me/queries";

function FileLink({ path, name, urls }: { path: string | null; name: string | null; urls: Map<string, string> }) {
  if (!path) return null;
  const url = urls.get(path);
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
      {name ?? "Download"}
    </a>
  ) : (
    <span>{name}</span>
  );
}

function QueryItem({ q, urls, canRespond }: { q: MyStaffQuery; urls: Map<string, string>; canRespond: boolean }) {
  const s = QUERY_STATUSES[q.status];
  const open = q.status === "issued" || q.status === "responded";
  return (
    <li className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{q.subject}</span>
        <Badge tone={s.tone}>{s.label}</Badge>
        {q.relation === "supervisor" && (
          <span className="text-xs text-zinc-500">
            To {q.employee_name} ({q.employee_no})
          </span>
        )}
      </div>
      <p className="text-xs text-zinc-500">
        {q.query_type_name} · issued {formatDate(q.issued_at)}
        {q.response_due_on && open && ` · respond by ${formatDate(q.response_due_on)}`}
        {q.deduction_amount && ` · deduction ${formatMoney(q.deduction_amount)} from the ${monthLabel(q.deduction_month)} pay`}
      </p>
      {q.details && <p className="whitespace-pre-line text-zinc-700">{q.details}</p>}
      {q.letter_path && (
        <p>
          Query letter: <FileLink path={q.letter_path} name={q.letter_name} urls={urls} />
        </p>
      )}
      {q.responded_at && (
        <div className="rounded-lg bg-zinc-50 p-3">
          <p className="text-xs text-zinc-500">
            {q.relation === "self" ? "Your response" : "Response"}, {formatDateTime(q.responded_at)}
          </p>
          {q.response_text && <p className="mt-1 whitespace-pre-line">{q.response_text}</p>}
          {q.response_path && (
            <p className="mt-1">
              <FileLink path={q.response_path} name={q.response_name} urls={urls} />
            </p>
          )}
        </div>
      )}
      {q.status === "closed" && (
        <div className="rounded-lg bg-emerald-50 p-3">
          <p className="text-xs text-emerald-800">Outcome, {formatDate(q.closed_at)}</p>
          <p className="mt-1 whitespace-pre-line">{q.outcome}</p>
        </div>
      )}
      {canRespond && open && <RespondForm action={respondToQuery.bind(null, q.id)} existing={q.response_text} />}
    </li>
  );
}

export default async function MyQueriesPage() {
  await requireMyEmployee();
  const queries = await listMyStaffQueries();
  const mine = queries.filter((q) => q.relation === "self");
  const following = queries.filter((q) => q.relation === "supervisor");
  // Files sit in the queried employee's folder, which only they (and HR) can open.
  const urls = await signedHrFileUrls(mine.flatMap((q) => [q.letter_path, q.response_path]));

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="My queries" description="Queries HR has issued to you, and the ones you follow as a supervisor." />

      <Card title="Issued to me">
        {mine.length === 0 ? (
          <EmptyState>You have no queries.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {mine.map((q) => (
              <QueryItem key={q.id} q={q} urls={urls} canRespond />
            ))}
          </ul>
        )}
      </Card>

      {following.length > 0 && (
        <Card title="Queries I follow as a supervisor">
          <ul className="divide-y divide-zinc-100">
            {following.map((q) => (
              <QueryItem key={q.id} q={q} urls={urls} canRespond={false} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
