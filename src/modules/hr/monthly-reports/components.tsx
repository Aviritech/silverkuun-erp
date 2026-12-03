"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Input, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";
import { REPORT_FILE_ACCEPT } from "./constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** Hands in a report, or replaces one: pass `existing` to fix the month and keep the current document by default. */
export function ReportForm({
  action,
  maxMonth,
  existing,
}: {
  action: Action;
  maxMonth: string;
  existing?: { month: string; title: string | null; summary: string | null; file_name: string };
}) {
  return (
    <InlineForm
      action={withStagedUploads(action)}
      openLabel={existing ? "Replace" : "Submit a report"}
      submitLabel={existing ? "Submit again" : "Submit report"}
      variant={existing ? "secondary" : "primary"}
    >
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-3">
          {existing ? (
            <input type="hidden" name="month" value={existing.month} />
          ) : (
            <Field label="Month" error={e.month}>
              <Input name="month" type="month" max={maxMonth} defaultValue={maxMonth} required />
            </Field>
          )}
          <div className={existing ? "sm:col-span-3" : "sm:col-span-2"}>
            <Field label="Title" error={e.title}>
              <Input name="title" maxLength={200} defaultValue={existing?.title ?? ""} />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <Field label="Summary" error={e.summary} hint="The main points, in a few lines">
              <Textarea name="summary" rows={4} maxLength={4000} defaultValue={existing?.summary ?? ""} />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <Field
              label="Report document"
              error={e.file}
              hint={
                existing
                  ? `Now: ${existing.file_name}. Leave empty to keep it. Submitting again clears any review.`
                  : "PDF, Word, JPEG or PNG, up to 10 MB. If you already sent a report for this month, this replaces it."
              }
            >
              <Input name="file" type="file" accept={REPORT_FILE_ACCEPT} required={!existing} />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}

export function ReviewForm({ action, existing }: { action: Action; existing: string | null }) {
  return (
    <InlineForm action={action} openLabel={existing ? "Change comment" : "Review"} submitLabel="Save review" variant={existing ? "secondary" : "primary"}>
      {(e) => (
        <Field label="Comment" error={e.comment}>
          <Textarea name="comment" rows={3} maxLength={2000} defaultValue={existing ?? ""} required />
        </Field>
      )}
    </InlineForm>
  );
}
