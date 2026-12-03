/** What a policy document may be. The storage bucket accepts files up to 20 MB, but uploads go through the 10 MB staging bucket. */
export const POLICY_FILE_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "image/jpeg",
  "image/png",
] as const;

export const POLICY_FILE_ACCEPT = ".pdf,.doc,.docx,.txt,.jpg,.jpeg,.png";

export const MAX_POLICY_BYTES = 10 * 1024 * 1024;

export const POLICY_BUCKET = "hr-policies";
