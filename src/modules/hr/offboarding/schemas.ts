import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max.toLocaleString("en-GB")} characters`)
    .transform((v) => (v === "" ? null : v));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const optionalDate = z.literal("").transform(() => null).or(isoDate);

export const resignationSchema = z.object({
  letter_text: optionalText(4000),
  proposed_last_day: optionalDate,
});

export const interviewSchema = z.object({
  // From <input type="datetime-local">, in Lagos time.
  interview_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose the date and time")
    .transform((v) => `${v}:00+01:00`),
  venue: optionalText(300),
});

export const reviewSchema = z.object({
  last_working_day: isoDate,
  note: optionalText(4000),
});

export const clearanceSchema = z.object({
  officer_ids: z.array(z.guid()).min(1, "Choose who will clear this employee"),
  note: optionalText(2000),
});

export const clearSchema = z.object({ note: optionalText(2000) });

export const exitQuestionSchema = z.object({
  text: z.string().trim().min(1, "Enter the question").max(1000, "Keep it under 1,000 characters"),
  sort_order: z.coerce.number("Enter a number").int("Enter a whole number").min(0, "Enter 0 or more").max(1000, "Enter up to 1000"),
});
