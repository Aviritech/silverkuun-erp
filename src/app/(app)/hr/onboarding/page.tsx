import Link from "next/link";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { hrModule } from "@/modules/hr/module";
import { startOnboarding } from "@/modules/hr/onboarding/actions";
import { StartOnboardingForm } from "@/modules/hr/onboarding/components";
import { DEFAULT_REQUIRED_DOCUMENTS, ONBOARDING_STATUSES, OPEN_ONBOARDING } from "@/modules/hr/onboarding/constants";
import { listOnboardings, onboardingCandidates, type OnboardingRow } from "@/modules/hr/onboarding/queries";

function OnboardingTable({ rows, branchName }: { rows: OnboardingRow[]; branchName: Map<string, string> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-zinc-200 text-zinc-500">
          <tr>
            <th className="py-2 pr-4 font-medium">New hire</th>
            <th className="py-2 pr-4 font-medium">Branch</th>
            <th className="py-2 pr-4 font-medium">Starts</th>
            <th className="py-2 pr-4 font-medium">Signed in</th>
            <th className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => {
            const s = ONBOARDING_STATUSES[o.status];
            const e = o.employees;
            return (
              <tr key={o.id} className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50">
                <td className="py-2 pr-4">
                  <Link href={`/hr/onboarding/${o.id}`} className="font-medium hover:underline">
                    {e ? `${e.first_name} ${e.last_name}` : "Employee"}
                  </Link>
                  {e && <div className="text-xs text-zinc-500">{e.employee_no}</div>}
                </td>
                <td className="py-2 pr-4">{e ? branchName.get(e.branch_id) : "—"}</td>
                <td className="whitespace-nowrap py-2 pr-4">{formatDate(o.start_date)}</td>
                <td className="py-2 pr-4">{o.first_seen_at ? formatDate(o.first_seen_at) : e?.staff_id ? "Not yet" : "No login yet"}</td>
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

export default async function OnboardingPage() {
  const staff = await requireModule(hrModule);
  const canManage = staff.permissions.has("hr.manage");
  const [rows, { branches }, candidates] = await Promise.all([
    listOnboardings(),
    listOrg(),
    canManage ? onboardingCandidates() : Promise.resolve([]),
  ]);
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const people = candidates
    .filter((e) => {
      const b = branchById.get(e.branch_id);
      return !!b && staff.permissions.hasForBranch("hr.manage", b) && e.staff_id !== staff.id;
    })
    .map((e) => ({ id: e.id, label: `${e.first_name} ${e.last_name} (${e.employee_no}), ${branchName.get(e.branch_id) ?? ""}` }));

  const open = rows.filter((r) => OPEN_ONBOARDING.includes(r.status));
  const closed = rows.filter((r) => !OPEN_ONBOARDING.includes(r.status));

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Onboarding"
        description="Offer letters and joining documents for new staff. Add the employee record (on probation) and their ERP login first; they then answer the offer and upload their documents from My HR."
      />
      {canManage &&
        (people.length > 0 ? (
          <StartOnboardingForm action={startOnboarding} people={people} defaultDocuments={DEFAULT_REQUIRED_DOCUMENTS} />
        ) : (
          <p className="text-sm text-zinc-500">
            Everyone on probation in your branches already has an onboarding.{" "}
            <Link href="/hr/employees/new" className="underline underline-offset-4">
              Add an employee
            </Link>{" "}
            to start one.
          </p>
        ))}

      <Card title="In progress">
        {open.length === 0 ? <EmptyState>No onboarding is in progress.</EmptyState> : <OnboardingTable rows={open} branchName={branchName} />}
      </Card>
      <Card title="Closed">
        {closed.length === 0 ? <EmptyState>No closed onboardings yet.</EmptyState> : <OnboardingTable rows={closed} branchName={branchName} />}
      </Card>
    </div>
  );
}
