export const CASE_STATUSES = {
  pending: { label: "Pending", tone: "amber" },
  in_progress: { label: "In progress", tone: "blue" },
  concluded: { label: "Concluded", tone: "green" },
} as const;
export type CaseStatus = keyof typeof CASE_STATUSES;

export const PARTICIPANT_ROLES = {
  staff: "Staff member",
  member: "Committee member",
  witness: "Witness",
} as const;
export type ParticipantRole = keyof typeof PARTICIPANT_ROLES;

export const RESPONSES = {
  pending: { label: "Not answered", tone: "gray" },
  accepted: { label: "Accepted", tone: "green" },
  declined: { label: "Declined", tone: "red" },
} as const;
export type ParticipantResponse = keyof typeof RESPONSES;

// Hearings are held in Nigeria (West Africa Time, UTC+1, no daylight saving).
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

/** A hearing time for display, in Lagos time. */
export function formatHearing(value: string | null | undefined): string {
  if (!value) return "To be confirmed";
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(value));
}

/** A stored hearing time as a datetime-local value in Lagos time ("2026-12-10T14:00"). */
export function hearingInputValue(value: string | null | undefined): string {
  if (!value) return "";
  return new Date(new Date(value).getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 16);
}

/** A datetime-local value, entered in Lagos time, as a timestamp with its offset. */
export function hearingFromInput(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+01:00` : null;
}
