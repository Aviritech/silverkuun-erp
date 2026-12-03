import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .transform((v) => (v === "" ? null : v));

export const proofSchema = z.object({
  department_code: z.string().min(1, "Choose the department"),
  officer_id: z.guid("Choose the account officer"),
  amount: z
    .literal("")
    .transform(() => null)
    .or(z.coerce.number("Enter the amount paid").positive("Enter the amount paid").max(1e12, "Enter the amount paid")),
  payment_date: z
    .literal("")
    .transform(() => null)
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date")),
  reference: optionalText(150),
  description: optionalText(2000),
});

export const answerSchema = z.object({
  note: optionalText(2000),
});
