import Link from "next/link";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { hrModule } from "@/modules/hr/module";
import { OPEN_RESIGNATION, RESIGNATION_STATUSES } from "@/modules/hr/offboarding/constants";
import { listResignations, type ResignationRow } from "@/modules/hr/offboarding/queries";

function ResignationTable({ rows, branchName }: { rows: ResignationRow[]; branchName: Map<string, string> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-zinc-200 text-zinc-500">
          <tr>
            <th className="py-2 pr-4 font-medium">Employee</th>
            <th className="py-2 pr-4 font-medium">Branch</th>
            <th className="py-2 pr-4 font-medium">Submitted</th>
            <th className="py-2 pr-4 font-medium">Last working day</th>
            <th className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const s = RESIGNATION_STATUSES[r.status];
            const e = r.employees;
            return (
              <tr key={r.id} className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50">
                <td className="py-2 pr-4">
                  <Link href={`/hr/offboarding/${r.id}`} className="font-medium hover:underline">
                    {e ? `${e.first_name} ${e.last_name}` : "Employee"}
                  </Link>
                  {e && <div className="text-xs text-zinc-500">{e.employee_no}</div>}
                </td>
                <td className="py-2 pr-4">{e ? branchName.get(e.branch_id) : "—"}</td>
                <td className="whitespace-nowrap py-2 pr-4">{formatDate(r.submitted_at)}</td>
                <td className="whitespace-nowrap py-2 pr-4">
                  {r.last_working_day ? formatDate(r.last_working_day) : r.proposed_last_day ? `${formatDate(r.proposed_last_day)} (proposed)` : "—"}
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
  );
}

export default async function OffboardingPage() {
  await requireModule(hrModule);
  const [rows, { branches }] = await Promise.all([listResignations(), listOrg()]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const open = rows.filter((r) => OPEN_RESIGNATION.includes(r.status));
  const closed = rows.filter((r) => !OPEN_RESIGNATION.includes(r.status));

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Resignations"
        description="Staff resign from My HR. Arrange the exit interview, confirm the last working day, have them cleared, then close the file."
      />
      <Card title="In progress">
        {open.length === 0 ? <EmptyState>No resignations are in progress.</EmptyState> : <ResignationTable rows={open} branchName={branchName} />}
      </Card>
      <Card title="Closed and withdrawn">
        {closed.length === 0 ? <EmptyState>None yet.</EmptyState> : <ResignationTable rows={closed} branchName={branchName} />}
      </Card>
    </div>
  );
}
