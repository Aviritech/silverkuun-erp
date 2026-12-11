import { ActionButton } from "@/components/action-button";
import { Badge, EmptyState } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { INFLOW_TYPES } from "@/modules/accounts/top-ups";
import { PAYMENT_METHODS } from "@/modules/administration/constants";
import { withdrawPaymentProof } from "@/modules/clients/actions";
import { PROOF_STATUSES } from "@/modules/clients/proof-constants";
import type { PaymentProof } from "@/modules/clients/proofs";

const method = (m: string) => PAYMENT_METHODS[m as keyof typeof PAYMENT_METHODS] ?? m;

const INFLOW_STAGE: Record<string, string> = {
  with_branch: "Accounts sent it to the branch to log on the plan",
  logged: "Logged on the client's plan",
  returned: "The branch sent it back to Accounts",
  cancelled: "Accounts cancelled the inflow",
};

/** Payment receipts sent for confirmation, newest first, with where each one is. */
export function PaymentProofList({ proofs, showClient = true }: { proofs: (PaymentProof & { file_url: string | null })[]; showClient?: boolean }) {
  if (proofs.length === 0) return <EmptyState>No payment receipts sent yet.</EmptyState>;
  return (
    <ul className="divide-y divide-zinc-100 text-sm">
      {proofs.map((p) => {
        const status = PROOF_STATUSES[p.status];
        return (
          <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium">
                <span className="font-mono text-xs">{p.proof_no}</span> · {formatMoney(p.amount)} · {INFLOW_TYPES[p.inflow_type].label}
                {showClient && <span className="font-normal text-zinc-600"> · {p.member_name}</span>}
              </p>
              <p className="text-xs text-zinc-500">
                Paid {formatDate(p.paid_on)} by {method(p.payment_method).toLowerCase()}
                {p.reference && <span className="font-mono"> · {p.reference}</span>} · sent {formatDateTime(p.submitted_at)} ·{" "}
                {p.file_url ? (
                  <a href={p.file_url} target="_blank" rel="noreferrer" className="underline">
                    {p.file_name}
                  </a>
                ) : (
                  p.file_name
                )}
              </p>
              {p.status === "rejected" && (
                <p className="mt-1 text-xs text-red-700">
                  {p.decided_by_name}: {p.decision_note}
                </p>
              )}
              {p.status === "submitted" && (
                <p className="mt-1 text-xs text-zinc-600">
                  {p.member_plan_id
                    ? `Plan ${p.plan_name ?? ""} chosen by Operations · waiting for the Receipts Confirmation Accountant`
                    : "With the branch's Operations officer to choose the plan"}
                </p>
              )}
              {p.status === "accepted" && p.receipt_no && (
                <p className="mt-1 text-xs text-emerald-700">
                  Confirmed by {p.decided_by_name} · receipt {p.receipt_no} {p.receipt_status === "posted" ? "credited to the plan" : `(${p.receipt_status})`}
                  {p.plan_name && <> · {p.plan_name}</>}
                </p>
              )}
              {p.status === "accepted" && p.inflow_no && (
                <p className="mt-1 text-xs text-emerald-700">
                  Inflow {p.inflow_no}: {INFLOW_STAGE[p.inflow_status ?? ""] ?? p.inflow_status}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={status.tone}>{status.label}</Badge>
              {p.status === "submitted" && (
                <ActionButton
                  action={withdrawPaymentProof.bind(null, p.id)}
                  label="Withdraw"
                  variant="secondary"
                  confirm={`Withdraw ${p.proof_no}? It won't be confirmed.`}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
