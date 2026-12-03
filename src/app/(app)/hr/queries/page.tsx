import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate, formatMoney } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { getMyEmployee } from "@/modules/me/queries";
import { hrModule } from "@/modules/hr/module";
import { issueQuery } from "@/modules/hr/staff-queries/actions";
import { IssueQueryForm } from "@/modules/hr/staff-queries/components";
import { QUERY_STATUSES, monthLabel, type QueryStatus } from "@/modules/hr/staff-queries/constants";
import { currentEmployeeOptions, listQueryTypes, listStaffQueries } from "@/modules/hr/staff-queries/queries";

export default async function QueriesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read")) notFound();
  const { status = "" } = await searchParams;
  const filter = status in QUERY_STATUSES ? (status as QueryStatus) : undefined;
  const canIssue = staff.permissions.has("hr.manage");

  const [queries, { branches }, me] = await Promise.all([listStaffQueries(filter), listOrg(), getMyEmployee()]);
  const branchById = new Map(branches.map((b) => [b.id, b]));

  let people: { id: string; label: string }[] = [];
  let types: Awaited<ReturnType<typeof listQueryTypes>> = [];
  if (canIssue) {
    const [options, allTypes] = await Promise.all([currentEmployeeOptions(), listQueryTypes()]);
    people = options.filter((p) => {
      const b = branchById.get(p.branch_id);
      return p.id !== me?.id && !!b && staff.permissions.hasForBranch("hr.manage", b);
    });
    types = allTypes.filter((t) => t.is_active);
  }

  const tabs = [
    { key: "", label: "All", href: "/hr/queries" },
    ...Object.entries(QUERY_STATUSES).map(([key, s]) => ({ key, label: s.label, href: `/hr/queries?status=${key}` })),
  ];

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader title="Queries" description="Queries issued to staff, their responses and outcomes. Supervisors and the employee follow them from My HR." />
      {canIssue && <IssueQueryForm action={issueQuery} people={people} types={types} />}

      <Tabs tabs={tabs} current={filter ?? ""} />
      <Card>
        {queries.length === 0 ? (
          <EmptyState>No queries here.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Employee</th>
                  <th className="py-2 pr-4 font-medium">Query</th>
                  <th className="py-2 pr-4 font-medium">Issued</th>
                  <th className="py-2 pr-4 font-medium">Respond by</th>
                  <th className="py-2 pr-4 font-medium">Deduction</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {queries.map((q) => {
                  const s = QUERY_STATUSES[q.status];
                  const e = q.employees;
                  return (
                    <tr key={q.id} className="border-b border-zinc-100 align-top last:border-0 hover:bg-zinc-50">
                      <td className="py-2 pr-4">
                        <Link href={`/hr/queries/${q.id}`} className="font-medium hover:underline">
                          {e ? `${e.first_name} ${e.last_name}` : "Employee"}
                        </Link>
                        {e && (
                          <div className="text-xs text-zinc-500">
                            {e.employee_no}, {branchById.get(e.branch_id)?.name}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-4">
                        {q.subject}
                        {q.query_types && q.query_types.name !== q.subject && <div className="text-xs text-zinc-500">{q.query_types.name}</div>}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-4">{formatDate(q.issued_at)}</td>
                      <td className="whitespace-nowrap py-2 pr-4">{formatDate(q.response_due_on)}</td>
                      <td className="whitespace-nowrap py-2 pr-4">
                        {q.deduction_amount ? (
                          <>
                            {formatMoney(q.deduction_amount)}
                            <div className="text-xs text-zinc-500">{monthLabel(q.deduction_month)}</div>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2">
                        <Badge tone={s.tone}>{s.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
