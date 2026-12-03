"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Input, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const today = () => new Date().toISOString().slice(0, 10);

export function ResignationForm({ action }: { action: Action }) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Resign" submitLabel="Submit resignation" variant="danger">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Resignation letter" error={e.letter_text} hint="Type your letter here, upload it below, or both">
              <Textarea name="letter_text" rows={8} maxLength={4000} />
            </Field>
          </div>
          <Field label="Upload a letter (PDF, JPEG or PNG)" error={e.file}>
            <Input name="file" type="file" accept="application/pdf,image/jpeg,image/png" />
          </Field>
          <Field label="Proposed last working day" error={e.proposed_last_day} hint="HR confirms the actual day">
            <Input name="proposed_last_day" type="date" min={today()} />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function QuestionnaireForm({ action, questions, openLabel }: { action: Action; questions: string[]; openLabel: string }) {
  return (
    <InlineForm action={action} openLabel={openLabel} submitLabel="Submit answers" variant="primary">
      {(e) => (
        <div className="space-y-3">
          <p className="text-xs text-zinc-500">Answer every question. Only HR reads your answers.</p>
          {questions.map((q, i) => (
            <Field key={i} label={`${i + 1}. ${q}`} error={e[`answer_${i}`]}>
              <Textarea name={`answer_${i}`} rows={2} maxLength={4000} required />
            </Field>
          ))}
        </div>
      )}
    </InlineForm>
  );
}

export function InterviewForm({ action, rescheduling }: { action: Action; rescheduling: boolean }) {
  return (
    <InlineForm action={action} openLabel={rescheduling ? "Reschedule exit interview" : "Schedule exit interview"} submitLabel="Schedule">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date and time (Lagos time)" error={e.interview_at}>
            <Input name="interview_at" type="datetime-local" required />
          </Field>
          <Field label="Where" error={e.venue} hint="A room, or a meeting link">
            <Input name="venue" maxLength={300} />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function ReviewForm({ action, defaultDay }: { action: Action; defaultDay: string | null }) {
  return (
    <InlineForm action={action} openLabel="Review and confirm last day" submitLabel="Save review" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Last working day" error={e.last_working_day}>
            <Input name="last_working_day" type="date" defaultValue={defaultDay ?? ""} required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Review note" error={e.note} hint="Only HR sees this note">
              <Textarea name="note" rows={3} maxLength={4000} />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}

export function ClearanceForm({
  action,
  people,
  chosen,
}: {
  action: Action;
  people: { id: string; label: string; group: string }[];
  chosen: string[];
}) {
  const groups = [...new Set(people.map((p) => p.group))];
  return (
    <InlineForm action={action} openLabel={chosen.length ? "Change clearance officers" : "Send to clearance"} submitLabel="Send to clearance" variant="primary">
      {(e) => (
        <div className="space-y-3">
          <fieldset>
            <legend className="text-sm font-medium text-zinc-800">Clearance officers</legend>
            <p className="text-xs text-zinc-500">Usually Accounts staff, who check for loans, advances and company property.</p>
            <div className="mt-2 max-h-72 space-y-3 overflow-y-auto">
              {groups.map((g) => (
                <div key={g}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{g}</p>
                  <div className="mt-1 grid gap-1 sm:grid-cols-2">
                    {people
                      .filter((p) => p.group === g)
                      .map((p) => (
                        <label key={p.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="officer_ids"
                            value={p.id}
                            defaultChecked={chosen.includes(p.id)}
                            className="h-4 w-4 rounded border-zinc-300"
                          />
                          {p.label}
                        </label>
                      ))}
                  </div>
                </div>
              ))}
            </div>
            {e.officer_ids && <span className="mt-1 block text-xs text-red-700">{e.officer_ids}</span>}
          </fieldset>
          <Field label="Note for the officers" error={e.note}>
            <Textarea name="note" rows={2} maxLength={2000} />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function ClearForm({ action }: { action: Action }) {
  return (
    <InlineForm action={action} openLabel="Clear this employee" submitLabel="Confirm cleared" variant="primary">
      {(e) => (
        <Field label="Note" error={e.note} hint="Anything outstanding you have settled, or that nothing is owed">
          <Textarea name="note" rows={2} maxLength={2000} />
        </Field>
      )}
    </InlineForm>
  );
}

export function ExitQuestionForm({
  action,
  current,
  defaultOrder,
  openLabel,
}: {
  action: Action;
  current?: { text: string; sort_order: number };
  defaultOrder?: number;
  openLabel: string;
}) {
  return (
    <InlineForm action={action} openLabel={openLabel} submitLabel="Save" variant={current ? "secondary" : "primary"}>
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label="Question" error={e.text}>
            <Textarea name="text" rows={2} maxLength={1000} defaultValue={current?.text ?? ""} required />
          </Field>
          <Field label="Order" error={e.sort_order}>
            <Input name="sort_order" type="number" min={0} max={1000} step={1} defaultValue={current?.sort_order ?? defaultOrder ?? 1} required />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}
