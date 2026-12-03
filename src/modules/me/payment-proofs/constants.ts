export const PROOF_BUCKET = "payment-proofs";

export const PROOF_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export const MAX_PROOF_BYTES = 10 * 1024 * 1024;

export const PROOF_STATUSES = {
  pending: { label: "Pending", tone: "amber" },
  confirmed: { label: "Confirmed", tone: "green" },
} as const;
export type ProofStatus = keyof typeof PROOF_STATUSES;

export type Officer = { id: string; full_name: string; department_code: string };
