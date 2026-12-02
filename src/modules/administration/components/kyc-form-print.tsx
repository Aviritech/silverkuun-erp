// Kuun's paper "KYC FORM - CUSTOMER PROFILE", filled in from the member file. Anything not on file prints as dotted
// lines (or empty boxes) to complete by hand, so the same page also serves as a blank form.

import type { ReactNode } from "react";
import { formatDate } from "@/lib/format";
import { EMPLOYMENT_STATUSES, GENDERS, MARITAL_STATUSES, RESIDENCE_STATUSES, TITLES } from "../constants";
import type { KycSignature } from "../letters";
import type { KycMember } from "./member-kyc";

const filled = (v: ReactNode) => (v === null || v === undefined || v === "" ? undefined : v);

/** "Label: value" on a dotted line that fills the rest of its cell. */
function Line({ label, value, className }: { label: string; value?: ReactNode; className?: string }) {
  const v = filled(value);
  return (
    <p className={`flex min-w-0 items-end gap-1.5 break-inside-avoid ${className ?? ""}`}>
      <span className="shrink-0">{label}:</span>
      <span className="min-w-0 flex-1 border-b border-dotted border-black px-1 font-semibold uppercase leading-tight">
        {v ?? " "}
      </span>
    </p>
  );
}

function Row({ children, cols = "grid-cols-2" }: { children: ReactNode; cols?: string }) {
  return <div className={`grid ${cols} gap-x-5`}>{children}</div>;
}

/** Tick boxes, the chosen one crossed, as on the paper form. */
function Ticks({ options, value }: { options: Record<string, string>; value?: string | null }) {
  return (
    <span className="inline-flex flex-wrap gap-x-4">
      {Object.entries(options).map(([k, l]) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className="inline-flex h-[3.6mm] w-[3.6mm] items-center justify-center border border-black text-[8pt] leading-none font-bold">
            {value === k ? "X" : ""}
          </span>
          {l}
        </span>
      ))}
    </span>
  );
}

/** Characters in boxes, one per box, as the form prints the date of birth and street number. */
function Boxes({ value, count }: { value: string; count: number }) {
  const chars = value.padEnd(count, " ").slice(0, count).split("");
  return (
    <span className="inline-flex">
      {chars.map((c, i) => (
        <span key={i} className="-ml-px inline-flex h-[5mm] w-[4.4mm] items-center justify-center border border-black font-semibold first:ml-0">
          {c.trim()}
        </span>
      ))}
    </span>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <p className="mt-2.5 mb-1 font-bold uppercase break-after-avoid">{children}</p>;
}

function Signature({ label, sig }: { label: string; sig: KycSignature }) {
  return (
    <div className="break-inside-avoid text-center">
      <div className="flex h-[16mm] items-end justify-center gap-3 border-b border-black pb-0.5">
        {sig.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link to the stored signature
          <img src={sig.imageUrl} alt={`${label}`} className="max-h-[14mm] w-auto" />
        )}
        {sig.date && <span className="pb-0.5 font-semibold uppercase">{formatDate(sig.date)}</span>}
      </div>
      <p className="mt-1">{label}</p>
      {sig.name && <p className="text-[8pt] text-neutral-600">{sig.name}</p>}
    </div>
  );
}

