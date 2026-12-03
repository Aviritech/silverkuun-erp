/** What the public verification page shows. Never more than verify_staff returns. */
export type VerifyResult =
  | {
      outcome: "found";
      fullName: string;
      jobTitle: string;
      department: string;
      branch: string;
      maskedEmail: string | null;
      maskedPhone: string | null;
    }
  | { outcome: "former"; fullName: string }
  | { outcome: "ambiguous" }
  | { outcome: "not_found" };

export type VerifyState = { query?: string; result?: VerifyResult; error?: string };
