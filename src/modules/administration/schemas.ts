import { z } from "zod";
import {
  DOCUMENT_TYPES,
  EMPLOYMENT_STATUSES,
  FREQUENCIES,
  GENDERS,
  ISSUE_CHANNELS,
  MARITAL_STATUSES,
  MAX_SIGNATURE_LENGTH,
  NIGERIAN_STATES,
  PAYMENT_METHODS,
  RESIDENCE_STATUSES,
} from "./constants";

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

/** Optional free text of at most `max` characters, as the members table checks it. */
const upTo = (max: number, what: string) =>
  optionalText.pipe(z.string().max(max, `Keep ${what} under ${max} characters`).nullable());

const optionalChoice = <T extends Record<string, string>>(options: T) =>
  z
    .enum(Object.keys(options) as [keyof T & string])
    .nullable()
    .or(z.literal("").transform(() => null));

const optionalPhone = (what: string) =>
  optionalText.pipe(
    z.string().min(7, `Enter the full ${what}`).max(30, `Keep the ${what} under 30 characters`).nullable(),
  );

/**
 * The member's details, laid out as Kuun's "KYC FORM - CUSTOMER PROFILE". The paper form's means of ID and next of
 * kin are separate boxes; memberRow() turns them into the id_type / id_number and next_of_kin_name columns too.
 */
export const memberSchema = z.object({
  branch_id: z.guid("Choose a branch"),
  title: upTo(30, "the title"),
  first_name: z.string().trim().min(1, "Enter the first name"),
  middle_name: optionalText,
  last_name: z.string().trim().min(1, "Enter the surname"),
  gender: optionalChoice(GENDERS),
  marital_status: optionalChoice(MARITAL_STATUSES),

  // Residential address
  address_street_number: upTo(20, "the street number"),
  address: z.string().trim().min(1, "Enter the street name"),
  address_landmark: upTo(200, "the bus stop or landmark"),
  address_city: upTo(100, "the town"),
  address_lga: z.string().trim().min(1, "Enter the LGA").max(100, "Keep the LGA under 100 characters"),
  address_state: z.enum(NIGERIAN_STATES, "Choose the state"),
  nationality: upTo(60, "the nationality"),
  business_address: upTo(300, "the business address"),

  // Contact
  telephone: optionalPhone("telephone number"),
  phone: z.string().trim().min(7, "Enter a mobile number"),
  mother_maiden_name: upTo(100, "the maiden name"),
  email: z.email("Enter a valid email").nullable().or(z.literal("").transform(() => null)),

  // Birth and origin
  date_of_birth: isoDate.nullable().or(z.literal("").transform(() => null)),
  place_of_birth: upTo(100, "the place of birth"),
  religion: upTo(60, "the religion"),
  place_of_worship: upTo(300, "the place of worship"),
  state_of_origin: z
    .enum(NIGERIAN_STATES, "Choose the state of origin")
    .nullable()
    .or(z.literal("").transform(() => null)),
  lga_of_origin: upTo(100, "the LGA"),

  // Identification
  nin: z.string().trim().regex(/^\d{11}$/, "A NIN is 11 digits"),
  drivers_licence_no: upTo(40, "the licence number"),
  passport_no: upTo(40, "the passport number"),
  pencom_pin: upTo(40, "the PENCOM PIN"),
  tax_id: upTo(40, "the tax ID"),
  other_id: upTo(100, "the other ID"),

  // Occupation and employer
  residence_status: optionalChoice(RESIDENCE_STATUSES),
  occupation: upTo(100, "the occupation"),
  business_category: upTo(100, "the business category"),
  business_sector: upTo(100, "the business sector"),
  statutory_information: upTo(300, "the statutory information"),
  employment_status: optionalChoice(EMPLOYMENT_STATUSES),
  employer_name: upTo(200, "the employer's name"),
  employer_address: upTo(300, "the employer's address"),
  employer_country: upTo(60, "the country"),
  employer_state: upTo(100, "the state"),
  employer_lga: upTo(100, "the LGA"),

  // Spouse
  spouse_surname: upTo(100, "the surname"),
  spouse_first_name: upTo(100, "the first name"),
  spouse_other_name: upTo(100, "the other name"),

  // Next of kin
  next_of_kin_surname: upTo(100, "the surname"),
  next_of_kin_first_name: upTo(100, "the first name"),
  next_of_kin_other_name: upTo(100, "the other name"),
  next_of_kin_address: upTo(300, "the address"),
  next_of_kin_gender: optionalChoice(GENDERS),
  next_of_kin_telephone: optionalPhone("telephone number"),
  next_of_kin_phone: optionalText,
  next_of_kin_relationship: upTo(60, "the relationship"),
  next_of_kin_occupation: upTo(100, "the occupation"),

  // Bank account for interest payments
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

type KycSource = Pick<
  MemberInput,
  "nin" | "drivers_licence_no" | "passport_no" | "next_of_kin_first_name" | "next_of_kin_other_name" | "next_of_kin_surname"
>;

/**
 * The columns the rest of the system reads, worked out from the KYC boxes: the member's main means of ID (the driver's
 * licence, else the passport, else the national ID card, which every member has) and the next of kin's full name.
 */
export function memberRow<T extends KycSource>(v: T) {
  const [id_type, id_number] = v.drivers_licence_no
    ? ["drivers_licence", v.drivers_licence_no]
    : v.passport_no
      ? ["international_passport", v.passport_no]
      : ["national_id", v.nin];
  const kin = [v.next_of_kin_first_name, v.next_of_kin_other_name, v.next_of_kin_surname].filter(Boolean).join(" ");
  return { ...v, id_type, id_number, next_of_kin_name: kin || null };
}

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
  // Top-ups come from Accounts and are logged from the branch's top up queue, never recorded here.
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
  })
  .refine((v) => v.bank_code || v.bank_name, { path: ["bank_code"], message: "Choose the bank" });

/** The branch officer logs a top up Accounts sent against one of the member's plans. */
export const logTopUpSchema = z.object({
  member_plan_id: z.guid("Choose the member's savings plan"),
  note: z.string().trim().max(1000, "Keep the note under 1,000 characters"),
});
