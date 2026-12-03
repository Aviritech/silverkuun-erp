import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { listDepartments } from "@/modules/hr/queries";
import { answerPaymentProof, loadPaymentOfficers, sendPaymentProof } from "@/modules/me/payment-proofs/actions";
import { AnswerForm, PaymentProofForm } from "@/modules/me/payment-proofs/components";
import { PROOF_STATUSES } from "@/modules/me/payment-proofs/constants";
import { listPaymentProofs, type PaymentProofView } from "@/modules/me/payment-proofs/queries";

function ProofItem({ p, view, departmentName }: { p: PaymentProofView; view: "sent" | "received" | "accounts"; departmentName: Map<string, string> }) {
  const s = PROOF_STATUSES[p.status];
  const who =
    view === "sent"
      ? `To ${p.officer_name}, ${departmentName.get(p.department_code) ?? p.department_code}`
      : view === "received"
        ? `From ${p.sender_name}`
        : `From ${p.sender_name} to ${p.officer_name}`;
  return (
    <li className="space-y-2 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{p.amount !== null ? formatMoney(p.amount) : "Amount not given"}</span>
            <span className="text-zinc-700">{who}</span>
            <Badge tone={s.tone}>{s.label}</Badge>
          </p>
          <p className="text-xs text-zinc-500">
            Sent {formatDateTime(p.created_at)}
            {p.payment_date && ` · paid ${formatDate(p.payment_date)}`}
            {p.reference && ` · ref ${p.reference}`}
            {" · "}
            {p.url ? (
              <a href={p.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {p.file_name}
              </a>
            ) : (
              p.file_name
            )}
          </p>
          {p.description && <p className="mt-1 text-zinc-700">{p.description}</p>}
          {p.officer_note && (
            <p className="mt-1 text-zinc-700">
              <span className="text-xs text-zinc-500">Officer&apos;s note: </span>
              {p.officer_note}
            </p>
          )}
          {p.confirmed_at && <p className="mt-1 text-xs text-emerald-700">Confirmed {formatDateTime(p.confirmed_at)}</p>}
        </div>
        {view === "received" && p.status === "pending" && (
          <div className="flex flex-wrap items-start gap-2">
            <AnswerForm action={answerPaymentProof.bind(null, p.id, true)} confirm />
            <AnswerForm action={answerPaymentProof.bind(null, p.id, false)} confirm={false} />
          </div>
        )}
      </div>
    </li>
  );
}

function ProofList({ proofs, view, empty, departmentName }: { proofs: PaymentProofView[]; view: "sent" | "received" | "accounts"; empty: string; departmentName: Map<string, string> }) {
  if (proofs.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <ul className="divide-y divide-zinc-100 text-sm">
      {proofs.map((p) => (
        <ProofItem key={p.id} p={p} view={view} departmentName={departmentName} />
      ))}
    </ul>
  );
}

export default async function MyPaymentsPage() {
  const staff = await getCurrentStaff();
  const [proofs, departments] = await Promise.all([listPaymentProofs(), listDepartments()]);
  const departmentName = new Map(departments.map((d) => [d.code, d.name]));
  const received = proofs.filter((p) => p.officer_id === staff.id);
  // Waiting for an answer first.
  received.sort((a, b) => Number(a.status === "confirmed") - Number(b.status === "confirmed"));
  const sent = proofs.filter((p) => p.sender_id === staff.id);
  const others = proofs.filter((p) => p.officer_id !== staff.id && p.sender_id !== staff.id);
  const waiting = received.filter((p) => p.status === "pending").length;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="My payments"
        description="Send proof of a payment you made to the account officer who should confirm it, and confirm the ones sent to you."
      />
      <PaymentProofForm action={sendPaymentProof} departments={departments} loadOfficers={loadPaymentOfficers} />

      <Card title={waiting > 0 ? `Sent to me: ${waiting} to confirm` : "Sent to me"}>
        <ProofList proofs={received} view="received" empty="Nobody has sent you proof of a payment." departmentName={departmentName} />
      </Card>

      <Card title="Sent by me">
        <ProofList proofs={sent} view="sent" empty="You haven't sent proof of any payments." departmentName={departmentName} />
      </Card>

      {staff.permissions.has("accounts.read") && others.length > 0 && (
        <Card title="Other proofs in your branches">
          <ProofList proofs={others} view="accounts" empty="" departmentName={departmentName} />
        </Card>
      )}
    </div>
  );
}
