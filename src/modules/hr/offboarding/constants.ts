export const RESIGNATION_STATUSES = {
  submitted: { label: "Submitted", tone: "blue" },
  exit_interview: { label: "Exit interview", tone: "blue" },
  hr_review: { label: "HR review", tone: "amber" },
  clearance: { label: "Clearance", tone: "amber" },
  cleared: { label: "Cleared", tone: "green" },
  closing_scheduled: { label: "Closing on last day", tone: "green" },
  completed: { label: "Completed", tone: "gray" },
  withdrawn: { label: "Withdrawn", tone: "gray" },
} as const;
export type ResignationStatus = keyof typeof RESIGNATION_STATUSES;

export const OPEN_RESIGNATION: ResignationStatus[] = ["submitted", "exit_interview", "hr_review", "clearance", "cleared", "closing_scheduled"];
export const WITHDRAWABLE: ResignationStatus[] = ["submitted", "exit_interview", "hr_review"];

/** The steps, in order, for the progress line on My HR and the HR page. */
export const RESIGNATION_STEPS: { status: ResignationStatus; label: string }[] = [
  { status: "submitted", label: "Submitted" },
  { status: "exit_interview", label: "Exit interview" },
  { status: "hr_review", label: "HR review" },
  { status: "clearance", label: "Clearance" },
  { status: "cleared", label: "Cleared" },
  { status: "completed", label: "File closed" },
];

export function stepIndex(status: ResignationStatus): number {
  if (status === "closing_scheduled") return RESIGNATION_STEPS.findIndex((s) => s.status === "cleared");
  return RESIGNATION_STEPS.findIndex((s) => s.status === status);
}

const lagosDateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

/** Interview times are entered and shown in Lagos time, whatever the server's time zone. */
export function formatLagosDateTime(value: string | null | undefined): string {
  return value ? lagosDateTime.format(new Date(value)) : "—";
}

export const today = () => new Date().toISOString().slice(0, 10);
