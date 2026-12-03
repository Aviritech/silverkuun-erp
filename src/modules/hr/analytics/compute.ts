/**
 * HR analytics for the overview: headcount, attrition, retention, tenure, performance, payroll cost and leave.
 * Pure functions over rows the page has already loaded under the viewer's own access, so every figure covers only
 * the branches the viewer can see. Dates are ISO strings (YYYY-MM-DD) compared as text.
 */

export type AnalyticsEmployee = {
  id: string;
  first_name: string;
  last_name: string;
  department_code: string;
  status: "probation" | "active" | "resigned" | "terminated";
  hire_date: string;
  exit_date: string | null;
};

export type Bar = { key: string; label: string; value: number; note?: string };
export type MonthPoint = { month: string; label: string; joined: number; left: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** The same calendar day `months` months earlier (clamped to the month's last day). */
export function monthsBefore(today: string, months: number): string {
  const [y, m, d] = today.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return isoDate(target);
}

/** Employed on a day: hired on or before it, and not yet gone (an exit on the day itself still counts). */
export function employedOn(e: AnalyticsEmployee, day: string): boolean {
  return e.hire_date <= day && (e.exit_date === null || e.exit_date >= day);
}

export const isCurrent = (e: AnalyticsEmployee) => e.status === "probation" || e.status === "active";

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

/** Current staff per department, largest first. */
export function headcountByDepartment(employees: AnalyticsEmployee[], departmentName: (code: string) => string): Bar[] {
  const counts = new Map<string, number>();
  for (const e of employees) if (isCurrent(e)) counts.set(e.department_code, (counts.get(e.department_code) ?? 0) + 1);
  return [...counts]
    .map(([code, value]) => ({ key: code, label: departmentName(code), value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

export type Turnover = {
  /** Leavers in the 12 months to today, as a percentage of the average of the headcount at the start and today. */
  attritionRate: number | null;
  /** Of the people employed 12 months ago, the share still employed today. */
  retentionRate: number | null;
  leavers: number;
  joiners: number;
  /** Average years of service of current staff. */
  averageTenureYears: number | null;
  byDepartment: Bar[];
};

export function turnover(employees: AnalyticsEmployee[], today: string, departmentName: (code: string) => string): Turnover {
  const start = monthsBefore(today, 12);
  const left = (e: AnalyticsEmployee) => e.exit_date !== null && e.exit_date > start && e.exit_date <= today;
  const joined = (e: AnalyticsEmployee) => e.hire_date > start && e.hire_date <= today;

  const atStart = employees.filter((e) => employedOn(e, start));
  const now = employees.filter((e) => employedOn(e, today));
  const leavers = employees.filter(left).length;
  const average = (atStart.length + now.length) / 2;

  const stayed = atStart.filter((e) => e.exit_date === null || e.exit_date > today).length;

  const current = employees.filter(isCurrent);
  const dayMs = 86_400_000;
  const tenure = current.map((e) => (Date.parse(today) - Date.parse(e.hire_date)) / dayMs / 365.25);

  const departments = new Set(employees.map((e) => e.department_code));
  const byDepartment: Bar[] = [];
  for (const code of departments) {
    const inDept = employees.filter((e) => e.department_code === code);
    const deptAverage = (inDept.filter((e) => employedOn(e, start)).length + inDept.filter((e) => employedOn(e, today)).length) / 2;
    const deptLeavers = inDept.filter(left).length;
    if (deptAverage === 0) continue;
    byDepartment.push({
      key: code,
      label: departmentName(code),
      value: round1((deptLeavers / deptAverage) * 100),
      note: `${deptLeavers} left`,
    });
  }
  byDepartment.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));

  return {
    attritionRate: average > 0 ? round1((leavers / average) * 100) : null,
    retentionRate: atStart.length > 0 ? round1((stayed / atStart.length) * 100) : null,
    leavers,
    joiners: employees.filter(joined).length,
    averageTenureYears: tenure.length ? round1(tenure.reduce((s, t) => s + t, 0) / tenure.length) : null,
    byDepartment,
  };
}

/** Joiners and leavers in each of the last `months` calendar months, oldest first, ending with this month. */
export function monthlyJoinersAndLeavers(employees: AnalyticsEmployee[], today: string, months = 12): MonthPoint[] {
  const [y, m] = today.split("-").map(Number);
  const points: MonthPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const month = isoDate(d).slice(0, 7);
    points.push({
      month,
      label: `${MONTHS[d.getUTCMonth()]}${d.getUTCMonth() === 0 || i === months - 1 ? ` ${String(d.getUTCFullYear()).slice(2)}` : ""}`,
      joined: employees.filter((e) => e.hire_date.startsWith(month)).length,
      left: employees.filter((e) => e.exit_date?.startsWith(month)).length,
    });
  }
  return points;
}

export type ReviewRow = { employee_id: string; status: "draft" | "submitted" | "acknowledged"; overall_score: string | number | null; period_end: string };
export type GoalRow = { status: "open" | "completed" | "cancelled" };

export type Performance = {
  /** Average overall score (1 to 5) of finished reviews per department, over the last 12 months. */
  byDepartment: Bar[];
  /** The best latest score per current employee, top five. */
  topPerformers: { employeeId: string; name: string; department: string; score: number }[];
  averageScore: number | null;
  reviewsInDraft: number;
  awaitingAcknowledgement: number;
  /** Completed goals as a share of goals not cancelled. */
  goalCompletionRate: number | null;
  goalsCompleted: number;
  goalsOpen: number;
};

export function performance(
  reviews: ReviewRow[],
  goals: GoalRow[],
  employees: AnalyticsEmployee[],
  today: string,
  departmentName: (code: string) => string,
): Performance {
  const start = monthsBefore(today, 12);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const finished = reviews.filter((r) => r.status !== "draft" && r.overall_score !== null && r.period_end > start);

  const sums = new Map<string, { total: number; count: number }>();
  const latest = new Map<string, ReviewRow>();
  for (const r of finished) {
    const e = byId.get(r.employee_id);
    if (!e) continue;
    const s = sums.get(e.department_code) ?? { total: 0, count: 0 };
    s.total += Number(r.overall_score);
    s.count += 1;
    sums.set(e.department_code, s);
    const prev = latest.get(r.employee_id);
    if (!prev || r.period_end > prev.period_end) latest.set(r.employee_id, r);
  }

  const byDepartment = [...sums]
    .map(([code, s]) => ({ key: code, label: departmentName(code), value: Math.round((s.total / s.count) * 100) / 100, note: `${s.count} reviews` }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));

  const topPerformers = [...latest.values()]
    .map((r) => ({ r, e: byId.get(r.employee_id)! }))
    .filter(({ e }) => isCurrent(e))
    .map(({ r, e }) => ({ employeeId: e.id, name: `${e.first_name} ${e.last_name}`, department: departmentName(e.department_code), score: Number(r.overall_score) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 5);

  const totalScore = finished.reduce((s, r) => s + Number(r.overall_score), 0);
  const goalsCompleted = goals.filter((g) => g.status === "completed").length;
  const goalsOpen = goals.filter((g) => g.status === "open").length;

  return {
    byDepartment,
    topPerformers,
    averageScore: finished.length ? Math.round((totalScore / finished.length) * 100) / 100 : null,
    reviewsInDraft: reviews.filter((r) => r.status === "draft").length,
    awaitingAcknowledgement: reviews.filter((r) => r.status === "submitted").length,
    goalCompletionRate: goalsCompleted + goalsOpen > 0 ? round1((goalsCompleted / (goalsCompleted + goalsOpen)) * 100) : null,
    goalsCompleted,
    goalsOpen,
  };
}

export type PayrollLineRow = { department_code: string; gross: string | number; pension_employer: string | number };

/** Cost to the company of one approved payroll run (gross pay plus employer pension), per department. */
export function payrollCostByDepartment(lines: PayrollLineRow[], departmentName: (code: string) => string): { total: number; byDepartment: Bar[] } {
  const sums = new Map<string, { cost: number; people: number }>();
  for (const l of lines) {
    const s = sums.get(l.department_code) ?? { cost: 0, people: 0 };
    s.cost += Number(l.gross) + Number(l.pension_employer);
    s.people += 1;
    sums.set(l.department_code, s);
  }
  const byDepartment = [...sums]
    .map(([code, s]) => ({ key: code, label: departmentName(code), value: Math.round(s.cost * 100) / 100, note: `${s.people} paid` }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return { total: Math.round(byDepartment.reduce((s, b) => s + b.value, 0) * 100) / 100, byDepartment };
}

export type LeaveRow = { employee_id: string; department_code: string; leave_type_id: string; days: number; start_date: string };

/** Approved leave days taken this year, by leave type, and the average days per current employee by department. */
export function leaveSummary(
  leave: LeaveRow[],
  employees: AnalyticsEmployee[],
  year: string,
  leaveTypeName: (id: string) => string,
  departmentName: (code: string) => string,
): { totalDays: number; byType: Bar[]; averageByDepartment: Bar[] } {
  const thisYear = leave.filter((l) => l.start_date.startsWith(year));
  const byType = new Map<string, number>();
  const byDept = new Map<string, number>();
  for (const l of thisYear) {
    byType.set(l.leave_type_id, (byType.get(l.leave_type_id) ?? 0) + l.days);
    byDept.set(l.department_code, (byDept.get(l.department_code) ?? 0) + l.days);
  }
  const headcount = new Map(headcountByDepartment(employees, (c) => c).map((b) => [b.key, b.value]));
  return {
    totalDays: thisYear.reduce((s, l) => s + l.days, 0),
    byType: [...byType]
      .map(([id, value]) => ({ key: id, label: leaveTypeName(id), value }))
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)),
    averageByDepartment: [...headcount]
      .map(([code, people]) => ({ key: code, label: departmentName(code), value: round1((byDept.get(code) ?? 0) / people), note: `${people} staff` }))
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)),
  };
}
