import { z } from "zod";
import { DOCUMENT_TYPES, FREQUENCIES, ID_TYPES, ISSUE_CHANNELS, MAX_SIGNATURE_LENGTH, NIGERIAN_STATES, PAYMENT_METHODS } from "./constants";

const optionalText = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .nullable();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");

const optionalPayDay = z.coerce
  .number("Choose a day")
  .int()
  .min(1, "Choose a day from 1 to 31")
  .max(31, "Choose a day from 1 to 31")
  .nullable()
  .or(z.literal("").transform(() => null));

export const memberSchema = z.object({
  branch_id: z.guid("Choose a branch"),
  title: optionalText,
  first_name: z.string().trim().min(1, "Enter the first name"),
  middle_name: optionalText,
  last_name: z.string().trim().min(1, "Enter the last name"),
  date_of_birth: isoDate.nullable().or(z.literal("").transform(() => null)),
  gender: z.enum(["female", "male"]).nullable().or(z.literal("").transform(() => null)),
  phone: z.string().trim().min(7, "Enter a phone number"),
  email: z.email("Enter a valid email").nullable().or(z.literal("").transform(() => null)),
  address: z.string().trim().min(1, "Enter the house number and street"),
  address_city: optionalText.pipe(z.string().max(100, "Keep the town under 100 characters").nullable()),
  address_lga: z.string().trim().min(1, "Enter the LGA").max(100, "Keep the LGA under 100 characters"),
  address_state: z.enum(NIGERIAN_STATES, "Choose the state"),
  address_landmark: optionalText.pipe(z.string().max(200, "Keep the landmark under 200 characters").nullable()),
  nin: z.string().trim().regex(/^\d{11}$/, "A NIN is 11 digits"),
  id_type: z.enum(Object.keys(ID_TYPES) as [keyof typeof ID_TYPES], "Choose an ID type"),
  id_number: z.string().trim().min(1, "Enter the ID number"),
  next_of_kin_name: optionalText,
  next_of_kin_phone: optionalText,
  next_of_kin_relationship: optionalText,
  bank_code: z
    .string()
    .regex(/^\d{3}$/, "Choose the bank")
    .nullable()
    .or(z.literal("").transform(() => null)),
  bank_name: optionalText,
  bank_account_no: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "An account number is 10 digits")
    .nullable()
    .or(z.literal("").transform(() => null)),
});
export type MemberInput = z.infer<typeof memberSchema>;

export const amendmentSchema = z.object({
  amendment_reason: z.string().trim().min(5, "Say why this approved record is being changed"),
});

export const documentSchema = z.object({
  document_type: z.enum(Object.keys(DOCUMENT_TYPES) as [keyof typeof DOCUMENT_TYPES], "Choose a document type"),
});

export const approvalSchema = z.object({
  signature: z
    .string()
    .max(MAX_SIGNATURE_LENGTH, "The signature is too large; clear it and sign again")
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/, "Sign in the box before approving"),
});

export const issueSchema = z.object({
  issued_on: isoDate.refine((d) => d <= new Date().toISOString().slice(0, 10), "The issue date can't be in the future"),
  issue_channel: z.enum(Object.keys(ISSUE_CHANNELS) as [keyof typeof ISSUE_CHANNELS], "Choose how it was sent"),
  issue_note: optionalText,
});

export const targetSchema = z.object({
  branch_id: z.guid("Choose a branch"),
  month: z.string().regex(/^\d{4}-\d{2}$/, "Choose a month"),
  registrations: z.coerce.number("Enter a number").int("Use a whole number").min(0, "Can't be negative"),
  collections: z.coerce.number("Enter an amount").min(0, "Can't be negative").multipleOf(0.01, "Use at most two decimal places"),
});

export const marketerReviewSchema = z.object({
  note: z.string().trim().max(1000, "Keep the note under 1,000 characters"),
});

export const sendToStaffSchema = z.object({
  staff_id: z.guid("Choose who brought this client in"),
});

export const returnSchema = z.object({
  reason: z.string().trim().min(5, "Say what needs correcting"),
});

const money = z.coerce.number("Enter an amount").positive("Enter an amount above zero").multipleOf(0.01, "Use at most two decimal places");

