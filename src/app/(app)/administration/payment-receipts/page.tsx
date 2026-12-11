import Link from "next/link";
import { notFound } from "next/navigation";
import { StatCard, StatGrid } from "@/components/dashboard";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireModule } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { listOrg } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { INFLOW_TYPES } from "@/modules/accounts/top-ups";
import { choosePaymentReceiptPlan } from "@/modules/administration/actions";
import { PAYMENT_METHODS } from "@/modules/administration/constants";
import { ReceiptPlanForm } from "@/modules/administration/components/receipt-plan-form";
import { administrationModule } from "@/modules/administration/module";
import { PROOF_STATUSES } from "@/modules/clients/proof-constants";
import { listPaymentProofs } from "@/modules/clients/proofs";

const method = (m: string) => PAYMENT_METHODS[m as keyof typeof PAYMENT_METHODS] ?? m;

type PlanRow = { id: string; member_id: string; start_date: string; contribution_amount: string; plan_types: { name: string } | null };

/** Payment receipts for the branch's members: the Operations officer chooses the plan before the money is confirmed. */
export default async function PaymentReceiptsPage() {
  const staff = await requireModule(administrationModule);
  if (!staff.permissions.has("contributions.record")) notFound();
  const [proofs, org] = await Promise.all([listPaymentProofs(), listOrg()]);
  const branchIds = new Set(org.branches.filter((b) => staff.permissions.hasForBranch("contributions.record", b)).map((b) => b.id));
  const mine = proofs.filter((p) => branchIds.has(p.branch_id));
  const waiting = mine.filter((p) => p.status === "submitted");
  const needPlan = waiting.filter((p) => !p.member_plan_id);
  const withPlan = waiting.filter((p) => p.member_plan_id);
  const done = mine.filter((p) => p.status === "accepted" || p.status === "rejected").slice(0, 30);

  const supabase = await createClient();
  const memberIds = [...new Set(waiting.map((p) => p.member_id))];
  const { data, error } = memberIds.length
    ? await supabase
        .from("member_plans")
        .select("id, member_id, start_date, contribution_amount, plan_types(name)")
        .in("member_id", memberIds)
        .eq("status", "active")
        .order("start_date")
    : { data: [], error: null };
  if (error) throw dbFailure(error);
  const plans = (data ?? []) as unknown as PlanRow[];
  const plansFor = (memberId: string) =>
    plans
      .filter((pl) => pl.member_id === memberId)
      .map((pl) => ({ id: pl.id, label: `${pl.plan_types?.name ?? "Plan"} · ${formatMoney(pl.contribution_amount)} · from ${formatDate(pl.start_date)}` }));

  const row = (p: (typeof waiting)[number]) => {
    const options = plansFor(p.member_id);
    return (
      <div key={p.id} className="rounded-lg border border-zinc-200 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-medium">
            <span className="font-mono text-xs">{p.proof_no}</span> ·{" "}
            <Link href={`/administration/members/${p.member_id}?tab=plans`} className="hover:underline">
              {p.member_name}
            </Link>
            {p.membership_no && <span className="text-zinc-500"> ({p.membership_no})</span>} · {formatMoney(p.amount)} · {INFLOW_TYPES[p.inflow_type].label}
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
        {p.member_plan_id && (
          <p className="mt-1 text-xs text-emerald-700">
            Plan: {p.plan_name}
            {p.plan_chosen_by_name && <> · chosen by {p.plan_chosen_by_name}</>} · waiting for the Receipts Confirmation Accountant
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-start gap-3">
          {p.member_status !== "approved" ? (
            <p className="text-xs text-amber-700">The member file isn&apos;t approved yet. Choose the plan once it is.</p>
          ) : options.length === 0 ? (
            <>
              <p className="text-xs text-amber-700">This member has no active plan. Open one first, then choose it here.</p>
              <ButtonLink href={`/administration/members/${p.member_id}?tab=plans`} variant="secondary">
                Open a plan
              </ButtonLink>
            </>
          ) : (
            <ReceiptPlanForm
              action={choosePaymentReceiptPlan.bind(null, p.id, p.member_id)}
              plans={options}
              planId={p.member_plan_id}
              inflowType={p.inflow_type}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Member receipts"
        title="Payment receipts"
        description="Receipts staff upload for their clients in your branch. Choose the plan each payment goes to and say what it is for; it then goes to the Receipts Confirmation Accountant, who confirms it and credits the plan. If the member has no plan yet, open one on their Plans tab first."
      />
      <StatGrid>
        <StatCard label="Need a plan" icon="clock" tone={needPlan.length ? "bad" : "neutral"} value={needPlan.length} hint="Choose the plan" />
        <StatCard label="With the confirming accountant" icon="check" value={withPlan.length} hint="Plan chosen, waiting for confirmation" />
        <StatCard label="Confirmed" icon="check" tone="good" value={mine.filter((p) => p.status === "accepted").length} hint="Credited to the plan" />
      </StatGrid>

      <Card title={`Choose the plan (${needPlan.length})`}>
        {needPlan.length === 0 ? <EmptyState>Every receipt has a plan.</EmptyState> : <div className="space-y-4">{needPlan.map(row)}</div>}
      </Card>

      <Card title={`Waiting for confirmation (${withPlan.length})`}>
        {withPlan.length === 0 ? <EmptyState>Nothing is waiting.</EmptyState> : <div className="space-y-4">{withPlan.map(row)}</div>}
      </Card>

      <Card title="Recently decided">
        {done.length === 0 ? (
          <EmptyState>Nothing decided yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm">
            {done.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-mono text-xs">{p.proof_no}</span> · {p.member_name} · {formatMoney(p.amount)}
                  {p.plan_name && <span className="text-zinc-500"> · {p.plan_name}</span>}
                  {p.status === "rejected" && <span className="block text-xs text-red-700">{p.decision_note}</span>}
                </span>
                <Badge tone={PROOF_STATUSES[p.status].tone}>{PROOF_STATUSES[p.status].label}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
