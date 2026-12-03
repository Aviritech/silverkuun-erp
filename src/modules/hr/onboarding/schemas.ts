import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max.toLocaleString("en-GB")} characters`)
    .transform((v) => (v === "" ? null : v));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");

/** One document per line; blank lines dropped. */
const documentList = z
  .string()
  .transform((v) =>
    v
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().max(200, "Keep each document name under 200 characters")).min(1, "List at least one document"));

export const startOnboardingSchema = z.object({
  employee_id: z.guid("Choose the new hire"),
  start_date: isoDate,
  offer_message: optionalText(4000),
  required_documents: documentList,
});

export const updateOnboardingSchema = startOnboardingSchema.omit({ employee_id: true });

export const finishSchema = z.object({ note: optionalText(2000) });

export const respondSchema = z.object({
  decision: z.enum(["accept", "decline"], "Say whether you accept or decline"),
  note: optionalText(2000),
});

export const onboardingDocumentSchema = z
  .object({
    document: z.string().trim().min(1, "Choose the document"),
    other_name: z.string().trim().max(200, "Keep it under 200 characters"),
  })
  .refine((v) => v.document !== "__other" || v.other_name.length > 0, { path: ["other_name"], message: "Say what the document is" })
  .transform((v) => ({ label: v.document === "__other" ? v.other_name : v.document }));
