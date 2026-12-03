import type { DocumentType } from "../constants";

export const ONBOARDING_STATUSES = {
  invited: { label: "Waiting for the new hire", tone: "blue" },
  offer_accepted: { label: "Offer accepted", tone: "green" },
  offer_declined: { label: "Offer declined", tone: "red" },
  completed: { label: "Completed", tone: "gray" },
  cancelled: { label: "Cancelled", tone: "gray" },
} as const;
export type OnboardingStatus = keyof typeof ONBOARDING_STATUSES;

export const OPEN_ONBOARDING: OnboardingStatus[] = ["invited", "offer_accepted", "offer_declined"];

export const DEFAULT_REQUIRED_DOCUMENTS = [
  "Passport photograph",
  "Means of identification",
  "Educational certificates",
  "Guarantor form",
  "Medical report",
  "Bank details",
];

/** Where a document the new hire uploads goes in the employee file's document types; anything else is "other". */
const TYPE_BY_NAME: Record<string, DocumentType> = {
  "passport photograph": "passport_photo",
  "passport photo": "passport_photo",
  "means of identification": "id_document",
  identification: "id_document",
  "educational certificates": "certificate",
  certificates: "certificate",
  "guarantor form": "guarantor_form",
  "medical report": "medical_report",
  cv: "cv",
  "reference letter": "reference_letter",
};

export function documentTypeFor(name: string): DocumentType {
  return TYPE_BY_NAME[name.trim().toLowerCase()] ?? "other";
}

/** Whether a document on the file answers a document HR asked for: same label, or the same type name. */
export function answers(required: string, doc: { label: string | null; document_type: DocumentType }, typeLabel: string): boolean {
  const want = required.trim().toLowerCase();
  return (doc.label ?? "").trim().toLowerCase() === want || typeLabel.toLowerCase() === want;
}
