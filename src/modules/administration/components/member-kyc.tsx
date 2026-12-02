// The member's details as Kuun's "KYC FORM - CUSTOMER PROFILE" lays them out, for the member file and My clients.

import type { ReactNode } from "react";
import { formatDate } from "@/lib/format";
import { EMPLOYMENT_STATUSES, GENDERS, MARITAL_STATUSES, RESIDENCE_STATUSES } from "../constants";
import type { Member } from "../queries";

export type KycMember = Pick<
  Member,
  | "title" | "first_name" | "middle_name" | "last_name" | "gender" | "marital_status"
  | "address_street_number" | "address" | "address_landmark" | "address_city" | "address_lga" | "address_state"
  | "nationality" | "business_address" | "telephone" | "phone" | "mother_maiden_name" | "email"
  | "date_of_birth" | "place_of_birth" | "religion" | "place_of_worship" | "state_of_origin" | "lga_of_origin"
  | "nin" | "drivers_licence_no" | "passport_no" | "pencom_pin" | "tax_id" | "other_id"
  | "residence_status" | "occupation" | "business_category" | "business_sector" | "statutory_information"
  | "employment_status" | "employer_name" | "employer_address" | "employer_country" | "employer_state" | "employer_lga"
  | "spouse_surname" | "spouse_first_name" | "spouse_other_name"
  | "next_of_kin_name" | "next_of_kin_surname" | "next_of_kin_first_name" | "next_of_kin_other_name"
  | "next_of_kin_address" | "next_of_kin_gender" | "next_of_kin_telephone" | "next_of_kin_phone"
  | "next_of_kin_relationship" | "next_of_kin_occupation"
>;

const label = <T extends Record<string, string>>(options: T, value: string | null) =>
  value ? (options[value as keyof T] ?? value) : null;

function Item({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-3" : undefined}>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children || "—"}</dd>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-zinc-100 pt-4 first:border-t-0 first:pt-0">
      <h3 className="mb-3 inline-block rounded bg-brand px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-ink">{title}</h3>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
    </section>
  );
}

/** Every box of the KYC form, grouped as the paper form groups them. An empty box shows "—". */
export function MemberKyc({ member: m, extra }: { member: KycMember; extra?: ReactNode }) {
  const kinName =
    [m.next_of_kin_surname, m.next_of_kin_first_name, m.next_of_kin_other_name].some(Boolean) ? null : m.next_of_kin_name;
  return (
    <div className="space-y-5">
      <Group title="Customer profile">
        <Item label="Title">{m.title}</Item>
        <Item label="Surname">{m.last_name}</Item>
        <Item label="First name">{m.first_name}</Item>
        <Item label="Other name">{m.middle_name}</Item>
        <Item label="Gender">{label(GENDERS, m.gender)}</Item>
        <Item label="Marital status">{label(MARITAL_STATUSES, m.marital_status)}</Item>
      </Group>

      <Group title="Residential address">
        <Item label="Street number">{m.address_street_number}</Item>
        <Item label="Street name">{m.address}</Item>
        <Item label="Nearest bus stop or landmark">{m.address_landmark}</Item>
        <Item label="City or town">{m.address_city}</Item>
        <Item label="Local Govt. Area">{m.address_lga}</Item>
        <Item label="State">{m.address_state}</Item>
        <Item label="Nationality">{m.nationality}</Item>
        <Item label="Business address" wide>
          {m.business_address}
        </Item>
      </Group>

      <Group title="Contact">
        <Item label="Telephone">{m.telephone}</Item>
        <Item label="Mobile">{m.phone}</Item>
        <Item label="Email address">{m.email}</Item>
        <Item label="Mother's maiden name">{m.mother_maiden_name}</Item>
      </Group>

      <Group title="Birth and origin">
        <Item label="Date of birth">{m.date_of_birth ? formatDate(m.date_of_birth) : null}</Item>
        <Item label="Place of birth">{m.place_of_birth}</Item>
        <Item label="Religion">{m.religion}</Item>
        <Item label="Place of worship and address" wide>
          {m.place_of_worship}
        </Item>
        <Item label="State of origin">{m.state_of_origin}</Item>
        <Item label="LGA of origin">{m.lga_of_origin}</Item>
      </Group>

      <Group title="Identification">
        <Item label="National ID card no. (NIN)">{m.nin}</Item>
        <Item label="Driver's licence no.">{m.drivers_licence_no}</Item>
        <Item label="International passport no.">{m.passport_no}</Item>
        <Item label="PENCOM PIN">{m.pencom_pin}</Item>
        <Item label="Tax ID">{m.tax_id}</Item>
        <Item label="Other ID">{m.other_id}</Item>
      </Group>

      <Group title="Occupation and employer">
        <Item label="Home">{label(RESIDENCE_STATUSES, m.residence_status)}</Item>
        <Item label="Occupation">{m.occupation}</Item>
        <Item label="Business category">{m.business_category}</Item>
        <Item label="Business sector">{m.business_sector}</Item>
        <Item label="Statutory information">{m.statutory_information}</Item>
        <Item label="Employer status">{label(EMPLOYMENT_STATUSES, m.employment_status)}</Item>
        <Item label="Employer's name">{m.employer_name}</Item>
        <Item label="Employer's business address">{m.employer_address}</Item>
        <Item label="Employer's country, state and LGA">
          {[m.employer_country, m.employer_state, m.employer_lga].filter(Boolean).join(", ")}
        </Item>
      </Group>

      <Group title="Spouse details">
        <Item label="Surname">{m.spouse_surname}</Item>
        <Item label="First name">{m.spouse_first_name}</Item>
        <Item label="Other name">{m.spouse_other_name}</Item>
      </Group>

      <Group title="Next of kin">
        {kinName ? (
          <Item label="Name">{kinName}</Item>
        ) : (
          <>
            <Item label="Surname">{m.next_of_kin_surname}</Item>
            <Item label="First name">{m.next_of_kin_first_name}</Item>
            <Item label="Other name">{m.next_of_kin_other_name}</Item>
          </>
        )}
        <Item label="Residential address" wide>
          {m.next_of_kin_address}
        </Item>
        <Item label="Gender">{label(GENDERS, m.next_of_kin_gender)}</Item>
        <Item label="Telephone">{m.next_of_kin_telephone}</Item>
        <Item label="Mobile">{m.next_of_kin_phone}</Item>
        <Item label="Relationship">{m.next_of_kin_relationship}</Item>
        <Item label="Occupation">{m.next_of_kin_occupation}</Item>
      </Group>

      {extra}
    </div>
  );
}
