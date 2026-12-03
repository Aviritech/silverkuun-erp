import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { listDepartments } from "@/modules/hr/queries";
import { clearResignation } from "@/modules/hr/offboarding/actions";
import { ClearForm } from "@/modules/hr/offboarding/components";
import { RESIGNATION_STATUSES } from "@/modules/hr/offboarding/constants";
import { myClearanceCases } from "@/modules/hr/offboarding/queries";
import { requireMyEmployee } from "@/modules/me/queries";

export default async function MyClearancesPage() {
  await requireMyEmployee();
  const [cases, { branches }, departments] = await Promise.all([myClearanceCases(), listOrg(), listDepartments()]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const departmentName = new Map(departments.map((d) => [d.code, d.name]));
  const waiting = cases.filter((c) => c.status === "clearance");
  const done = cases.filter((c) => c.status !== "clearance");

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Clearances"
        description="Staff who are leaving and whom HR has asked you to clear. Check for anything outstanding (loans, advances, company property) before you clear them."
      />

      <Card title="Waiting for you">
        {waiting.length === 0 ? (
          <EmptyState>Nobody is waiting for you to clear them.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {waiting.map((c) => (
              <li key={c.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {c.employee_name} <span className="text-zinc-500">({c.employee_no})</span>
                    </p>
                    <p className="text-xs text-zinc-500">
                      {c.job_title}, {departmentName.get(c.department_code) ?? c.department_code}, {branchName.get(c.branch_id)}
                    </p>
                  </div>
                  <span className="text-zinc-600">Last working day {formatDate(c.last_working_day)}</span>
                </div>
                {c.clearance_note && <p className="rounded-lg bg-zinc-50 p-2 text-zinc-700">HR: {c.clearance_note}</p>}
                <p className="text-xs text-zinc-500">Asked {formatDateTime(c.clearance_requested_at)}</p>
                <ClearForm action={clearResignation.bind(null, c.id)} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {done.length > 0 && (
        <Card title="Cleared">
          <ul className="divide-y divide-zinc-100 text-sm">
            {done.map((c) => {
              const s = RESIGNATION_STATUSES[c.status];
              return (
                <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium">{c.employee_name}</p>
                    <p className="text-xs text-zinc-500">
                      Cleared by {c.cleared_by_name ?? "—"} on {formatDate(c.cleared_at)}
                      {c.clearance_note && ` · ${c.clearance_note}`}
                    </p>
                  </div>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
