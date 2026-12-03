/** As in the old HR system. Serious wrongdoing belongs in Speak up, which goes to Internal Audit. */
export const MESSAGE_CATEGORIES = {
  suggestion: "Suggestion",
  complaint: "Complaint",
  concern: "Concern",
  harassment: "Harassment",
  safety: "Safety",
  misconduct: "Fraud or misconduct",
  other: "Other",
} as const;
export type MessageCategory = keyof typeof MESSAGE_CATEGORIES;

export const MESSAGE_STATUSES = {
  new: { label: "New", tone: "amber", senderLabel: "Sent, not yet read" },
  in_review: { label: "In review", tone: "blue", senderLabel: "HR is looking into it" },
  resolved: { label: "Resolved", tone: "green", senderLabel: "Resolved" },
} as const;
export type MessageStatus = keyof typeof MESSAGE_STATUSES;

/** What the sender sees, given their reference and access code. */
export type SenderThread = {
  reference: string;
  subject: string;
  body: string;
  status: MessageStatus;
  received_on: string;
  replies: { from_sender: boolean; body: string; sent_on: string }[];
};
