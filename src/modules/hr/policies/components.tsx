"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Input, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";
import { POLICY_FILE_ACCEPT } from "./constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function NewPolicyForm({ action }: { action: Action }) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Add a policy" submitLabel="Add policy" variant="primary">
      {(e) => (
        <div className="grid gap-3">
          <Field label="Title" error={e.title}>
            <Input name="title" required maxLength={200} />
          </Field>
          <Field label="Policy text" error={e.content} hint="Write the policy here, attach the document, or both">
            <Textarea name="content" rows={8} />
          </Field>
          <Field label="Document" error={e.file} hint="PDF, Word, text or image, up to 10 MB">
            <Input name="file" type="file" accept={POLICY_FILE_ACCEPT} />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function EditPolicyForm({
  action,
  policy,
}: {
  action: Action;
  policy: { title: string; content: string | null; file_name: string | null; version: number };
}) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Edit" submitLabel="Save changes">
      {(e) => (
        <div className="grid gap-3">
          <Field label="Title" error={e.title}>
            <Input name="title" required maxLength={200} defaultValue={policy.title} />
          </Field>
          <Field label="Policy text" error={e.content}>
            <Textarea name="content" rows={10} defaultValue={policy.content ?? ""} />
          </Field>
          <Field
            label={policy.file_name ? "Replace the document" : "Document"}
            error={e.file}
            hint={policy.file_name ? `Now: ${policy.file_name}. Leave empty to keep it.` : "PDF, Word, text or image, up to 10 MB"}
          >
            <Input name="file" type="file" accept={POLICY_FILE_ACCEPT} />
          </Field>
          {policy.file_name && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="remove_file" className="h-4 w-4 rounded border-zinc-300" />
              Remove the attached document
            </label>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="reacknowledge" className="mt-0.5 h-4 w-4 rounded border-zinc-300" />
            <span>
              Everyone must acknowledge again
              <span className="block text-xs text-zinc-500">
                Moves the policy to version {policy.version + 1}. Leave it unticked for small corrections.
              </span>
            </span>
          </label>
        </div>
      )}
    </InlineForm>
  );
}
