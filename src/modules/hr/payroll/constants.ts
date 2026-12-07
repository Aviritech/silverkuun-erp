export const RUN_STATUSES = {
  draft: { label: "Draft", tone: "amber" },
  submitted: { label: "Waiting for approval", tone: "blue" },
  approved: { label: "Approved", tone: "green" },
  cancelled: { label: "Cancelled", tone: "gray" },
} as const;
export type RunStatus = keyof typeof RUN_STATUSES;

export const SALARY_STATUSES = {
  pending: { label: "Waiting for approval", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Rejected", tone: "red" },
} as const;
export type SalaryStatus = keyof typeof SALARY_STATUSES;

/** The parts of a monthly salary, in payslip order. Mirrors employee_salaries. */
export const SALARY_COMPONENTS = {
  basic: "Basic",
  housing: "Housing",
  transport: "Transport",
  medical: "Medical",
  utility: "Utility",
  other_allowance: "Other allowance",
} as const;
export type SalaryComponent = keyof typeof SALARY_COMPONENTS;
export const COMPONENT_KEYS = Object.keys(SALARY_COMPONENTS) as SalaryComponent[];

export const DEDUCTION_KINDS = {
  salary_advance: "Salary advance",
  staff_loan: "Staff loan",
  cooperative: "Cooperative",
  union_dues: "Union dues",
  hmo: "HMO (health insurance)",
  other: "Other",
} as const;
export type DeductionKind = keyof typeof DEDUCTION_KINDS;

export const ADJUSTMENT_KINDS = {
  bonus: "Bonus",
  overtime: "Overtime",
  arrears: "Arrears",
  allowance: "One-off allowance",
  deduction: "One-off deduction",
  paye: "PAYE for this month",
} as const;
export type AdjustmentKind = keyof typeof ADJUSTMENT_KINDS;

/** Where a payslip's PAYE came from. */
export const PAYE_BASIS = {
  bands: "Worked out from the PAYE bands",
  by_hand: "Usual monthly PAYE entered by HR",
  this_month: "Set for this month on the payroll",
} as const;
export type PayeBasis = keyof typeof PAYE_BASIS;

/** Labels for one-off deductions on the payslip as well as recurring ones. */
export const LINE_DEDUCTION_KINDS: Record<string, string> = { ...DEDUCTION_KINDS, deduction: "One-off deduction" };

/** "2026-03-01" → "March 2026". */
export function monthLabel(period: string): string {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${period.slice(0, 7)}-01T00:00:00Z`),
  );
}

/** The first of the current month, as YYYY-MM-01. */
export function thisMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

export function salaryTotal(s: Record<SalaryComponent, number | string>): number {
  return COMPONENT_KEYS.reduce((sum, k) => sum + Number(s[k] ?? 0), 0);
}

/** Kuun's usual split of a total monthly salary (same as the old HR system). Must add up to 100. */
export const SALARY_SPLIT: { key: SalaryComponent; percent: number }[] = [
  { key: "basic", percent: 40 },
  { key: "housing", percent: 30 },
  { key: "transport", percent: 20 },
  { key: "utility", percent: 10 },
];

/**
 * Splits a total monthly salary into its parts by SALARY_SPLIT, to the kobo.
 * Any rounding remainder goes to Basic, so the parts always add up to the total.
 * Parts not in the split (medical, other allowance) are 0.
 */
export function splitSalary(total: number): Record<SalaryComponent, number> {
  const kobo = Math.round(total * 100);
  const parts = Object.fromEntries(COMPONENT_KEYS.map((k) => [k, 0])) as Record<SalaryComponent, number>;
  if (!Number.isFinite(kobo) || kobo <= 0) return parts;
  let given = 0;
  for (const { key, percent } of SALARY_SPLIT) {
    const share = Math.floor((kobo * percent) / 100);
    parts[key] = share;
    given += share;
  }
  parts.basic += kobo - given;
  for (const k of COMPONENT_KEYS) parts[k] = parts[k] / 100;
  return parts;
}
