"use client";

import { useState } from "react";
import { InlineForm } from "@/components/inline-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const ACCEPT = "application/pdf,image/jpeg,image/png";

function OfferFields({
  e,
  current,
}: {
  e: Record<string, string>;
  current: { start_date?: string; offer_message?: string | null; required_documents: string[] };
}) {
  return (
    <>
      <Field label="Start date" error={e.start_date}>
        <Input name="start_date" type="date" defaultValue={current.start_date} required />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Message to the new hire" error={e.offer_message} hint="Shown with the offer on their My HR page">
          <Textarea name="offer_message" rows={3} maxLength={4000} defaultValue={current.offer_message ?? ""} />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label="Documents they must upload" error={e.required_documents} hint="One per line">
          <Textarea name="required_documents" rows={6} defaultValue={current.required_documents.join("\n")} required />
        </Field>
      </div>
    </>
  );
}

export function StartOnboardingForm({
  action,
  people,
  defaultDocuments,
}: {
  action: Action;
  people: { id: string; label: string }[];
  defaultDocuments: string[];
}) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Start an onboarding" submitLabel="Start onboarding" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="New hire" error={e.employee_id} hint="Staff on probation without an onboarding in progress">
            <Select name="employee_id" defaultValue="" required>
              <option value="">Choose</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <OfferFields e={e} current={{ required_documents: defaultDocuments }} />
          <div className="sm:col-span-2">
            <Field label="Offer letter (PDF, JPEG or PNG, up to 10 MB)" error={e.file}>
              <Input name="file" type="file" accept={ACCEPT} required />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}

export function EditOnboardingForm({
  action,
  current,
}: {
  action: Action;
  current: { start_date: string; offer_message: string | null; required_documents: string[] };
}) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Edit offer" submitLabel="Save changes">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <OfferFields e={e} current={current} />
          <div className="sm:col-span-2">
            <Field label="Replace the offer letter" error={e.file} hint="Leave empty to keep the current letter">
              <Input name="file" type="file" accept={ACCEPT} />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}

export function FinishOnboardingForm({ action, complete }: { action: Action; complete: boolean }) {
  return (
    <InlineForm
      action={action}
      openLabel={complete ? "Complete onboarding" : "Cancel onboarding"}
      submitLabel={complete ? "Complete" : "Cancel onboarding"}
      variant={complete ? "primary" : "danger"}
    >
      {(e) => (
        <Field
          label="Note"
          error={e.note}
          hint={
            complete
              ? "Optional. The new hire stays on probation; confirm their appointment separately."
              : "Cancelling doesn't record an exit. If they won't be joining, record the exit on their employee record."
          }
        >
          <Textarea name="note" rows={2} maxLength={2000} />
        </Field>
      )}
    </InlineForm>
  );
}

export function RespondForm({ action, answered }: { action: Action; answered: boolean }) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel={answered ? "Change my answer" : "Respond to the offer"} submitLabel="Send" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="My answer" error={e.decision}>
            <Select name="decision" defaultValue="" required>
              <option value="">Choose</option>
              <option value="accept">I accept the offer</option>
              <option value="decline">I decline the offer</option>
            </Select>
          </Field>
          <Field label="Signed letter (PDF, JPEG or PNG)" error={e.file} hint="Sign the offer letter, or write your own acceptance or rejection letter">
            <Input name="file" type="file" accept={ACCEPT} required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Note to HR" error={e.note}>
              <Textarea name="note" rows={2} maxLength={2000} />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}

export function OnboardingDocumentForm({ action, names }: { action: Action; names: string[] }) {
  const [choice, setChoice] = useState(names[0] ?? "__other");
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Upload a document" submitLabel="Upload" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Document" error={e.document}>
            <Select name="document" value={choice} onChange={(ev) => setChoice(ev.target.value)} required>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              <option value="__other">Something else</option>
            </Select>
          </Field>
          {choice === "__other" ? (
            <Field label="What is it?" error={e.other_name}>
              <Input name="other_name" maxLength={200} required />
            </Field>
          ) : (
            <input type="hidden" name="other_name" value="" />
          )}
          <div className="sm:col-span-2">
            <Field label="File (PDF, JPEG or PNG, up to 10 MB)" error={e.file}>
              <Input name="file" type="file" accept={ACCEPT} required />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}
