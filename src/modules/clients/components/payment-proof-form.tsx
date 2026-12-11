"use client";

import { InlineForm } from "@/components/inline-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { withStagedUploads } from "@/lib/uploads/client";
import { INFLOW_TYPES } from "@/modules/accounts/top-ups";
import { PAYMENT_METHODS } from "@/modules/administration/constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const today = () => new Date().toISOString().slice(0, 10);

/**
 * A member's payment receipt, for the Receipts Confirmation Accountant to confirm. With `clients` the sender picks which
 * client; with `memberId` it is for that member, and with `planId` for that plan too.
 */
export function PaymentProofForm({
  action,
  clients,
  memberId,
  planId,
  openLabel = "Upload payment receipt",
  variant = "primary",
}: {
  action: Action;
  clients?: { member_id: string; full_name: string; membership_no: string | null }[];
  memberId?: string;
  planId?: string;
  openLabel?: string;
  variant?: "primary" | "secondary";
}) {
  return (
    <InlineForm action={withStagedUploads(action)} openLabel={openLabel} submitLabel="Send for confirmation" variant={variant}>
      {(e) => (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {planId && <input type="hidden" name="member_plan_id" value={planId} />}
          {memberId ? (
            <input type="hidden" name="member_id" value={memberId} />
          ) : (
            <Field label="Client" error={e.member_id}>
              <Select name="member_id" required defaultValue="">
                <option value="">Choose a client</option>
                {(clients ?? []).map((c) => (
                  <option key={c.member_id} value={c.member_id}>
                    {c.full_name}
                    {c.membership_no ? ` (${c.membership_no})` : ""}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="What is it for?" error={e.inflow_type}>
            <Select name="inflow_type" required defaultValue="">
              <option value="">Choose</option>
              {Object.entries(INFLOW_TYPES).map(([v, t]) => (
                <option key={v} value={v}>
                  {t.label} ({t.hint.toLowerCase()})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount paid (₦)" error={e.amount}>
            <Input name="amount" type="number" min="0.01" step="0.01" required />
          </Field>
          <Field label="Date paid" error={e.paid_on}>
            <Input name="paid_on" type="date" max={today()} defaultValue={today()} required />
          </Field>
          <Field label="How it was paid" error={e.payment_method}>
            <Select name="payment_method" required defaultValue="bank_transfer">
              {Object.entries(PAYMENT_METHODS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Transaction reference (optional)" error={e.reference}>
            <Input name="reference" maxLength={120} />
          </Field>
          <Field label="Receipt (PDF, JPEG or PNG, up to 10 MB)" error={e.file}>
            <Input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Note for the confirming accountant (optional)" error={e.note}>
              <Textarea name="note" rows={1} maxLength={500} placeholder="e.g. For the Gold plan, paid at the Utako branch" />
            </Field>
          </div>
        </div>
      )}
    </InlineForm>
  );
}
