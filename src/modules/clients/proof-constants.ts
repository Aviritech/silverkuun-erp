export type ProofStatus = "submitted" | "accepted" | "rejected" | "withdrawn";

export const PROOF_STATUSES: Record<ProofStatus, { label: string; tone: "amber" | "green" | "red" | "gray" }> = {
  submitted: { label: "Waiting for confirmation", tone: "amber" },
  accepted: { label: "Confirmed", tone: "green" },
  rejected: { label: "Rejected", tone: "red" },
  withdrawn: { label: "Withdrawn", tone: "gray" },
};

export const PROOF_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;
