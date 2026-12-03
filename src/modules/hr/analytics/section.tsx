import "server-only";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, EmptyState } from "@/components/ui";
import type { PermissionSet } from "@/lib/auth/permissions";
import { dbFailure } from "@/lib/db-errors";
import { formatMoney, formatMoneyShort } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { listDepartments } from "@/modules/hr/queries";
import { BarList, JoinersLeaversChart } from "./charts";
import {
  headcountByDepartment,
  leaveSummary,
  monthlyJoinersAndLeavers,
  payrollCostByDepartment,
  performance,
  turnover,
  type AnalyticsEmployee,
  type GoalRow,
  type LeaveRow,
  type PayrollLineRow,
  type ReviewRow,
} from "./compute";

// Enough for the whole organisation; PostgREST otherwise stops at 1,000 rows.
const ALL = 20000;

function Figure({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-lg bg-neutral-50 px-4 py-3">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</dd>
      {hint && <dd className="mt-0.5 text-xs text-zinc-500">{hint}</dd>}
    </div>
  );
}

const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
const monthName = (period: string) => new Date(`${period}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * The HRMS analytics on the HR overview: headcount, attrition, retention and tenure; performance and goals; payroll
 * cost; and leave taken. Every query runs with the viewer's own access, so the figures cover only the branches they
 * can see, and the performance and payroll panels appear only to people allowed to read those.
 */
export async function HrAnalytics({ permissions, today }: { permissions: PermissionSet; today: string }) {
  const supabase = await createClient();
  const canPerformance = permissions.has("performance.read");
  const canPayroll = permissions.has("payroll.read");
  const empty = Promise.resolve({ data: [], error: null });

  const [departments, employees, leave, leaveTypes, reviews, goals, lastRun] = await Promise.all([
    listDepartments(),
    supabase.from("employees").select("id, first_name, last_name, department_code, status, hire_date, exit_date").limit(ALL),
    supabase
      .from("leave_requests")
      .select("employee_id, department_code, leave_type_id, days, start_date")
      .eq("status", "approved")
      .gte("start_date", `${today.slice(0, 4)}-01-01`)
      .limit(ALL),
    supabase.from("leave_types").select("id, name"),
    canPerformance ? supabase.from("performance_reviews").select("employee_id, status, overall_score, period_end").limit(ALL) : empty,
    canPerformance ? supabase.from("employee_goals").select("status").limit(ALL) : empty,
    canPayroll
      ? supabase.from("payroll_runs").select("id, period").eq("status", "approved").order("period", { ascending: false }).limit(1)
      : empty,
  ]);
  for (const r of [employees, leave, leaveTypes, reviews, goals, lastRun]) if (r.error) throw dbFailure(r.error);

  const run = ((lastRun.data ?? []) as { id: string; period: string }[])[0];
  let lines: PayrollLineRow[] = [];
  if (run) {
    const { data, error } = await supabase.from("payroll_lines").select("department_code, gross, pension_employer").eq("run_id", run.id).limit(ALL);
    if (error) throw dbFailure(error);
    lines = data as PayrollLineRow[];
  }

  const deptName = new Map(departments.map((d) => [d.code, d.name]));
  const departmentName = (code: string) => deptName.get(code) ?? code;
  const typeName = new Map(((leaveTypes.data ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]));

  const people = (employees.data ?? []) as AnalyticsEmployee[];
  const headcount = headcountByDepartment(people, departmentName);
  const t = turnover(people, today, departmentName);
  const trend = monthlyJoinersAndLeavers(people, today);
  const perf = canPerformance ? performance((reviews.data ?? []) as ReviewRow[], (goals.data ?? []) as GoalRow[], people, today, departmentName) : null;
  const cost = canPayroll && run ? payrollCostByDepartment(lines, departmentName) : null;
  const leaveStats = leaveSummary((leave.data ?? []) as LeaveRow[], people, today.slice(0, 4), (id) => typeName.get(id) ?? "Leave", departmentName);

  return (
    <section className="space-y-6" aria-labelledby="hr-analytics">
      <div>
        <h2 id="hr-analytics" className="text-lg font-semibold text-ink">
          Analytics
        </h2>
        <p className="text-sm text-zinc-500">The last 12 months, for the branches you can see.</p>
      </div>

      <Card title="People">
        <dl className="grid gap-3 sm:grid-cols-4">
          <Figure label="Attrition rate" value={pct(t.attritionRate)} hint={`${t.leavers} left, against the average headcount`} />
          <Figure label="Retention rate" value={pct(t.retentionRate)} hint="Of the staff here a year ago, still here" />
          <Figure label="Joined" value={t.joiners} hint="In the last 12 months" />
          <Figure label="Average tenure" value={t.averageTenureYears === null ? "—" : `${t.averageTenureYears} yrs`} hint="Of current staff" />
        </dl>
        <h3 className="mb-1 mt-6 text-sm font-medium text-ink">Joiners and leavers by month</h3>
        <JoinersLeaversChart points={trend} />
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Headcount by department">
          {headcount.length === 0 ? <EmptyState>No current staff.</EmptyState> : <BarList bars={headcount} />}
        </Card>
        <Card title="Attrition by department">
          {t.byDepartment.length === 0 ? (
            <EmptyState>Nobody has worked here in the last 12 months.</EmptyState>
          ) : (
            <BarList bars={t.byDepartment} format={(n) => `${n}%`} />
          )}
        </Card>
      </div>

      {perf && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Performance by department">
            <dl className="mb-5 grid grid-cols-3 gap-3">
              <Figure label="Average score" value={perf.averageScore === null ? "—" : `${perf.averageScore.toFixed(2)} / 5`} />
              <Figure label="Goals completed" value={pct(perf.goalCompletionRate)} hint={`${perf.goalsCompleted} done, ${perf.goalsOpen} open`} />
              <Figure
                label="Reviews pending"
                value={<Link href="/hr/performance" className="hover:underline">{perf.reviewsInDraft + perf.awaitingAcknowledgement}</Link>}
                hint={`${perf.reviewsInDraft} in draft, ${perf.awaitingAcknowledgement} to acknowledge`}
              />
            </dl>
            {perf.byDepartment.length === 0 ? (
              <EmptyState>No reviews were finished in the last 12 months.</EmptyState>
            ) : (
              <BarList bars={perf.byDepartment} format={(n) => n.toFixed(2)} max={5} />
            )}
          </Card>
          <Card title="Top performers">
            {perf.topPerformers.length === 0 ? (
              <EmptyState>No reviews were finished in the last 12 months.</EmptyState>
            ) : (
              <ol className="divide-y divide-zinc-100 text-sm">
                {perf.topPerformers.map((p, i) => (
                  <li key={p.employeeId} className="flex items-center justify-between gap-4 py-2">
                    <span className="flex items-center gap-3">
                      <span className="w-4 text-right tabular-nums text-zinc-400">{i + 1}</span>
                      <span>
                        <Link href={`/hr/employees/${p.employeeId}`} className="font-medium hover:underline">
                          {p.name}
                        </Link>
                        <span className="ml-2 text-xs text-zinc-500">{p.department}</span>
                      </span>
                    </span>
                    <span className="tabular-nums font-medium">{p.score.toFixed(2)} / 5</span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-3 text-xs text-zinc-500">Each person&apos;s latest finished review in the last 12 months.</p>
          </Card>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {canPayroll && (
          <Card title="Payroll cost by department">
            {!cost ? (
              <EmptyState>No payroll run has been approved yet.</EmptyState>
            ) : (
              <>
                <p className="mb-4 text-sm text-zinc-600">
                  <span className="text-xl font-semibold tabular-nums text-ink">{formatMoney(cost.total)}</span> for {monthName(run!.period)}: gross
                  pay plus employer pension.
                </p>
                <BarList bars={cost.byDepartment} format={formatMoneyShort} />
              </>
            )}
          </Card>
        )}
        <Card title={`Leave taken in ${today.slice(0, 4)}`}>
          {leaveStats.totalDays === 0 ? (
            <EmptyState>No approved leave this year.</EmptyState>
          ) : (
            <>
              <p className="mb-4 text-sm text-zinc-600">
                <span className="text-xl font-semibold tabular-nums text-ink">{leaveStats.totalDays.toLocaleString("en-NG")}</span> approved days.
              </p>
              <BarList bars={leaveStats.byType} format={(n) => `${n} days`} />
              <h3 className="mb-2 mt-6 text-sm font-medium text-ink">Average days per person, by department</h3>
              <BarList bars={leaveStats.averageByDepartment} format={(n) => `${n} days`} />
            </>
          )}
        </Card>
      </div>
    </section>
  );
}
