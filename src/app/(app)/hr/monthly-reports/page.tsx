import { notFound } from "next/navigation";
import { Badge, Button, Card, EmptyState, Input, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { reviewMonthlyReport } from "@/modules/hr/monthly-reports/actions";
import { ReviewForm } from "@/modules/hr/monthly-reports/components";
import { monthLabel, monthOf } from "@/modules/hr/monthly-reports/constants";
import { listReportPeople, listReportsForMonth } from "@/modules/hr/monthly-reports/queries";
import { hrModule } from "@/modules/hr/module";
import { staffNames } from "@/modules/hr/performance/queries";
import { listDepartments } from "@/modules/hr/queries";

export default async function MonthlyReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const staff = await requireModule(hrModule);
  if (!staff.permissions.has("hr.read") && !staff.permissions.has("performance.review")) notFound();
  const canReview = staff.permissions.has("hr.manage") || staff.permissions.has("performance.review");
  const { month: requested } = await searchParams;
  const thisMonth = monthOf();
  const month = requested && /^\d{4}-\d{2}$/.test(requested) && requested <= thisMonth ? requested : thisMonth;

  const [people, reports, departments, { branches }] = await Promise.all([
    listReportPeople(),
    listReportsForMonth(month),
    listDepartments(),
    listOrg(),
  ]);
  const reviewers = await staffNames(reports.map((r) => r.reviewed_by));
  const person = new Map(people.map((p) => [p.id, p]));
  const departmentName = new Map(departments.map((d) => [d.code, d.name]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const inScope = reports.filter((r) => person.has(r.employee_id));
  const submitted = new Set(inScope.map((r) => r.employee_id));
  const missing = people.filter((p) => (p.status === "probation" || p.status === "active") && !submitted.has(p.id));
  const where = (p: { department_code: string; branch_id: string }) =>
    `${departmentName.get(p.department_code) ?? p.department_code}, ${branchName.get(p.branch_id) ?? ""}`;

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Monthly reports"
        description="The reports staff in your branches handed in for a month, and who hasn't handed one in yet."
      />

      <form className="flex flex-wrap items-end gap-3" role="search">
        <div className="w-48">
          <Input name="month" type="month" defaultValue={month} max={thisMonth} aria-label="Month" />
        </div>
        <Button type="submit" variant="secondary">
          Show
        </Button>
      </form>

      <Card title={`Handed in for ${monthLabel(month)}: ${inScope.length}`}>
        {inScope.length === 0 ? (
          <EmptyState>No reports for this month yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {inScope.map((r) => {
              const p = person.get(r.employee_id)!;
              return (
                <li key={r.id} className="space-y-2 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{p.full_name}</span>
                        <span className="text-xs text-zinc-500">
                          {p.employee_no} · {where(p)}
                        </span>
                        {r.reviewed_at ? <Badge tone="green">Reviewed</Badge> : <Badge tone="blue">To review</Badge>}
                      </p>
                      {r.title && <p className="text-zinc-800">{r.title}</p>}
                      <p className="text-xs text-zinc-500">
                        Handed in {formatDateTime(r.submitted_at)}
                        {r.updated_at !== r.submitted_at && ` · replaced ${formatDateTime(r.updated_at)}`}
                        {" · "}
                        {r.url ? (
                          <a href={r.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                            {r.file_name}
                          </a>
                        ) : (
                          r.file_name
                        )}
                      </p>
                      {r.summary && <p className="mt-1 whitespace-pre-wrap text-zinc-700">{r.summary}</p>}
                    </div>
                    {canReview && !p.is_me && <ReviewForm action={reviewMonthlyReport.bind(null, r.id)} existing={r.review_comment} />}
                  </div>
                  {r.review_comment && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                      <p className="text-xs text-emerald-800">
                        {reviewers.get(r.reviewed_by ?? "") ?? "Reviewer"} · {formatDateTime(r.reviewed_at)}
                      </p>
                      <p className="whitespace-pre-wrap text-zinc-800">{r.review_comment}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title={`Not handed in: ${missing.length}`}>
        {missing.length === 0 ? (
          <EmptyState>Everyone in your branches has handed in a report for {monthLabel(month)}.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 pr-4 font-medium">Employee no</th>
                  <th className="py-2 pr-4 font-medium">Department</th>
                  <th className="py-2 font-medium">Branch</th>
                </tr>
              </thead>
              <tbody>
                {missing.map((p) => (
                  <tr key={p.id} className="border-b border-zinc-100 last:border-0">
                    <td className="py-2 pr-4">{p.full_name}</td>
                    <td className="py-2 pr-4">{p.employee_no}</td>
                    <td className="py-2 pr-4">{departmentName.get(p.department_code) ?? p.department_code}</td>
                    <td className="py-2">{branchName.get(p.branch_id) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
