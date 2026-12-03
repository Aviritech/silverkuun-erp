import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { createClient } from "@/lib/supabase/server";
import { staffNames } from "@/modules/hr/performance/queries";
import { PROOF_BUCKET, type ProofStatus } from "./constants";

export type PaymentProof = {
  id: string;
  sender_id: string;
  officer_id: string;
  department_code: string;
  branch_id: string | null;
  amount: string | null;
  payment_date: string | null;
  reference: string | null;
  description: string | null;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  status: ProofStatus;
  officer_note: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type PaymentProofView = PaymentProof & { url?: string; sender_name: string; officer_name: string };

/**
 * Every proof the signed-in staff member can see: ones they sent, ones sent to them, and (for Accounts staff with
 * accounts.read) the ones addressed to officers in their branches. Newest first, with names and download links.
 */
export async function listPaymentProofs(): Promise<PaymentProofView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("payment_proofs").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) throw dbFailure(error);
  const proofs = data as PaymentProof[];
  if (proofs.length === 0) return [];

  const [names, signed] = await Promise.all([
    staffNames(proofs.flatMap((p) => [p.sender_id, p.officer_id])),
    supabase.storage.from(PROOF_BUCKET).createSignedUrls(proofs.map((p) => p.storage_path), 300),
  ]);
  const urls = new Map((signed.data ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl as string]));
  return proofs.map((p) => ({
    ...p,
    url: urls.get(p.storage_path),
    sender_name: names.get(p.sender_id) ?? "Unknown",
    officer_name: names.get(p.officer_id) ?? "Unknown",
  }));
}
