"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";
import { DOCUMENT_CATEGORIES, LIBRARY_ACCEPT } from "./constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export type DetailsDefaults = {
  title?: string;
  description?: string | null;
  tags?: string[];
  category?: string;
  share_with?: string;
  branch_id?: string | null;
};

function DetailsFields({
  errors,
  audiences,
  branches,
  defaults = {},
}: {
  errors: Record<string, string>;
  audiences: { permission: string; label: string }[];
  branches: { id: string; name: string }[];
  defaults?: DetailsDefaults;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Title" error={errors.title}>
          <Input name="title" required maxLength={200} defaultValue={defaults.title} />
        </Field>
      </div>
      <Field label="Kind of document" error={errors.category}>
        <Select name="category" defaultValue={defaults.category ?? "general"}>
          {Object.entries(DOCUMENT_CATEGORIES).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Who can see it" error={errors.share_with} hint="Only groups you belong to are listed">
        <Select name="share_with" defaultValue={defaults.share_with ?? audiences[0]?.permission ?? "everyone"} required>
          {audiences.map((a) => (
            <option key={a.permission} value={a.permission}>
              Everyone in {a.label}
            </option>
          ))}
          <option value="everyone">All staff</option>
          <option value="private">Only me</option>
        </Select>
      </Field>
      <Field label="Branch" error={errors.branch_id} hint="Choose a branch to share it with that branch only">
        <Select name="branch_id" defaultValue={defaults.branch_id ?? ""}>
          <option value="">Every branch</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Tags" error={errors.tags} hint="Separate with commas, e.g. board, 2026, rates">
        <Input name="tags" maxLength={800} defaultValue={defaults.tags?.join(", ")} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Description" error={errors.description}>
          <Textarea name="description" rows={2} maxLength={2000} defaultValue={defaults.description ?? ""} />
        </Field>
      </div>
    </div>
  );
}

export function UploadDocumentForm({
  action,
  audiences,
  branches,
}: {
  action: Action;
  audiences: { permission: string; label: string }[];
  branches: { id: string; name: string }[];
}) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Upload a document" submitLabel="Upload" variant="primary">
      {(e) => (
        <div className="space-y-3">
          <Field
            label="File"
            error={e.file}
            hint="PDF, Word, Excel, CSV, text, JPEG or PNG, up to 10 MB. The words inside PDFs, Word and Excel files become searchable."
          >
            <Input name="file" type="file" accept={LIBRARY_ACCEPT} required />
          </Field>
          <DetailsFields errors={e} audiences={audiences} branches={branches} />
        </div>
      )}
    </InlineForm>
  );
}

export function EditDocumentForm({
  action,
  audiences,
  branches,
  defaults,
}: {
  action: Action;
  audiences: { permission: string; label: string }[];
  branches: { id: string; name: string }[];
  defaults: DetailsDefaults;
}) {
  return (
    <InlineForm action={action} openLabel="Edit details" submitLabel="Save">
      {(e) => <DetailsFields errors={e} audiences={audiences} branches={branches} defaults={defaults} />}
    </InlineForm>
  );
}
