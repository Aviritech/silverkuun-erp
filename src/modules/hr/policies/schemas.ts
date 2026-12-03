import { z } from "zod";

export const policySchema = z.object({
  title: z.string().trim().min(1, "Enter the title").max(200, "Keep it under 200 characters"),
  content: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v)),
});
