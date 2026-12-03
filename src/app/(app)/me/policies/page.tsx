import { ActionButton } from "@/components/action-button";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { formatDate, formatDateTime } from "@/lib/format";
import { acknowledgePolicy } from "@/modules/hr/policies/actions";
import { listPolicies, myAcknowledgedVersions, policyFileUrls } from "@/modules/hr/policies/queries";
import { getMyEmployee } from "@/modules/me/queries";

export default async function MyPoliciesPage() {
  await getCurrentStaff();
  const employee = await getMyEmployee();
  const policies = (await listPolicies()).filter((p) => p.is_active);
  const [acked, urls] = await Promise.all([
    employee ? myAcknowledgedVersions(employee.id) : Promise.resolve(new Map<string, { version: number; at: string }>()),
    policyFileUrls(policies),
  ]);
  const isDone = (id: string, version: number) => (acked.get(id)?.version ?? 0) >= version;
  // Unacknowledged first, then by title.
  const sorted = [...policies].sort((a, b) => Number(isDone(a.id, a.version)) - Number(isDone(b.id, b.version)) || a.title.localeCompare(b.title));
  const outstanding = employee ? policies.filter((p) => !isDone(p.id, p.version)).length : 0;

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Company policies"
        description={
          employee
            ? outstanding > 0
              ? `Read each policy and acknowledge it. ${outstanding} still need${outstanding === 1 ? "s" : ""} your acknowledgement.`
              : "You have acknowledged every policy."
            : "The organisation's policies. Your login isn't linked to an employee record, so you can read them but not acknowledge them."
        }
      />

      <Card>
        {sorted.length === 0 ? (
          <EmptyState>There are no policies yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {sorted.map((p) => {
              const mine = acked.get(p.id);
              const done = isDone(p.id, p.version);
              const url = p.storage_path ? urls.get(p.storage_path) : undefined;
              return (
                <li key={p.id} className="space-y-2 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{p.title}</span>
                        {employee &&
                          (done ? (
                            <Badge tone="green">Acknowledged</Badge>
                          ) : mine ? (
                            <Badge tone="amber">Updated: acknowledge again</Badge>
                          ) : (
                            <Badge tone="amber">To acknowledge</Badge>
                          ))}
                      </p>
                      <p className="text-xs text-zinc-500">
                        Version {p.version} · updated {formatDate(p.updated_at)}
                        {done && mine && ` · you acknowledged it ${formatDateTime(mine.at)}`}
                      </p>
                    </div>
                    {employee && !done && (
                      <ActionButton
                        action={acknowledgePolicy.bind(null, p.id)}
                        label="Acknowledge"
                        pendingLabel="Saving…"
                        confirm={`I confirm I have read and understood "${p.title}".`}
                      />
                    )}
                  </div>
                  {p.content && (
                    <details className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2" open={!done}>
                      <summary className="cursor-pointer text-zinc-700">Read the policy</summary>
                      <div className="mt-2 whitespace-pre-wrap text-zinc-800">{p.content}</div>
                    </details>
                  )}
                  {p.file_name && (
                    <p>
                      {url ? (
                        <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                          Download {p.file_name}
                        </a>
                      ) : (
                        p.file_name
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
