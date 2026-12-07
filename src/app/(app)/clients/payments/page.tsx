import { Card, PageHeader } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { sendPaymentProof } from "@/modules/clients/actions";
import { PaymentProofForm } from "@/modules/clients/components/payment-proof-form";
import { PaymentProofList } from "@/modules/clients/components/payment-proof-list";
import { listPaymentProofs } from "@/modules/clients/proofs";
import { listMyClients } from "@/modules/clients/queries";

/** Proof of payments the signed-in staff member's clients made, sent to Accounts to check. */
export default async function ClientPaymentsPage() {
  const staff = await getCurrentStaff();
  const [clients, proofs] = await Promise.all([listMyClients(), listPaymentProofs()]);
  const mine = proofs.filter((p) => p.submitted_by === staff.id);
  const waiting = mine.filter((p) => p.status === "submitted");
  const done = mine.filter((p) => p.status !== "submitted");

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Client payments"
        description="When a client you brought in pays, send Accounts the proof (receipt, transfer screenshot or teller). Accounts checks the money arrived and sends it to the client's branch, where Operations logs it on the right plan."
        actions={
          clients.length > 0 && (
            <PaymentProofForm action={sendPaymentProof} clients={clients.map((c) => ({ member_id: c.member_id, full_name: c.full_name, membership_no: c.membership_no }))} />
          )
        }
      />
      {clients.length === 0 && (
        <p className="text-sm text-zinc-600">You have no clients yet. Clients you bring in appear in My clients, and you can send proof of their payments here.</p>
      )}
      <Card title={`With Accounts (${waiting.length})`}>
        <PaymentProofList proofs={waiting} />
      </Card>
      <Card title="Checked by Accounts">
        <PaymentProofList proofs={done.slice(0, 50)} />
      </Card>
    </div>
  );
}
