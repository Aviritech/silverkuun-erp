import { Card, PageHeader } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { sendPaymentProof } from "@/modules/clients/actions";
import { PaymentProofForm } from "@/modules/clients/components/payment-proof-form";
import { PaymentProofList } from "@/modules/clients/components/payment-proof-list";
import { listPaymentProofs } from "@/modules/clients/proofs";
import { listMyClients } from "@/modules/clients/queries";

/** Receipts for payments the signed-in staff member's clients made, sent to the Receipts Confirmation Accountant. */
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
        description="When a client you brought in pays, upload the receipt (transfer screenshot, teller or POS slip). The branch's Operations officer chooses the plan, then the Receipts Confirmation Accountant checks the money arrived and credits it."
        actions={
          clients.length > 0 && (
            <PaymentProofForm action={sendPaymentProof} clients={clients.map((c) => ({ member_id: c.member_id, full_name: c.full_name, membership_no: c.membership_no }))} />
          )
        }
      />
      {clients.length === 0 && (
        <p className="text-sm text-zinc-600">You have no clients yet. Clients you bring in appear in My clients, and you can send proof of their payments here.</p>
      )}
      <Card title={`Waiting for confirmation (${waiting.length})`}>
        <PaymentProofList proofs={waiting} />
      </Card>
      <Card title="Confirmed or rejected">
        <PaymentProofList proofs={done.slice(0, 50)} />
      </Card>
    </div>
  );
}
