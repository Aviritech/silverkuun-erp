import { z } from "zod";
import { MESSAGE_CATEGORIES, MESSAGE_STATUSES } from "./constants";

export const messageSchema = z.object({
  category: z.enum(Object.keys(MESSAGE_CATEGORIES) as [keyof typeof MESSAGE_CATEGORIES], "Choose what it is about"),
  subject: z.string().trim().min(3, "Write a short subject").max(200, "Keep the subject under 200 characters"),
  body: z.string().trim().min(10, "Write your message, at least 10 characters").max(4000, "Keep it under 4,000 characters"),
});

export const accessSchema = z.object({
  reference: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^HR-[0-9A-F]{8}$/, "A reference looks like HR-1A2B3C4D"),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9A-F]{4}-?[0-9A-F]{4}-?[0-9A-F]{4}$/, "An access code looks like 1A2B-3C4D-5E6F"),
});

export const replySchema = z.object({
  body: z.string().trim().min(1, "Write a reply").max(4000, "Keep it under 4,000 characters"),
});

export const statusSchema = z.object({
  status: z.enum(Object.keys(MESSAGE_STATUSES) as [keyof typeof MESSAGE_STATUSES], "Choose a status"),
});