/** The two pages of the KYC form: the customer profile, then next of kin and the signatures. */
export function KycFormPrint({
  member: m,
  photoUrl,
  customer,
  officer,
}: {
  member: KycMember | null;
  photoUrl: string | null;
  customer: KycSignature;
  officer: KycSignature;
}) {
  const knownTitle = (TITLES as readonly string[]).includes(m?.title ?? "");
  const titleTicks = Object.fromEntries(TITLES.map((t) => [t, `${t}.`]));
  const dob = m?.date_of_birth ? m.date_of_birth.split("-").reverse().join("") : "";
  const kinSplit = m && [m.next_of_kin_surname, m.next_of_kin_first_name, m.next_of_kin_other_name].some(Boolean);

  return (
    <div className="text-[9.5pt] leading-[1.5]">
      <div className="mb-2 flex items-start justify-between gap-4">
        <h2 className="mt-2 text-[14pt] font-extrabold uppercase tracking-tight">KYC form - Customer profile</h2>
        <div className="flex h-[34mm] w-[28mm] shrink-0 items-center justify-center overflow-hidden border border-neutral-500 text-center text-[7.5pt] text-neutral-500">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link to the uploaded photograph
            <img src={photoUrl} alt="Passport photograph" className="h-full w-full object-cover" />
          ) : (
            "Affix passport photograph"
          )}
        </div>
      </div>

      <div className="space-y-1">
        <p className="flex flex-wrap items-end gap-x-4">
          <span>Title:</span>
          <Ticks options={titleTicks} value={knownTitle ? m?.title : null} />
          <span className="flex min-w-[50mm] flex-1 items-end gap-1.5">
            Others
            <span className="flex-1 border-b border-dotted border-black px-1 font-semibold uppercase">
              {m?.title && !knownTitle ? m.title : " "}
            </span>
          </span>
        </p>
        <Row cols="grid-cols-3">
          <Line label="Surname" value={m?.last_name} />
          <Line label="First Name" value={m?.first_name} />
          <Line label="Other name" value={m?.middle_name} />
        </Row>
        <p>
          Gender: <Ticks options={GENDERS} value={m?.gender} />
        </p>
        <p>
          Marital Status: <Ticks options={MARITAL_STATUSES} value={m?.marital_status} />
        </p>

        <Heading>Residential address:</Heading>
        <Row>
          <p className="flex items-end gap-1.5">
            Street Number: <Boxes value={m?.address_street_number ?? ""} count={8} />
          </p>
          <Line label="Street Name" value={m?.address} />
        </Row>
        <Line label="Nearest Bus Stop/Landmark" value={m?.address_landmark} />
        <Row>
          <Line label="City/Town" value={m?.address_city} />
          <Line label="Local Govt Area" value={m?.address_lga} />
        </Row>
        <Row>
          <Line label="State" value={m?.address_state} />
          <Line label="Nationality" value={m?.nationality} />
        </Row>
        <Line label="Business Address" value={m?.business_address} />
        <Row>
          <Line label="Telephone" value={m?.telephone} />
          <Line label="Mobile" value={m?.phone} />
        </Row>
        <Line label="Mother's Maiden Name" value={m?.mother_maiden_name} />
        <p className="flex min-w-0 items-end gap-1.5">
          <span className="shrink-0">E-mail Address:</span>
          <span className="min-w-0 flex-1 border-b border-dotted border-black px-1 font-semibold leading-tight">
            {m?.email || " "}
          </span>
        </p>
        <Row cols="grid-cols-[auto_1fr_1fr]">
          <p className="flex items-end gap-1.5">
            Date of Birth: <Boxes value={dob} count={8} />
          </p>
          <Line label="Place of Birth" value={m?.place_of_birth} />
          <Line label="Religion" value={m?.religion} />
        </Row>
        <Line label="Place of worship/Address" value={m?.place_of_worship} />
        <Row cols="grid-cols-3">
          <Line label="Nationality" value={m?.nationality} />
          <Line label="State of Origin" value={m?.state_of_origin} />
          <Line label="LGA" value={m?.lga_of_origin} />
        </Row>
        <Row>
          <Line label="National ID Card No" value={m?.nin} />
          <Line label="Driver's License No" value={m?.drivers_licence_no} />
        </Row>
        <Row>
          <Line label="International passport No" value={m?.passport_no} />
          <Line label="PENCOM Pin" value={m?.pencom_pin} />
        </Row>
        <Row>
          <Line label="TAX ID" value={m?.tax_id} />
          <Line label="Other ID" value={m?.other_id} />
        </Row>
        <Row cols="grid-cols-[auto_1fr_1fr]">
          <Ticks options={RESIDENCE_STATUSES} value={m?.residence_status} />
          <Line label="Occupation" value={m?.occupation} />
          <Line label="Business Category" value={m?.business_category} />
        </Row>
        <Row>
          <Line label="Business Sector" value={m?.business_sector} />
          <Line label="Statutory Information" value={m?.statutory_information} />
        </Row>

        <p className="mt-2.5 flex flex-wrap items-center gap-x-4">
          <span className="font-bold uppercase">Employer status:</span>
          <Ticks options={EMPLOYMENT_STATUSES} value={m?.employment_status} />
        </p>
        <Line label="Name" value={m?.employer_name} />
        <Line label="Business Address" value={m?.employer_address} />
        <Row cols="grid-cols-3">
          <Line label="Country" value={m?.employer_country} />
          <Line label="State" value={m?.employer_state} />
          <Line label="LGA" value={m?.employer_lga} />
        </Row>

        <Heading>Spouse details:</Heading>
        <Row cols="grid-cols-3">
          <Line label="Surname" value={m?.spouse_surname} />
          <Line label="First Name" value={m?.spouse_first_name} />
          <Line label="Other name" value={m?.spouse_other_name} />
        </Row>
      </div>

      <div className="mt-4 space-y-1 break-before-page print:pt-[6mm]">
        <Heading>Next of kin:</Heading>
        {kinSplit || !m?.next_of_kin_name ? (
          <Row cols="grid-cols-3">
            <Line label="Surname" value={m?.next_of_kin_surname} />
            <Line label="First Name" value={m?.next_of_kin_first_name} />
            <Line label="Other name" value={m?.next_of_kin_other_name} />
          </Row>
        ) : (
          <Line label="Name" value={m.next_of_kin_name} />
        )}
        <Line label="Residential Address" value={m?.next_of_kin_address} />
        <p>
          Gender: <Ticks options={GENDERS} value={m?.next_of_kin_gender} />
        </p>
        <Row>
          <Line label="Telephone" value={m?.next_of_kin_telephone} />
          <Line label="Mobile" value={m?.next_of_kin_phone} />
        </Row>
        <Row>
          <Line label="Relationship" value={m?.next_of_kin_relationship} />
          <Line label="Occupation" value={m?.next_of_kin_occupation} />
        </Row>

        <div className="mt-8 grid grid-cols-2 gap-x-12">
          <Signature label="Customer's Signature & Date" sig={customer} />
          <Signature label="Customer's Signature & Date" sig={customer} />
        </div>
        <div className="mx-auto mt-8 w-1/2">
          <Signature label="Account Officer's Signature & Date" sig={officer} />
        </div>
      </div>
    </div>
  );
}
