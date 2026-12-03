import { ActionButton } from "@/components/action-button";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { deleteMonthlyReport, submitMonthlyReport } from "@/modules/hr/monthly-reports/actions";
import { ReportForm } from "@/modules/hr/monthly-reports/components";
import { monthLabel, monthOf } from "@/modules/hr/monthly-reports/constants";
import { listMyReports } from "@/modules/hr/monthly-reports/queries";
import { staffNames } from "@/modules/hr/performance/queries";
import { requireMyEmployee } from "@/modules/me/queries";

export default async function MyReportsPage() {
  const { employee } = await requireMyEmployee();
  const reports = await listMyReports(employee.id);
  const reviewers = await staffNames(reports.map((r) => r.reviewed_by));
  const thisMonth = monthOf();
  const doneThisMonth = reports.some((r) => r.period.slice(0, 7) === thisMonth);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="My monthly reports"
        description="Hand in one report a month. Your branch or department head, or HR, reviews it and leaves a comment."
      />
      <div className="space-y-2">
        {!doneThisMonth && <p className="text-sm text-zinc-600">You haven&apos;t handed in your report for {monthLabel(thisMonth)} yet.</p>}
        <ReportForm action={submitMonthlyReport} maxMonth={thisMonth} />
      </div>

      <Card title="Reports I've handed in">
        {reports.length === 0 ? (
          <EmptyState>You haven&apos;t handed in any reports yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {reports.map((r) => (
              <li key={r.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{monthLabel(r.period)}</span>
                      {r.title && <span className="text-zinc-700">· {r.title}</span>}
                      {r.reviewed_at ? <Badge tone="green">Reviewed</Badge> : <Badge tone="blue">Awaiting review</Badge>}
                    </p>
                    <p className="text-xs text-zinc-500">
                      Handed in {formatDateTime(r.submitted_at)}
                      {r.updated_at !== r.submitted_at && ` · last replaced ${formatDateTime(r.updated_at)}`}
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
                  <div className="flex flex-wrap items-start gap-2">
                    <ReportForm
                      action={submitMonthlyReport}
                      maxMonth={thisMonth}
                      existing={{ month: r.period.slice(0, 7), title: r.title, summary: r.summary, file_name: r.file_name }}
                    />
                    {!r.reviewed_at && (
                      <ActionButton
                        action={deleteMonthlyReport.bind(null, r.id)}
                        label="Delete"
                        variant="danger"
                        confirm={`Delete your report for ${monthLabel(r.period)}?`}
                      />
                    )}
                  </div>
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
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
