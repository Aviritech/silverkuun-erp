import { z } from "zod";

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((v) => (v === "" ? null : v));

const optionalDate = z
  .string()
  .trim()
  .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter a date")
  .transform((v) => (v === "" ? null : v));

/** A month input ("YYYY-MM") as the first day of the month, or null. */
const optionalMonth = z
  .string()
  .trim()
  .refine((v) => v === "" || /^\d{4}-\d{2}$/.test(v), "Choose a month")
  .transform((v) => (v === "" ? null : `${v}-01`));

const optionalAmount = z
  .literal("")
  .transform(() => null)
  .or(z.coerce.number("Enter an amount").nonnegative("The deduction can't be negative").max(100_000_000, "Enter an amount"));

export const queryTypeSchema = z.object({
  name: z.string().trim().min(1, "Enter the name").max(100, "Keep it under 100 characters"),
  description: optionalText(500, "Keep it under 500 characters"),
  deducts_pay: z.boolean(),
  default_deduction_amount: optionalAmount,
});

export const issueQuerySchema = z.object({
  employee_id: z.guid("Choose the employee"),
  query_type_id: z.guid("Choose the type of query"),
  subject: optionalText(200, "Keep it under 200 characters"),
  details: optionalText(4000, "Keep it under 4,000 characters"),
  response_due_on: optionalDate,
  deduction_amount: optionalAmount,
  deduction_month: optionalMonth,
  supervisor_ids: z.array(z.guid()),
});

export const supervisorsSchema = z.object({ supervisor_ids: z.array(z.guid()) });

export const closeQuerySchema = z.object({
  outcome: z.string().trim().min(3, "Write the outcome").max(2000, "Keep it under 2,000 characters"),
  deduction_amount: optionalAmount,
  deduction_month: optionalMonth,
});

export const deductionSchema = z.object({
  deduction_amount: z.coerce.number("Enter an amount").nonnegative("The deduction can't be negative"),
  deduction_month: optionalMonth,
});

export const respondSchema = z.object({
  response: optionalText(4000, "Keep it under 4,000 characters"),
});
