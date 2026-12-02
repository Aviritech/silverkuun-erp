import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Letter } from "@/components/letter";
import { requireModule } from "@/lib/auth/session";
import { KycFormPrint } from "@/modules/administration/components/kyc-form-print";
import { getKycLetter, letterName } from "@/modules/administration/letters";
import { administrationModule } from "@/modules/administration/module";

export const metadata: Metadata = { title: "KYC form · Silverkuun ERP" };

/** The member's KYC form, laid out as Kuun's paper "KYC FORM - CUSTOMER PROFILE" and filled in from their file. */
export default async function MemberKycFormPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule(administrationModule);
  const { id } = await params;
  const data = await getKycLetter(id);
  if (!data) notFound();
  const { member, photoUrl, customer, officer, hasKycUpload } = data;

  const gaps = [
    !photoUrl && "A passport photograph (upload it on the member's file as a photo, JPEG or PNG)",
    !customer.imageUrl && "The customer's e-signature (or have them sign the printed copy)",
  ].filter((g): g is string => Boolean(g));

  return (
    <Letter
      title={`KYC form · ${letterName(member)}`}
      date={member.created_at.slice(0, 10)}
      backHref={`/administration/members/${member.id}`}
      backLabel="Back to the member's file"
      gaps={gaps}
      notes={
        hasKycUpload
          ? "Signatures come from the e-signatures on the KYC form uploaded to the member's file."
          : "Print it, have the customer sign both places and the account officer sign and date it, then upload the signed copy on the member's file as the \"KYC form\". Signing that upload electronically puts the signatures on this page too."
      }
    >
      <KycFormPrint member={member} photoUrl={photoUrl} customer={customer} officer={officer} />
    </Letter>
  );
}
