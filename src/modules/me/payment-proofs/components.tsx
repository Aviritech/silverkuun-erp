"use client";

import { useEffect, useState, useTransition } from "react";
import { InlineForm } from "@/components/inline-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";
import type { Officer } from "./constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const today = () => new Date().toISOString().slice(0, 10);

/** Department first, then the officer: the list of people comes from the server for the chosen department. */
function OfficerPicker({
  departments,
  defaultDepartment,
  loadOfficers,
  errors,
}: {
  departments: { code: string; name: string }[];
  defaultDepartment: string;
  loadOfficers: (department: string) => Promise<Officer[]>;
  errors: Record<string, string>;
}) {
  const initial = departments.some((d) => d.code === defaultDepartment) ? defaultDepartment : "";
  const [officers, setOfficers] = useState<Officer[] | null>(null);
  const [loading, start] = useTransition();

  // Load the usual department's officers when the form opens.
  useEffect(() => {
    if (initial) start(async () => setOfficers(await loadOfficers(initial)));
  }, [initial, loadOfficers]);

  function choose(department: string) {
    setOfficers(null);
    if (department) start(async () => setOfficers(await loadOfficers(department)));
  }

  return (
    <>
      <Field label="Department" error={errors.department_code}>
        <Select name="department_code" defaultValue={initial} required onChange={(e) => choose(e.target.value)}>
          <option value="">Choose</option>
          {departments.map((d) => (
            <option key={d.code} value={d.code}>
              {d.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Account officer" error={errors.officer_id} hint={loading ? "Loading…" : undefined}>
        <Select name="officer_id" defaultValue="" required disabled={!officers || loading}>
          <option value="">{officers && officers.length === 0 ? "Nobody in this department" : "Choose"}</option>
          {(officers ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.full_name}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}

export function PaymentProofForm({
  action,
  departments,
  loadOfficers,
}: {
  action: Action;
  departments: { code: string; name: string }[];
  loadOfficers: (department: string) => Promise<Officer[]>;
}) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel="Send proof of payment" submitLabel="Send" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <OfficerPicker departments={departments} defaultDepartment="accounts" loadOfficers={loadOfficers} errors={e} />
          <Field label="Amount paid (₦)" error={e.amount}>
            <Input name="amount" type="number" min={0.01} step="0.01" />
          </Field>
          <Field label="Payment date" error={e.payment_date}>
            <Input name="payment_date" type="date" max={today()} />
          </Field>
          <Field label="Reference" error={e.reference} hint="The transfer or teller reference">
            <Input name="reference" maxLength={150} />
          </Field>
          <Field label="Receipt" error={e.file} hint="PDF, JPEG or PNG, up to 10 MB">
            <Input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="What it was for" error={e.description}>
              <Textarea name="description" rows={2} maxLength={2000} />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}

export function AnswerForm({ action, confirm }: { action: Action; confirm: boolean }) {
  return (
    <InlineForm
      action={action}
      openLabel={confirm ? "Confirm received" : "Keep pending with a note"}
      submitLabel={confirm ? "Confirm" : "Save note"}
      variant={confirm ? "primary" : "secondary"}
    >
      {(e) => (
        <Field
          label={confirm ? "Note for the sender (optional)" : "Note for the sender"}
          error={e.note}
          hint={confirm ? "Once confirmed, it can't be undone." : "For example: not in the account yet"}
        >
          <Textarea name="note" rows={2} maxLength={2000} required={!confirm} />
        </Field>
      )}
    </InlineForm>
  );
}
