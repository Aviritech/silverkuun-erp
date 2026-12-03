import type { ModuleNavItem } from "../types";

/**
 * "My HR": every employee's own leave, payslips, reviews, training, commission, queries, hearings, reports,
 * onboarding and resignation. Shown to anyone whose login is linked to an employee record; the links in
 * everyoneNav are shown to every signed-in staff member.
 */
export const myHrNav: ModuleNavItem[] = [
  { label: "My overview", href: "/me" },
  { label: "My leave", href: "/me/leave" },
  { label: "Approvals", href: "/me/approvals" },
  { label: "Payslips", href: "/me/payslips" },
  { label: "My performance", href: "/me/performance" },
  { label: "My monthly reports", href: "/me/reports" },
  { label: "My training", href: "/me/training" },
  { label: "My commission", href: "/me/commission" },
  { label: "My queries", href: "/me/queries" },
  { label: "My hearings", href: "/me/hearings" },
  { label: "My onboarding", href: "/me/onboarding" },
  { label: "Resignation", href: "/me/resignation" },
  { label: "Clearances", href: "/me/clearances" },
];

export const speakUpNav: ModuleNavItem = { label: "Speak up", href: "/me/speak-up" };

/** For every signed-in staff member, with or without an employee record. */
export const everyoneNav: ModuleNavItem[] = [
  { label: "Company policies", href: "/me/policies" },
  { label: "Payment proofs", href: "/me/payments" },
  { label: "Organogram", href: "/me/organogram" },
  { label: "Message HR anonymously", href: "/me/messages-to-hr" },
  speakUpNav,
];
