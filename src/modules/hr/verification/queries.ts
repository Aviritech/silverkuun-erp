import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";

export type VerificationDay = {
  day: string;
  lookups: number;
  found: number;
  former: number;
  ambiguous: number;
  not_found: number;
  clients: number;
};

/** Daily counts of public staff verification lookups, for HR and internal audit. Empty for everyone else. */
export async function verificationSummary(days = 30): Promise<VerificationDay[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_verification_summary", { p_days: days });
  if (error) throw dbFailure(error);
  return (data ?? []) as VerificationDay[];
}
