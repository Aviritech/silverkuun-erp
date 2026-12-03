import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { createCase } from "@/modules/hr/disciplinary/actions";
import { NewCaseForm } from "@/modules/hr/disciplinary/components";
import { CASE_STATUSES, formatHearing } from "@/modules/hr/disciplinary/constants";
import { linkableQueries, listCases } from "@/modules/hr/disciplinary/queries";
import { hrModule } from "@/modules/hr/module";
import { currentEmployeeOptions } from "@/modules/hr/staff-queries/queries";
import { getMyEmployee } from "@/modules/me/queries";

export default async function DisciplinaryPage() {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read")) notFound();
  const canCreate = staff.permissions.has("hr.manage");
  const [cases, { branches }, me] = await Promise.all([listCases(), listOrg(), getMyEmployee()]);
  const branchById = new Map(branches.map((b) => [b.id, b]));

  let employees: { id: string; label: string }[] = [];
  let people: { id: string; label: string }[] = [];
  let queries: { id: string; employee_id: string; label: string }[] = [];
  if (canCreate) {
    const [options, linkable] = await Promise.all([currentEmployeeOptions(), linkableQueries()]);
    people = options;
    employees = options.filter((p) => {
      const b = branchById.get(p.branch_id);
      return p.id !== me?.id && !!b && staff.permissions.hasForBranch("hr.manage", b);
    });
    queries = linkable.map((q) => ({ id: q.id, employee_id: q.employee_id, label: `${q.subject} (${formatDate(q.issued_at)})` }));
  }

  const open = cases.filter((c) => c.status !== "concluded");
  const concluded = cases.filter((c) => c.status === "concluded");

  const table = (rows: typeof cases) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-zinc-200 text-zinc-500">
          <tr>
            <th className="py-2 pr-4 font-medium">Employee</th>
            <th className="py-2 pr-4 font-medium">Case</th>
            <th className="py-2 pr-4 font-medium">Hearing</th>
            <th className="py-2 pr-4 font-medium">Outcome</th>
            <th className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const s = CASE_STATUSES[c.status];
            const e = c.employees;
            return (
              <tr key={c.id} className="border-b border-zinc-100 align-top last:border-0 hover:bg-zinc-50">
                <td className="py-2 pr-4">
                  <Link href={`/hr/disciplinary/${c.id}`} className="font-medium hover:underline">
                    {e ? `${e.first_name} ${e.last_name}` : "Employee"}
                  </Link>
                  {e && (
                    <div className="text-xs text-zinc-500">
                      {e.employee_no}, {branchById.get(e.branch_id)?.name}
                    </div>
                  )}
                </td>
                <td className="py-2 pr-4">{c.title}</td>
                <td className="py-2 pr-4">
                  {formatHearing(c.hearing_at)}
                  {c.venue && <div className="text-xs text-zinc-500">{c.venue}</div>}
                </td>
                <td className="py-2 pr-4">{c.outcome ?? "—"}</td>
                <td className="py-2">
                  <Badge tone={s.tone}>{s.label}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Disciplinary hearings"
        description="Cases, their hearings and committees. Everyone invited answers from My HR; the Head of HR concludes each case."
      />
      {canCreate && <NewCaseForm action={createCase} employees={employees} people={people} queries={queries} />}
      <Card title="Open cases">{open.length === 0 ? <EmptyState>No open cases.</EmptyState> : table(open)}</Card>
      <Card title="Concluded">{concluded.length === 0 ? <EmptyState>No concluded cases yet.</EmptyState> : table(concluded)}</Card>
    </div>
  );
}
