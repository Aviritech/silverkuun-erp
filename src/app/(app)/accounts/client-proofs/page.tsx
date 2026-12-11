import Link from "next/link";
import { ControlNote, StatCard, StatGrid } from "@/components/dashboard";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule, requirePermission } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { formatDate, formatDateTime, formatMoney, formatMoneyShort } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { acceptClientProof, confirmBranchContribution, rejectClientProof } from "@/modules/accounts/actions";
import { ContributionPostForm } from "@/modules/accounts/components/contribution-post-form";
import { ProofAcceptForm } from "@/modules/accounts/components/proof-accept-form";
import { ReasonForm } from "@/modules/accounts/components/reason-form";
import { accountsModule } from "@/modules/accounts/module";
import { listBankAccounts } from "@/modules/accounts/queries";
import { INFLOW_TYPES } from "@/modules/accounts/top-ups";
import { CONTRIBUTION_KINDS, PAYMENT_METHODS } from "@/modules/administration/constants";
import { PROOF_STATUSES } from "@/modules/clients/proof-constants";
import { listPaymentProofs } from "@/modules/clients/proofs";

const method = (m: string) => PAYMENT_METHODS[m as keyof typeof PAYMENT_METHODS] ?? m;

type PlanRow = { id: string; member_id: string; status: string; start_date: string; plan_types: { name: string } | null };
type BranchContribution = {
  id: string;
  member_id: string;
  member_name: string;
  membership_no: string | null;
  branch_id: string;
  branch_name: string;
  plan_name: string | null;
  kind: keyof typeof CONTRIBUTION_KINDS;
  amount: string;
  paid_on: string;
  payment_method: string;
  reference: string | null;
  notes: string | null;
  recorded_by: string | null;
  recorded_by_name: string | null;
  verified_at: string | null;
  inflow_no: string | null;
  inflow_bank_account_id: string | null;
};

/**
 * Member receipts go straight to the Receipts Confirmation Accountant: receipts uploaded by staff for their clients and
 * by Operations, and contributions branches recorded. Confirming credits the member's plan and posts the receipt.
 * Everyone else in Accounts sees the page read-only.
 */
