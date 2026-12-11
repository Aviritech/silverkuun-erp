"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Select } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { INFLOW_TYPES, type InflowType } from "@/modules/accounts/top-ups";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** The Operations officer chooses which of the member's plans a payment receipt goes to, and what the money is for. */
export function ReceiptPlanForm({
  action,
  plans,
  planId,
  inflowType,
}: {
  action: Action;
  plans: { id: string; label: string }[];
  planId: string | null;
  inflowType: InflowType;
}) {
  const label = planId ? "Change plan" : "Choose plan";
  return (
    <InlineForm action={action} openLabel={label} submitLabel="Save and send for confirmation" variant={planId ? "secondary" : "primary"}>
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2">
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
          <Field label="What is it for?" error={e.inflow_type}>
            <Select name="inflow_type" required defaultValue={inflowType}>
              {Object.entries(INFLOW_TYPES).map(([v, t]) => (
                <option key={v} value={v}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
    </InlineForm>
  );
}
