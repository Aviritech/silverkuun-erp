export const REPORT_FILE_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export const REPORT_FILE_ACCEPT = ".pdf,.doc,.docx,.jpg,.jpeg,.png";

export const MAX_REPORT_BYTES = 10 * 1024 * 1024;

/** "2026-11" for the month containing the given day (today by default). */
export function monthOf(day: Date = new Date()): string {
  return day.toISOString().slice(0, 7);
}

/** "November 2026" from "2026-11" or "2026-11-01". */
export function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}