export default async function ReceiptsToConfirmPage() {
  await requireModule(accountsModule);
  const staff = await requirePermission("accounts.read");
  const supabase = await createClient();
  const [proofs, banks, org, contributionsRes] = await Promise.all([
    listPaymentProofs(),
    listBankAccounts(),
    listOrg(),
    supabase.rpc("contributions_to_confirm"),
  ]);
  if (contributionsRes.error) throw dbFailure(contributionsRes.error);
  const branchIds = new Set(org.branches.filter((b) => staff.permissions.hasForBranch("accounts.read", b)).map((b) => b.id));
  const confirmerBranches = new Set(org.branches.filter((b) => staff.permissions.hasForBranch("accounts.members.credit", b)).map((b) => b.id));
  const isConfirmer = confirmerBranches.size > 0;
  const mine = proofs.filter((p) => branchIds.has(p.branch_id));
  const waiting = mine.filter((p) => p.status === "submitted");
  const decided = mine.filter((p) => p.status === "accepted" || p.status === "rejected").slice(0, 40);
  const recorded = (contributionsRes.data ?? []) as BranchContribution[];

  const memberIds = [...new Set(waiting.map((p) => p.member_id))];
  const { data: planData, error } = memberIds.length
    ? await supabase.from("member_plans").select("id, member_id, status, start_date, plan_types(name)").in("member_id", memberIds).eq("status", "active")
    : { data: [], error: null };
  if (error) throw dbFailure(error);
  const plans = (planData ?? []) as unknown as PlanRow[];
  const sum = waiting.reduce((s, p) => s + Number(p.amount), 0) + recorded.reduce((s, c) => s + Number(c.amount), 0);
  const branchBanks = (branchId: string) => banks.filter((b) => b.is_active && b.branch_id === branchId).map((b) => ({ id: b.id, name: b.name }));

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Member receipts"
        title="Receipts to confirm"
        description="Every member receipt comes straight here: receipts staff upload for their clients, receipts Operations uploads, and contributions branches recorded. The Receipts Confirmation Accountant checks each against the bank or cash book, names the plan and the account the money reached, and confirms it. Confirming credits the member's plan and posts the receipt in one step. If the money isn't there or the receipt is wrong, reject it with the reason and the sender sees it."
      />
      <StatGrid>
        <StatCard
          label="Receipts waiting"
          icon="clock"
          tone={waiting.length ? "bad" : "neutral"}
          value={waiting.length}
          hint="Uploaded by staff and Operations"
        />
        <StatCard
          label="Branch contributions waiting"
          icon="clock"
          tone={recorded.length ? "warn" : "neutral"}
          value={recorded.length}
          hint="Recorded in a branch, not yet credited"
        />
        <StatCard label="To confirm" icon="alert" value={formatMoneyShort(sum)} hint="Total waiting" />
        <StatCard label="Rejected" icon="alert" value={mine.filter((p) => p.status === "rejected").length} hint="Back with the sender" />
      </StatGrid>

      {!isConfirmer && (
        <p className="rounded-lg bg-zinc-50 p-3 text-sm text-zinc-600">
          Only the Receipts Confirmation Accountant confirms member receipts. You can see what is waiting here.
        </p>
      )}

      <Card title={`Uploaded receipts (${waiting.length})`}>
        {waiting.length === 0 ? (
          <EmptyState>No receipts are waiting.</EmptyState>
        ) : (
          <div className="space-y-4">
            {waiting.map((p) => {
              const memberPlans = plans
                .filter((pl) => pl.member_id === p.member_id)
                .map((pl) => ({ id: pl.id, label: `${pl.plan_types?.name ?? "Plan"} · from ${formatDate(pl.start_date)}` }));
              const ownProof = p.submitted_by === staff.id;
              const canDecide = confirmerBranches.has(p.branch_id) && !ownProof;
              return (
                <div key={p.id} className="rounded-lg border border-zinc-200 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium">
                      <span className="font-mono text-xs">{p.proof_no}</span> · {p.member_name}
                      {p.membership_no && <span className="text-zinc-500"> ({p.membership_no})</span>} · {formatMoney(p.amount)} ·{" "}
                      {INFLOW_TYPES[p.inflow_type].label}
                      {p.plan_name && <span className="text-zinc-500"> · {p.plan_name}</span>}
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
                        Open receipt ({p.file_name})
                      </a>
                    ) : (
                      p.file_name
                    )}
                  </p>
                  {p.note && <p className="mt-1 text-sm">{p.note}</p>}
                  {p.member_status !== "approved" && (
                    <p className="mt-2 text-xs text-amber-700">
                      The member file isn&apos;t approved yet. You can confirm the receipt once the Branch Manager approves it.
                    </p>
                  )}
                  {ownProof && <p className="mt-2 text-xs text-zinc-500">You sent this receipt, so you can&apos;t confirm it.</p>}
                  {canDecide && (
                    <div className="mt-3 flex flex-wrap items-start gap-3">
                      {p.member_status === "approved" && (
                        <ProofAcceptForm
                          action={acceptClientProof.bind(null, p.id)}
                          banks={branchBanks(p.branch_id)}
                          plans={memberPlans}
                          inflowType={p.inflow_type}
                          planId={p.member_plan_id}
                        />
                      )}
                      <ReasonForm
                        action={rejectClientProof.bind(null, p.id)}
                        openLabel="Reject"
                        submitLabel="Reject receipt"
                        question="Why? The sender sees this."
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {isConfirmer && (
        <Card title={`Contributions recorded in branches (${recorded.length})`}>
          {recorded.length === 0 ? (
            <EmptyState>Nothing is waiting. Contributions recorded in a branch, and inflows a branch logged, appear here.</EmptyState>
          ) : (
            <div className="-mx-5 -my-5 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-100 text-xs text-zinc-500">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Member</th>
                    <th className="px-5 py-2.5 font-medium">Paid</th>
                    <th className="px-5 py-2.5 font-medium">Recorded by</th>
                    <th className="px-5 py-2.5 text-right font-medium">Amount</th>
                    <th className="px-5 py-2.5 font-medium">Confirm</th>
                  </tr>
                </thead>
                <tbody>
                  {recorded.map((c) => {
                    const choices = branchBanks(c.branch_id);
                    const preferred = (c.inflow_bank_account_id && choices.find((b) => b.id === c.inflow_bank_account_id)) || (choices.length === 1 ? choices[0] : undefined);
                    return (
                      <tr key={c.id} className="border-b border-zinc-100 align-top last:border-0">
                        <td className="px-5 py-3">
                          <Link href={`/administration/members/${c.member_id}?tab=plans`} className="hover:underline">
                            {c.member_name}
                          </Link>
                          <span className="block text-xs text-zinc-500">
                            {c.membership_no} · {c.branch_name} · {c.plan_name ?? "Plan"} · {CONTRIBUTION_KINDS[c.kind]}
                            {c.inflow_no && <span className="font-mono"> · {c.inflow_no}</span>}
                          </span>
                        </td>
                        <td className="px-5 py-3">
                          {formatDate(c.paid_on)}
                          <span className="block text-xs text-zinc-500">
                            {method(c.payment_method)}
                            {c.reference && <span className="font-mono"> · {c.reference}</span>}
                          </span>
                        </td>
                        <td className="px-5 py-3">
                          {c.recorded_by_name ?? "—"}
                          {c.verified_at && (
                            <span className="block">
                              <Badge tone="green">Branch Manager verified</Badge>
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums">{formatMoney(c.amount)}</td>
                        <td className="px-5 py-3">
                          {c.recorded_by === staff.id ? (
                            <span className="text-xs text-zinc-500">You recorded this, so you can&apos;t confirm it.</span>
                          ) : (
                            <ContributionPostForm
                              action={confirmBranchContribution.bind(null, c.id)}
                              banks={choices}
                              defaultBankId={preferred?.id}
                              submitLabel="Confirm and credit"
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <ControlNote title="Confirmation control">
            Confirming verifies the payment, raises the receipt with the person who brought the money in as its preparer, and posts it to the
            member&apos;s savings and the chosen account. Nobody confirms a receipt they uploaded or a payment they recorded.
          </ControlNote>
        </Card>
      )}

      <Card title="Recently decided">
        {decided.length === 0 ? (
          <EmptyState>Nothing decided yet.</EmptyState>
        ) : (
          <div className="-mx-5 -my-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-100 text-xs text-zinc-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Receipt</th>
                  <th className="px-5 py-2.5 font-medium">Member</th>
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
                          Open receipt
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
                        {p.receipt_no && <> · receipt {p.receipt_no}</>}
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
