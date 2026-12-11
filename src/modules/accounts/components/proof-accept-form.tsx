"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { INFLOW_TYPES, type InflowType } from "@/modules/accounts/top-ups";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** The Receipts Confirmation Accountant confirms a payment receipt: the account the money reached, what it is for, and the plan. */
export function ProofAcceptForm({
  action,
  banks,
  plans,
  inflowType,
  planId,
}: {
  action: Action;
  banks: { id: string; name: string }[];
  plans: { id: string; label: string }[];
  inflowType: InflowType;
  planId: string | null;
}) {
  return (
    <InlineForm action={action} openLabel="Confirm and credit" submitLabel="Confirm and credit the plan" variant="primary">
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Paid into" error={e.bank_account_id}>
            <Select name="bank_account_id" required defaultValue={banks.length === 1 ? banks[0].id : ""}>
              <option value="">Choose the account it reached</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="What is it for?" error={e.inflow_type}>
            <Select name="inflow_type" required defaultValue={inflowType}>
              {Object.entries(INFLOW_TYPES).map(([v, t]) => (
                <option key={v} value={v}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Plan" error={e.member_plan_id}>
            <Select name="member_plan_id" required defaultValue={planId ?? (plans.length === 1 ? plans[0].id : "")}>
              <option value="">Choose the plan</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Note (optional)" error={e.note}>
            <Textarea name="note" rows={1} maxLength={500} />
          </Field>
        </div>
      )}
    </InlineForm>
  );
}
