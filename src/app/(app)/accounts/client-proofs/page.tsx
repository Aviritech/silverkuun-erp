import { StatCard, StatGrid } from "@/components/dashboard";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule, requirePermission } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { formatDate, formatDateTime, formatMoney, formatMoneyShort } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { acceptClientProof, rejectClientProof } from "@/modules/accounts/actions";
import { ProofAcceptForm } from "@/modules/accounts/components/proof-accept-form";
import { ReasonForm } from "@/modules/accounts/components/reason-form";
import { accountsModule } from "@/modules/accounts/module";
import { listBankAccounts } from "@/modules/accounts/queries";
import { INFLOW_TYPES } from "@/modules/accounts/top-ups";
import { PAYMENT_METHODS } from "@/modules/administration/constants";
import { PROOF_STATUSES } from "@/modules/clients/proof-constants";
import { listPaymentProofs } from "@/modules/clients/proofs";

const method = (m: string) => PAYMENT_METHODS[m as keyof typeof PAYMENT_METHODS] ?? m;

type PlanRow = { id: string; member_id: string; status: string; start_date: string; plan_types: { name: string } | null };

/** Payment proofs staff sent for their clients: Accounts checks each against the bank and accepts or rejects it. */
export default async function ClientProofsPage() {
  await requireModule(accountsModule);
  const staff = await requirePermission("accounts.receipts.record");
  const [proofs, banks, org] = await Promise.all([listPaymentProofs(), listBankAccounts(), listOrg()]);
  const branchIds = new Set(org.branches.filter((b) => staff.permissions.hasForBranch("accounts.receipts.record", b)).map((b) => b.id));
  const mine = proofs.filter((p) => branchIds.has(p.branch_id));
  const waiting = mine.filter((p) => p.status === "submitted");
  const decided = mine.filter((p) => p.status === "accepted" || p.status === "rejected").slice(0, 40);

  const supabase = await createClient();
  const memberIds = [...new Set(waiting.map((p) => p.member_id))];
  const { data: planData, error } = memberIds.length
    ? await supabase.from("member_plans").select("id, member_id, status, start_date, plan_types(name)").in("member_id", memberIds).eq("status", "active")
    : { data: [], error: null };
  if (error) throw dbFailure(error);
  const plans = (planData ?? []) as unknown as PlanRow[];
  const sum = waiting.reduce((s, p) => s + Number(p.amount), 0);

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Member receipts"
        title="Client payment proofs"
        description="Staff send proof of payments their clients made. Check each against the bank statement. Accepting it records a member inflow and sends it to the client's branch, where Operations logs it on the plan; the Branch Manager verifies it and it comes back to you in Savings pay-ins to post. If the money isn't there or the proof is wrong, reject it with the reason and the sender sees it."
      />
      <StatGrid>
        <StatCard label="Waiting for you" icon="clock" tone={waiting.length ? "bad" : "neutral"} value={waiting.length} hint={`${formatMoneyShort(sum)} to check`} />
        <StatCard label="Accepted" icon="check" value={mine.filter((p) => p.status === "accepted").length} hint="Sent to the branches as inflows" href="/accounts/inflows" />
        <StatCard label="Rejected" icon="alert" value={mine.filter((p) => p.status === "rejected").length} hint="Back with the sender" />
      </StatGrid>

      <Card title={`Waiting for you (${waiting.length})`}>
        {waiting.length === 0 ? (
          <EmptyState>No payment proofs are waiting.</EmptyState>
        ) : (
          <div className="space-y-4">
            {waiting.map((p) => {
              const branchBanks = banks.filter((b) => b.is_active && b.branch_id === p.branch_id).map((b) => ({ id: b.id, name: b.name }));
              const memberPlans = plans
                .filter((pl) => pl.member_id === p.member_id)
                .map((pl) => ({ id: pl.id, label: `${pl.plan_types?.name ?? "Plan"} · from ${formatDate(pl.start_date)}` }));
              const ownProof = p.submitted_by === staff.id;
              return (
                <div key={p.id} className="rounded-lg border border-zinc-200 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium">
                      <span className="font-mono text-xs">{p.proof_no}</span> · {p.member_name}
                      {p.membership_no && <span className="text-zinc-500"> ({p.membership_no})</span>} · {formatMoney(p.amount)} ·{" "}
                      {INFLOW_TYPES[p.inflow_type].label}
                    </p>
                    <span className="text-xs text-zinc-500">
                      {p.branch_name} · paid {formatDate(p.paid_on)} · {method(p.payment_method)}
                      {p.reference && <span className="font-mono"> · {p.reference}</span>}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-600">
                    Sent by {p.submitted_by_name} · {formatDateTime(p.submitted_at)} ·{" "}
                    {p.file_url ? (
                      <a href={p.file_url} target="_blank" rel="noreferrer" className="font-medium text-ink underline">
                        Open proof ({p.file_name})
                      </a>
                    ) : (
                      p.file_name
                    )}
                  </p>
                  {p.note && <p className="mt-1 text-sm">{p.note}</p>}
                  {p.member_status !== "approved" && (
                    <p className="mt-2 text-xs text-amber-700">
                      The client&apos;s member file isn&apos;t approved yet. You can accept the proof once the Branch Manager approves it.
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-start gap-3">
                    {ownProof ? (
                      <p className="text-xs text-zinc-500">You sent this proof, so someone else in Accounts must check it.</p>
                    ) : (
                      <>
                        {p.member_status === "approved" && (
                          <ProofAcceptForm
                            action={acceptClientProof.bind(null, p.id)}
                            banks={branchBanks}
                            plans={memberPlans}
                            inflowType={p.inflow_type}
                            planId={p.member_plan_id}
                          />
                        )}
                        <ReasonForm
                          action={rejectClientProof.bind(null, p.id)}
                          openLabel="Reject"
                          submitLabel="Reject proof"
                          question="Why? The sender sees this."
                        />
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card title="Recently checked">
        {decided.length === 0 ? (
          <EmptyState>Nothing checked yet.</EmptyState>
        ) : (
          <div className="-mx-5 -my-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-100 text-xs text-zinc-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Proof</th>
                  <th className="px-5 py-2.5 font-medium">Client</th>
                  <th className="px-5 py-2.5 font-medium">Sent by</th>
                  <th className="px-5 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-5 py-2.5 font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody>
                {decided.map((p) => (
                  <tr key={p.id} className="border-b border-zinc-100 align-top last:border-0">
                    <td className="px-5 py-3">
                      <span className="font-mono text-xs">{p.proof_no}</span>
                      {p.file_url && (
                        <a href={p.file_url} target="_blank" rel="noreferrer" className="block text-xs underline">
                          Open proof
                        </a>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {p.member_name}
                      <span className="block text-xs text-zinc-500">{p.branch_name}</span>
                    </td>
                    <td className="px-5 py-3">{p.submitted_by_name}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{formatMoney(p.amount)}</td>
                    <td className="px-5 py-3">
                      <Badge tone={PROOF_STATUSES[p.status].tone}>{PROOF_STATUSES[p.status].label}</Badge>
                      <span className="block text-xs text-zinc-500">
                        {p.decided_by_name} · {p.decided_at && formatDateTime(p.decided_at)}
                        {p.inflow_no && <> · inflow {p.inflow_no}</>}
                      </span>
                      {p.status === "rejected" && <span className="block text-xs text-red-700">{p.decision_note}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