export const planSchema = z
  .object({
    plan_type: z.string().min(1, "Choose a plan"),
    contribution_amount: money,
    contribution_frequency: z.enum(Object.keys(FREQUENCIES) as [keyof typeof FREQUENCIES], "Choose how often"),
    start_date: isoDate,
    // Plans with fixed tenures (Target and Child savings) send a tenure instead, and the maturity date is worked out.
    maturity_date: z.preprocess((v) => (v === "" ? undefined : v), isoDate.optional()),
    tenure_months: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z.coerce.number("Choose a tenure").int().positive("Choose a tenure").optional(),
    ),
    // Required for plans that pay interest monthly; plans that pay at maturity leave it out.
    interest_pay_day: optionalPayDay.optional(),
  })
  .refine((v) => v.maturity_date || v.tenure_months, { path: ["maturity_date"], message: "Enter a maturity date" })
  .refine((v) => !v.maturity_date || v.maturity_date > v.start_date, {
    path: ["maturity_date"],
    message: "Maturity must be after the start date",
  });

/** The date `months` months after an ISO date, kept to the month's last day when it's shorter (as Postgres does). */
export function addMonths(isoDay: string, months: number): string {
  const [y, m, d] = isoDay.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export const rolloverSchema = z.object({
  tenure_months: z.coerce.number("Choose the new tenure").int().min(1, "Choose the new tenure").max(120, "At most 120 months"),
  include_earnings: z.enum(["capital", "capital_and_earnings"]).transform((v) => v === "capital_and_earnings"),
  note: z.string().trim().max(1000, "Keep the note under 1,000 characters"),
});

/** A special rate on one plan, given a month as the letters quote it. Plans keep at most 100% a year. */
export const specialRateSchema = z.object({
  monthly_rate: z.coerce
    .number("Enter the rate a month")
    .positive("Enter a rate above zero")
    .max(8.33, "At most 8.33% a month")
    .multipleOf(0.0001, "Use at most four decimal places"),
  reason: z.string().trim().min(5, "Say why this member should have the rate"),
});

export const payDayChangeSchema = z.object({
  interest_pay_day: z.coerce
    .number("Choose a day")
    .int("Choose a day from 1 to 31")
    .min(1, "Choose a day from 1 to 31")
    .max(31, "Choose a day from 1 to 31"),
  reason: z.string().trim().min(5, "Say why the pay day is changing"),
});

export const contributionSchema = z.object({
  member_plan_id: z.guid(),
  // Top-ups come from Accounts and are logged from the branch's Inflows from Accounts queue, never recorded here.
  kind: z.enum(["scheduled"], "Top ups come from Accounts"),
  amount: money,
  paid_on: isoDate.refine((d) => d <= new Date().toISOString().slice(0, 10), "Payment date can't be in the future"),
  payment_method: z.enum(Object.keys(PAYMENT_METHODS) as [keyof typeof PAYMENT_METHODS], "Choose how it was paid"),
  reference: optionalText,
});

export const reversalSchema = z.object({
  contribution_id: z.guid(),
  notes: z.string().trim().min(5, "Say why this entry is being reversed"),
});

/** Field errors keyed by field name, ready for a form to show. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}

export const liquidationSchema = z
  .object({
    amount: money,
    beneficiary_account_name: z.string().trim().min(2, "Enter the name on the member's bank account").max(200),
    bank_code: z.string().trim().transform((v) => v || null),
    bank_name: z.string().trim().max(100).transform((v) => v || null),
    bank_account_no: z.string().trim().regex(/^[0-9]{10}$/, "Enter the 10-digit account number"),
    note: z.string().trim().max(1000, "Keep the note under 1,000 characters"),
    // A part payout: the new plan the rest of the savings moves into. Left blank when the whole savings are paid; the
    // database decides whether they're needed and checks them against the plan type.
    new_plan_type: z.string().trim().transform((v) => v || null),
    new_contribution_amount: z.preprocess((v) => (v === "" || v == null ? null : v), money.nullable()),
    new_contribution_frequency: z.string().trim().transform((v) => v || null),
    new_tenure_months: z.preprocess(
      (v) => (v === "" || v == null ? null : v),
      z.coerce.number("Choose a tenure").int("Choose a tenure").min(1, "1 to 120 months").max(120, "1 to 120 months").nullable(),
    ),
    new_interest_pay_day: z.preprocess((v) => (v == null ? "" : v), optionalPayDay),
  })
  .refine((v) => v.bank_code || v.bank_name, { path: ["bank_code"], message: "Choose the bank" })
  .refine((v) => !v.new_plan_type || v.new_contribution_amount, {
    path: ["new_contribution_amount"],
    message: "Enter the new plan's amount",
  })
  .refine((v) => !v.new_plan_type || v.new_tenure_months, { path: ["new_tenure_months"], message: "Choose a tenure" });

/** The branch officer logs an inflow Accounts sent against one of the member's plans. */
export const logTopUpSchema = z.object({
  member_plan_id: z.guid("Choose the member's savings plan"),
  note: z.string().trim().max(1000, "Keep the note under 1,000 characters"),
  inflow_type: z.enum(["contribution", "top_up"], "Say what the money is for"),
});
