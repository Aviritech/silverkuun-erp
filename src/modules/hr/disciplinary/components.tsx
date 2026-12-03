"use client";

import { useState } from "react";
import { InlineForm } from "@/components/inline-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { PeoplePicker } from "../staff-queries/components";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
type Option = { id: string; label: string };
type QueryOption = { id: string; employee_id: string; label: string };

function CaseFields({
  e,
  people,
  existing,
  exclude,
}: {
  e: Record<string, string>;
  people: Option[];
  existing?: { title: string; description: string | null; hearing_at: string; venue: string | null; member_ids: string[]; witness_ids: string[] };
  exclude?: string;
}) {
  const choices = exclude ? people.filter((p) => p.id !== exclude) : people;
  return (
    <>
      <div className="sm:col-span-2">
        <Field label="Title" error={e.title}>
          <Input name="title" maxLength={200} defaultValue={existing?.title} required />
        </Field>
      </div>
      <Field label="Hearing (Lagos time)" error={e.hearing_at} hint="Blank if not set yet">
        <Input name="hearing_at" type="datetime-local" defaultValue={existing?.hearing_at} />
      </Field>
      <Field label="Venue" error={e.venue}>
        <Input name="venue" maxLength={300} defaultValue={existing?.venue ?? ""} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Description" error={e.description}>
          <Textarea name="description" rows={3} maxLength={4000} defaultValue={existing?.description ?? ""} />
        </Field>
      </div>
      <Field label="Disciplinary committee" error={e.member_ids}>
        <PeoplePicker name="member_ids" people={choices} selected={existing?.member_ids} hint="At least one. Hold Ctrl (or Cmd) to choose more." />
      </Field>
      <Field label="Witnesses" error={e.witness_ids}>
        <PeoplePicker name="witness_ids" people={choices} selected={existing?.witness_ids} hint="Optional. Hold Ctrl (or Cmd) to choose more." />
      </Field>
    </>
  );
}

export function NewCaseForm({ action, employees, people, queries }: { action: Action; employees: Option[]; people: Option[]; queries: QueryOption[] }) {
  const [employeeId, setEmployeeId] = useState("");
  const theirQueries = queries.filter((q) => q.employee_id === employeeId);
  return (
    <InlineForm action={action} openLabel="Open a case" submitLabel="Open case" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Employee the case is about" error={e.employee_id}>
            <Select name="employee_id" value={employeeId} onChange={(ev) => setEmployeeId(ev.target.value)} required>
              <option value="">Choose</option>
              {employees.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Related query" error={e.staff_query_id} hint="Optional">
            <Select name="staff_query_id" defaultValue="" disabled={theirQueries.length === 0}>
              <option value="">None</option>
              {theirQueries.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.label}
                </option>
              ))}
            </Select>
          </Field>
          <CaseFields e={e} people={people} exclude={employeeId} />
        </div>
      )}
    </InlineForm>
  );
}

export function EditCaseForm({
  action,
  people,
  existing,
  exclude,
}: {
  action: Action;
  people: Option[];
  existing: { title: string; description: string | null; hearing_at: string; venue: string | null; member_ids: string[]; witness_ids: string[] };
  exclude: string;
}) {
  return (
    <InlineForm action={action} openLabel="Edit case" submitLabel="Save changes">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <p className="text-xs text-zinc-500 sm:col-span-2">Changing the hearing time or venue asks everyone invited to accept again.</p>
          <CaseFields e={e} people={people} existing={existing} exclude={exclude} />
        </div>
      )}
    </InlineForm>
  );
}

export function ConcludeForm({ action }: { action: Action }) {
  return (
    <InlineForm action={action} openLabel="Conclude case" submitLabel="Conclude" variant="primary">
      {(e) => (
        <div className="grid gap-3">
          <Field label="Outcome" error={e.outcome} hint="Short, e.g. Written warning, Suspension, Cleared">
            <Input name="outcome" maxLength={150} />
          </Field>
          <Field label="Conclusion" error={e.conclusion}>
            <Textarea name="conclusion" rows={4} maxLength={4000} required />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function RecommendationForm({ action }: { action: Action }) {
  return (
    <InlineForm action={action} openLabel="Add recommendation" submitLabel="Add">
      {(e) => (
        <Field label="Recommendation" error={e.recommendation} hint="Seen only by HR and the committee">
          <Textarea name="recommendation" rows={3} maxLength={4000} required />
        </Field>
      )}
    </InlineForm>
  );
}

export function AnswerForm({ action, accept }: { action: Action; accept: boolean }) {
  return (
    <InlineForm action={action} openLabel={accept ? "Accept" : "Decline"} submitLabel={accept ? "Accept invitation" : "Decline invitation"} variant={accept ? "primary" : "secondary"}>
      {(e) => (
        <Field label="Note (optional)" error={e.note} hint={accept ? undefined : "Say why, so HR can rearrange"}>
          <Input name="note" maxLength={500} />
        </Field>
      )}
    </InlineForm>
  );
}
