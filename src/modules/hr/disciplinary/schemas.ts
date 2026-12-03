import { z } from "zod";
import { hearingFromInput } from "./constants";

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((v) => (v === "" ? null : v));

const hearingAt = z
  .string()
  .trim()
  .refine((v) => v === "" || hearingFromInput(v) !== null, "Enter the date and time")
  .transform((v) => (v === "" ? null : hearingFromInput(v)));

const caseFields = {
  title: z.string().trim().min(1, "Give the case a title").max(200, "Keep it under 200 characters"),
  description: optionalText(4000, "Keep it under 4,000 characters"),
  hearing_at: hearingAt,
  venue: optionalText(300, "Keep it under 300 characters"),
  member_ids: z.array(z.guid()).min(1, "Choose at least one committee member"),
  witness_ids: z.array(z.guid()),
};

export const newCaseSchema = z.object({
  employee_id: z.guid("Choose the employee"),
  staff_query_id: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .pipe(z.guid("Choose a query").nullable()),
  ...caseFields,
});

export const updateCaseSchema = z.object(caseFields);

export const concludeSchema = z.object({
  outcome: optionalText(150, "Keep the outcome short (150 characters at most)"),
  conclusion: z.string().trim().min(3, "Write the conclusion").max(4000, "Keep it under 4,000 characters"),
});

export const recommendationSchema = z.object({
  recommendation: z.string().trim().min(1, "Write your recommendation").max(4000, "Keep it under 4,000 characters"),
});

export const hearingResponseSchema = z.object({
  note: optionalText(500, "Keep it under 500 characters"),
});
