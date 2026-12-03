"use server";

import { headers } from "next/headers";
import { serviceClient } from "@/lib/supabase/admin";
import type { VerifyResult, VerifyState } from "./types";

type Row = {
  outcome: VerifyResult["outcome"];
  full_name: string | null;
  job_title: string | null;
  department: string | null;
  branch: string | null;
  masked_email: string | null;
  masked_phone: string | null;
};

/** The visitor's IP as the hosting proxy reports it. Only the database's salted hash of it is kept. */
async function clientKey(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 64) || h.get("x-real-ip")?.trim().slice(0, 64) || "unknown";
}

/**
 * The public staff verification lookup. Anyone can call it (the page has no login), so every rule lives in
 * public.verify_staff, which only the service role may run: exact matches, masking, and 10 lookups a minute.
 */
export async function verifyStaff(_prev: VerifyState, formData: FormData): Promise<VerifyState> {
  const query = String(formData.get("query") ?? "").trim().slice(0, 200);
  if (!query) return { query, error: "Enter a work email, phone number or full name." };

  const { data, error } = await serviceClient().rpc("verify_staff", { p_query: query, p_client_key: await clientKey() });
  if (error) {
    // Our own messages (too many searches, empty query) are written for the visitor; anything else is not.
    if (error.code === "P0002" || error.code === "23514") {
      return { query, error: error.message.charAt(0).toUpperCase() + error.message.slice(1) + "." };
    }
    console.error("Staff verification failed", { code: error.code, message: error.message });
    return { query, error: "Something went wrong. Please try again in a moment." };
  }

  const row = ((data ?? []) as Row[])[0];
  if (!row) return { query, result: { outcome: "not_found" } };
  switch (row.outcome) {
    case "found":
      return {
        query,
        result: {
          outcome: "found",
          fullName: row.full_name ?? "",
          jobTitle: row.job_title ?? "",
          department: row.department ?? "",
          branch: row.branch ?? "",
          maskedEmail: row.masked_email,
          maskedPhone: row.masked_phone,
        },
      };
    case "former":
      return { query, result: { outcome: "former", fullName: row.full_name ?? "" } };
    case "ambiguous":
      return { query, result: { outcome: "ambiguous" } };
    default:
      return { query, result: { outcome: "not_found" } };
  }
}
