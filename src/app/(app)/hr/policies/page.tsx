import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { hrModule } from "@/modules/hr/module";
import { createPolicy } from "@/modules/hr/policies/actions";
import { NewPolicyForm } from "@/modules/hr/policies/components";
import { acknowledgementCounts, listPolicies, type AcknowledgementCount, type Policy } from "@/modules/hr/policies/queries";

function PolicyTable({ policies, counts }: { policies: Policy[]; counts: Map<string, AcknowledgementCount> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-zinc-200 text-zinc-500">
          <tr>
            <th className="py-2 pr-4 font-medium">Policy</th>
            <th className="py-2 pr-4 font-medium">Version</th>
            <th className="py-2 pr-4 font-medium">Last changed</th>
            <th className="py-2 font-medium">Acknowledged</th>
          </tr>
        </thead>
        <tbody>
          {policies.map((p) => {
            const c = counts.get(p.id);
            return (
              <tr key={p.id} className="border-b border-zinc-100 align-top last:border-0 hover:bg-zinc-50">
                <td className="py-2 pr-4">
                  <Link href={`/hr/policies/${p.id}`} className="font-medium hover:underline">
                    {p.title}
                  </Link>
                  {p.file_name && <div className="text-xs text-zinc-500">{p.file_name}</div>}
                </td>
                <td className="py-2 pr-4 tabular-nums">{p.version}</td>
                <td className="whitespace-nowrap py-2 pr-4">{formatDate(p.updated_at)}</td>
                <td className="py-2 tabular-nums">
                  {c ? (
                    <>
                      {c.acknowledged} of {c.staff_count}
                      {c.staff_count > 0 && c.acknowledged === c.staff_count && (
                        <span className="ml-2">
                          <Badge tone="green">Everyone</Badge>
                        </span>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function PoliciesPage() {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read") && !staff.permissions.has("hr.manage")) notFound();
  const [policies, counts] = await Promise.all([listPolicies(), acknowledgementCounts()]);
  const active = policies.filter((p) => p.is_active);
  const archived = policies.filter((p) => !p.is_active);

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Company policies"
        description="Policies every member of staff reads and acknowledges. Counts are of current employees in the branches you cover."
      />
      {staff.permissions.has("hr.manage") && <NewPolicyForm action={createPolicy} />}

      <Card title="Active">
        {active.length === 0 ? <EmptyState>No policies yet.</EmptyState> : <PolicyTable policies={active} counts={counts} />}
      </Card>

      {archived.length > 0 && (
        <Card title="Archived">
          <PolicyTable policies={archived} counts={counts} />
        </Card>
      )}
    </div>
  );
}
