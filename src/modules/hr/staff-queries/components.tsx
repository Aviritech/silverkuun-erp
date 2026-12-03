"use client";

import { useState } from "react";
import { InlineForm } from "@/components/inline-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";
import { currentMonthInput } from "./constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
type Option = { id: string; label: string };
type TypeOption = { id: string; name: string; deducts_pay: boolean; default_deduction_amount: string | null };

const today = () => new Date().toISOString().slice(0, 10);

/** A multi-select of people, for supervisors, committee members and witnesses. */
export function PeoplePicker({ name, people, selected = [], hint }: { name: string; people: Option[]; selected?: string[]; hint?: string }) {
  return (
    <>
      <select
        name={name}
        multiple
        defaultValue={selected}
        size={Math.min(8, Math.max(4, people.length))}
        className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-ink focus:ring-2 focus:ring-brand-200"
      >
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
      <span className="mt-1 block text-xs text-zinc-500">{hint ?? "Hold Ctrl (or Cmd) to choose more than one."}</span>
    </>
  );
}

export function IssueQueryForm({ action, people, types }: { action: Action; people: Option[]; types: TypeOption[] }) {
  const [typeId, setTypeId] = useState("");
  const type = types.find((t) => t.id === typeId);
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Issue a query" submitLabel="Issue query" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Employee" error={e.employee_id}>
            <Select name="employee_id" defaultValue="" required>
              <option value="">Choose</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Type" error={e.query_type_id}>
            <Select name="query_type_id" value={typeId} onChange={(ev) => setTypeId(ev.target.value)} required>
              <option value="">Choose</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.deducts_pay ? " (deducts pay)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Subject" error={e.subject} hint="Blank: the type's name">
            <Input name="subject" maxLength={200} />
          </Field>
          <Field label="Respond by" error={e.response_due_on}>
            <Input name="response_due_on" type="date" min={today()} />
          </Field>
          {type?.deducts_pay && (
            <>
              <Field
                label="Deduction (₦)"
                error={e.deduction_amount}
                hint={type.default_deduction_amount ? `Blank: the usual ${Number(type.default_deduction_amount).toLocaleString("en-NG")}. 0: no deduction.` : "Blank or 0: no deduction"}
              >
                <Input name="deduction_amount" type="number" min={0} step="0.01" />
              </Field>
              <Field label="From the pay for" error={e.deduction_month} hint="Taken only once the query is closed">
                <Input name="deduction_month" type="month" defaultValue={currentMonthInput()} />
              </Field>
            </>
          )}
          <div className="sm:col-span-2">
            <Field label="Details" error={e.details}>
              <Textarea name="details" rows={4} maxLength={4000} />
            </Field>
          </div>
          <Field label="Supervisors who can follow it" error={e.supervisor_ids}>
            <PeoplePicker name="supervisor_ids" people={people} hint="Optional. Hold Ctrl (or Cmd) to choose more than one." />
          </Field>
          <Field label="Query letter (PDF, JPEG or PNG, up to 10 MB)" error={e.file}>
            <Input name="file" type="file" accept="application/pdf,image/jpeg,image/png" />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function SupervisorsForm({ action, people, selected }: { action: Action; people: Option[]; selected: string[] }) {
  return (
    <InlineForm action={action} openLabel="Change supervisors" submitLabel="Save supervisors">
      {(e) => (
        <Field label="Supervisors" error={e.supervisor_ids}>
          <PeoplePicker name="supervisor_ids" people={people} selected={selected} />
        </Field>
      )}
    </InlineForm>
  );
}

export function CloseQueryForm({
  action,
  deductsPay,
  amount,
  month,
}: {
  action: Action;
  deductsPay: boolean;
  amount: string | null;
  month: string | null;
}) {
  return (
    <InlineForm action={action} openLabel="Close with outcome" submitLabel="Close query" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Outcome" error={e.outcome}>
              <Textarea name="outcome" rows={3} maxLength={2000} required />
            </Field>
          </div>
          {deductsPay && (
            <>
              <Field label="Deduction (₦)" error={e.deduction_amount} hint="0 drops the deduction">
                <Input name="deduction_amount" type="number" min={0} step="0.01" defaultValue={amount ? Number(amount) : ""} />
              </Field>
              <Field label="From the pay for" error={e.deduction_month}>
                <Input name="deduction_month" type="month" defaultValue={(month ?? "").slice(0, 7) || currentMonthInput()} />
              </Field>
            </>
          )}
        </div>
      )}
    </InlineForm>
  );
}

export function DeductionForm({ action, amount, month }: { action: Action; amount: string | null; month: string | null }) {
  return (
    <InlineForm action={action} openLabel="Change deduction" submitLabel="Save deduction">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Deduction (₦)" error={e.deduction_amount} hint="0 drops the deduction">
            <Input name="deduction_amount" type="number" min={0} step="0.01" defaultValue={amount ? Number(amount) : 0} required />
          </Field>
          <Field label="From the pay for" error={e.deduction_month}>
            <Input name="deduction_month" type="month" defaultValue={(month ?? "").slice(0, 7) || currentMonthInput()} />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function RespondForm({ action, existing }: { action: Action; existing: string | null }) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel={existing ? "Change my response" : "Respond"} submitLabel="Send response" variant="primary">
      {(e) => (
        <div className="grid gap-3">
          <Field label="Your response" error={e.response}>
            <Textarea name="response" rows={5} maxLength={4000} defaultValue={existing ?? ""} />
          </Field>
          <Field label="Attach a document (optional; PDF, JPEG or PNG, up to 10 MB)" error={e.file}>
            <Input name="file" type="file" accept="application/pdf,image/jpeg,image/png" />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}

export function QueryTypeForm({
  action,
  existing,
}: {
  action: Action;
  existing?: { name: string; description: string | null; deducts_pay: boolean; default_deduction_amount: string | null };
}) {
  return (
    <InlineForm action={action} openLabel={existing ? "Edit" : "Add a query type"} submitLabel="Save" variant={existing ? "secondary" : "primary"}>
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" error={e.name}>
            <Input name="name" maxLength={100} defaultValue={existing?.name} required />
          </Field>
          <Field label="Usual deduction (₦)" error={e.default_deduction_amount} hint="Only for types that deduct pay">
            <Input
              name="default_deduction_amount"
              type="number"
              min={0}
              step="0.01"
              defaultValue={existing?.default_deduction_amount ? Number(existing.default_deduction_amount) : ""}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Description" error={e.description}>
              <Input name="description" maxLength={500} defaultValue={existing?.description ?? ""} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="deducts_pay" defaultChecked={existing?.deducts_pay} className="h-4 w-4 rounded border-zinc-300" />
            Deducts pay
          </label>
        </div>
      )}
    </InlineForm>
  );
}
