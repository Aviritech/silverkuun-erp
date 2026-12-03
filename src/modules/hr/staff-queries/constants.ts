export const QUERY_STATUSES = {
  issued: { label: "Awaiting response", tone: "amber" },
  responded: { label: "Responded", tone: "blue" },
  closed: { label: "Closed", tone: "green" },
  withdrawn: { label: "Withdrawn", tone: "gray" },
} as const;
export type QueryStatus = keyof typeof QUERY_STATUSES;

/** "2026-12-01" as "December 2026". */
export function monthLabel(month: string | null | undefined): string {
  if (!month) return "—";
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month.slice(0, 10)}T00:00:00Z`));
}

/** The current month as "YYYY-MM", for month inputs. */
export function currentMonthInput(): string {
  return new Date().toISOString().slice(0, 7);
}
