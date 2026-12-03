import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .transform((v) => (v === "" ? null : v));

export const reportSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, "Choose the month"),
  title: optionalText(200),
  summary: optionalText(4000),
});

export const reviewSchema = z.object({
  comment: z.string().trim().min(1, "Write a comment").max(2000, "Keep it under 2,000 characters"),
});
