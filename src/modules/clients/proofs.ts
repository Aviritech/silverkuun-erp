import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import type { InflowType } from "@/modules/accounts/top-ups";
export { PROOF_STATUSES, type ProofStatus } from "./proof-constants";
import type { ProofStatus } from "./proof-constants";

/** A row from client_payment_proof_list(): a member's payment receipt sent to the Receipts Confirmation Accountant. */
export type PaymentProof = {
  id: string;
  proof_no: string;
  member_id: string;
  member_name: string;
  membership_no: string | null;
  member_status: string;
  branch_id: string;
  branch_name: string;
  member_plan_id: string | null;
  plan_name: string | null;
  amount: string;
  paid_on: string;
  payment_method: string;
  reference: string | null;
  inflow_type: InflowType;
  note: string | null;
  file_name: string;
  storage_path: string;
  mime_type: string;
  status: ProofStatus;
  submitted_by: string;
  submitted_by_name: string;
  submitted_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  inflow_no: string | null;
  inflow_status: string | null;
  receipt_no: string | null;
  receipt_status: string | null;
  plan_chosen_by_name: string | null;
  plan_chosen_at: string | null;
};

export const PROOF_BUCKET = "client-payment-proofs";

/** Receipts the signed-in person may see (their own, Accounts' and Operations' branches'), each with a short-lived link to its file. */
export async function listPaymentProofs(): Promise<(PaymentProof & { file_url: string | null })[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("client_payment_proof_list");
  if (error) throw dbFailure(error);
  const rows = (data ?? []) as PaymentProof[];
  if (rows.length === 0) return [];
  const { data: urls } = await supabase.storage.from(PROOF_BUCKET).createSignedUrls(
    rows.map((r) => r.storage_path),
    600,
  );
  const byPath = new Map((urls ?? []).map((u) => [u.path, u.signedUrl]));
  return rows.map((r) => ({ ...r, file_url: byPath.get(r.storage_path) ?? null }));
}
