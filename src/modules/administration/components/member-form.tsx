"use client";

import { useState, type ReactNode } from "react";
import { useFormAction } from "@/lib/use-form-action";
import {
  Button,
  Field,
  FormError,
  Input,
  Select,
  Textarea,
} from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import {
  EMPLOYMENT_STATUSES,
  GENDERS,
  MARITAL_STATUSES,
  NIGERIAN_STATES,
  RESIDENCE_STATUSES,
  TITLES,
} from "../constants";
import type { Branch, CbnBank, Member } from "../queries";

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  branches?: Branch[];
  banks: CbnBank[];
  member?: Partial<Member>;
  requireReason?: boolean;
  submitLabel: string;
  /** Shown while saving, instead of "Saving…". */
  pendingLabel?: string;
  /** Extra fields placed just above the submit button, such as the client's document uploads. */
  children?: ReactNode | ((errors: Record<string, string>) => ReactNode);
};

/** A section of the KYC form, headed as the paper form heads it. */
function Section({ title, hint, columns = 3, children }: { title: string; hint?: string; columns?: 2 | 3 | 4; children: ReactNode }) {
  const grid = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[columns];
  return (
    <fieldset className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
      <legend className="rounded bg-brand px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-ink">{title}</legend>
      {hint && <p className="mb-3 text-xs text-zinc-500">{hint}</p>}
      <div className={`grid gap-4 ${grid}`}>{children}</div>
    </fieldset>
  );
}

/** The paper form's tick boxes: one choice from a few, shown as radio buttons. */
function Choices({
  label,
  name,
  options,
  defaultValue,
  error,
  className,
}: {
  label: string;
  name: string;
  options: Record<string, string>;
  defaultValue?: string | null;
  error?: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={className}>
      <span className={error ? "text-sm font-medium text-red-800" : "text-sm font-medium text-zinc-800"}>{label}</span>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {Object.entries(options).map(([value, text]) => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm has-[:checked]:border-ink has-[:checked]:bg-brand-50 has-[:checked]:font-medium"
          >
            <input type="radio" name={name} value={value} defaultChecked={defaultValue === value} className="accent-ink" />
            {text}
          </label>
        ))}
      </div>
      {error && (
        <span data-field-error className="mt-1 block text-xs text-red-700">
          {error}
        </span>
      )}
    </div>
  );
}

function StateSelect({ name, defaultValue, required, placeholder = "Choose a state" }: { name: string; defaultValue?: string | null; required?: boolean; placeholder?: string }) {
  return (
    <Select name={name} defaultValue={defaultValue ?? ""} required={required}>
      <option value="">{placeholder}</option>
      {NIGERIAN_STATES.map((state) => (
        <option key={state} value={state}>
          {state}
        </option>
      ))}
    </Select>
  );
}

/**
 * The member's details, in the order and with the boxes of Kuun's "KYC FORM - CUSTOMER PROFILE". Used by staff for a
 * new or edited member file and by the client on their sign-up (and fix) link.
 */
export function MemberForm({
  action,
  branches,
  banks,
  member = {},
  requireReason,
  submitLabel,
  pendingLabel = "Saving…",
  children,
}: Props) {
  const [state, formAction, pending] = useFormAction(action, {});
  // "other" is a bank without a CBN code, entered by name.
  const [bankChoice, setBankChoice] = useState(
    member.bank_code ?? (member.bank_name ? "other" : ""),
  );
  // Mr, Mrs or Miss are ticked; anything else is written under "Others", as on the paper form.
  const knownTitle = (TITLES as readonly string[]).includes(member.title ?? "");
  const [titleChoice, setTitleChoice] = useState(member.title ? (knownTitle ? member.title : "Others") : "");
  const [otherTitle, setOtherTitle] = useState(member.title && !knownTitle ? member.title : "");
  const e = state.fieldErrors ?? {};
  const v = (key: keyof Member) => (member[key] as string | null | undefined) ?? "";

  return (
    <form onSubmit={formAction} className="space-y-5">
      <FormError message={state.error} />

      <div className="flex items-center justify-between gap-4 rounded-xl bg-ink px-4 py-3 text-white">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-brand">Silverkuun Cooperative Society Ltd</p>
          <p className="text-base font-bold">KYC form · Customer profile</p>
        </div>
        <p className="hidden max-w-xs text-right text-xs text-zinc-300 sm:block">
          The same boxes as Kuun&rsquo;s paper form. Only the names, mobile, street, LGA, state and NIN must be filled in.
        </p>
      </div>

      {branches && (
        <Field label="Branch" error={e.branch_id}>
          <Select
            name="branch_id"
            defaultValue={
              member.branch_id ?? (branches.length === 1 ? branches[0].id : "")
            }
            required
          >
            <option value="">Choose a branch</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <Section title="Customer profile">
        <div className="sm:col-span-3">
          <span className={e.title ? "text-sm font-medium text-red-800" : "text-sm font-medium text-zinc-800"}>Title</span>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {[...TITLES, "Others"].map((t) => (
              <label
                key={t}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm has-[:checked]:border-ink has-[:checked]:bg-brand-50 has-[:checked]:font-medium"
              >
                <input
                  type="radio"
                  name="title_choice"
                  value={t}
                  checked={titleChoice === t}
                  onChange={() => setTitleChoice(t)}
                  className="accent-ink"
                />
                {t === "Others" ? "Others" : `${t}.`}
              </label>
            ))}
            {titleChoice === "Others" && (
              <Input
                aria-label="Other title"
                value={otherTitle}
                onChange={(ev) => setOtherTitle(ev.target.value)}
                maxLength={30}
                placeholder="Dr, Chief, Alhaji…"
                className="w-44"
                required
              />
            )}
          </div>
          <input type="hidden" name="title" value={titleChoice === "Others" ? otherTitle : titleChoice} />
          {e.title && (
            <span data-field-error className="mt-1 block text-xs text-red-700">
              {e.title}
            </span>
          )}
        </div>
        <Field label="Surname" error={e.last_name}>
          <Input name="last_name" defaultValue={v("last_name")} required />
        </Field>
        <Field label="First name" error={e.first_name}>
          <Input name="first_name" defaultValue={v("first_name")} required />
        </Field>
        <Field label="Other name" error={e.middle_name}>
          <Input name="middle_name" defaultValue={v("middle_name")} />
        </Field>
        <Choices label="Gender" name="gender" options={GENDERS} defaultValue={member.gender} error={e.gender} />
        <Choices
          label="Marital status"
          name="marital_status"
          options={MARITAL_STATUSES}
          defaultValue={member.marital_status}
          error={e.marital_status}
          className="sm:col-span-2"
        />
      </Section>

      <Section title="Residential address" columns={4}>
        <Field label="Street number" error={e.address_street_number}>
          <Input name="address_street_number" maxLength={20} defaultValue={v("address_street_number")} placeholder="12" />
        </Field>
        <div className="sm:col-span-1 lg:col-span-3">
          <Field label="Street name" error={e.address}>
            <Input name="address" defaultValue={v("address")} placeholder="Allen Avenue" required />
          </Field>
        </div>
        <div className="sm:col-span-2 lg:col-span-4">
          <Field label="Nearest bus stop or landmark" error={e.address_landmark} hint="Such as “opposite First Bank”">
            <Input name="address_landmark" maxLength={200} defaultValue={v("address_landmark")} />
          </Field>
        </div>
        <Field label="City or town" error={e.address_city}>
          <Input name="address_city" maxLength={100} defaultValue={v("address_city")} placeholder="Ikeja" />
        </Field>
        <Field label="Local Govt. Area" error={e.address_lga}>
          <Input name="address_lga" maxLength={100} defaultValue={v("address_lga")} required />
        </Field>
        <Field label="State" error={e.address_state}>
          <StateSelect name="address_state" defaultValue={member.address_state} required />
        </Field>
        <Field label="Nationality" error={e.nationality}>
          <Input name="nationality" maxLength={60} defaultValue={v("nationality")} placeholder="Nigerian" />
        </Field>
        <div className="sm:col-span-2 lg:col-span-4">
          <Field label="Business address" error={e.business_address}>
            <Input name="business_address" maxLength={300} defaultValue={v("business_address")} />
          </Field>
        </div>
      </Section>

      <Section title="Contact" columns={2}>
        <Field label="Telephone" error={e.telephone} hint="A landline or second number, if any">
          <Input name="telephone" type="tel" maxLength={30} defaultValue={v("telephone")} />
        </Field>
        <Field label="Mobile" error={e.phone}>
          <Input name="phone" type="tel" defaultValue={v("phone")} required />
        </Field>
        <Field label="Mother's maiden name" error={e.mother_maiden_name}>
          <Input name="mother_maiden_name" maxLength={100} defaultValue={v("mother_maiden_name")} />
        </Field>
        <Field label="Email address" error={e.email}>
          <Input name="email" type="email" defaultValue={v("email")} />
        </Field>
      </Section>

      <Section title="Birth and origin">
        <Field label="Date of birth" error={e.date_of_birth}>
          <Input name="date_of_birth" type="date" defaultValue={v("date_of_birth")} />
        </Field>
        <Field label="Place of birth" error={e.place_of_birth}>
          <Input name="place_of_birth" maxLength={100} defaultValue={v("place_of_birth")} />
        </Field>
        <Field label="Religion" error={e.religion}>
          <Input name="religion" maxLength={60} defaultValue={v("religion")} />
        </Field>
        <div className="sm:col-span-3">
          <Field label="Place of worship and address" error={e.place_of_worship}>
            <Input name="place_of_worship" maxLength={300} defaultValue={v("place_of_worship")} />
          </Field>
        </div>
        <Field label="State of origin" error={e.state_of_origin}>
          <StateSelect name="state_of_origin" defaultValue={member.state_of_origin} placeholder="Not given" />
        </Field>
        <Field label="LGA of origin" error={e.lga_of_origin}>
          <Input name="lga_of_origin" maxLength={100} defaultValue={v("lga_of_origin")} />
        </Field>
      </Section>

      <Section title="Identification" hint="The NIN is required. Fill in any other IDs the customer has.">
        <Field label="National ID card no. (NIN)" error={e.nin} hint="11 digits">
          <Input name="nin" inputMode="numeric" maxLength={11} defaultValue={v("nin")} required />
        </Field>
        <Field label="Driver's licence no." error={e.drivers_licence_no}>
          <Input name="drivers_licence_no" maxLength={40} defaultValue={v("drivers_licence_no")} />
        </Field>
        <Field label="International passport no." error={e.passport_no}>
          <Input name="passport_no" maxLength={40} defaultValue={v("passport_no")} />
        </Field>
        <Field label="PENCOM PIN" error={e.pencom_pin}>
          <Input name="pencom_pin" maxLength={40} defaultValue={v("pencom_pin")} />
        </Field>
        <Field label="Tax ID" error={e.tax_id}>
          <Input name="tax_id" maxLength={40} defaultValue={v("tax_id")} />
        </Field>
        <Field label="Other ID" error={e.other_id} hint="Such as a voter's card, with its number">
          <Input name="other_id" maxLength={100} defaultValue={v("other_id")} />
        </Field>
      </Section>

      <Section title="Occupation">
        <Choices
          label="Home"
          name="residence_status"
          options={RESIDENCE_STATUSES}
          defaultValue={member.residence_status}
          error={e.residence_status}
        />
        <Field label="Occupation" error={e.occupation}>
          <Input name="occupation" maxLength={100} defaultValue={v("occupation")} />
        </Field>
        <Field label="Business category" error={e.business_category}>
          <Input name="business_category" maxLength={100} defaultValue={v("business_category")} />
        </Field>
        <Field label="Business sector" error={e.business_sector}>
          <Input name="business_sector" maxLength={100} defaultValue={v("business_sector")} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Statutory information" error={e.statutory_information}>
            <Input name="statutory_information" maxLength={300} defaultValue={v("statutory_information")} />
          </Field>
        </div>
      </Section>

      <Section title="Employer status">
        <Choices
          label="Employment"
          name="employment_status"
          options={EMPLOYMENT_STATUSES}
          defaultValue={member.employment_status}
          error={e.employment_status}
          className="sm:col-span-3"
        />
        <Field label="Employer's name" error={e.employer_name}>
          <Input name="employer_name" maxLength={200} defaultValue={v("employer_name")} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Employer's business address" error={e.employer_address}>
            <Input name="employer_address" maxLength={300} defaultValue={v("employer_address")} />
          </Field>
        </div>
        <Field label="Country" error={e.employer_country}>
          <Input name="employer_country" maxLength={60} defaultValue={v("employer_country")} placeholder="Nigeria" />
        </Field>
        <Field label="State" error={e.employer_state}>
          <Input name="employer_state" maxLength={100} defaultValue={v("employer_state")} />
        </Field>
        <Field label="LGA" error={e.employer_lga}>
          <Input name="employer_lga" maxLength={100} defaultValue={v("employer_lga")} />
        </Field>
      </Section>

      <Section title="Spouse details" hint="Only if married.">
        <Field label="Surname" error={e.spouse_surname}>
          <Input name="spouse_surname" maxLength={100} defaultValue={v("spouse_surname")} />
        </Field>
        <Field label="First name" error={e.spouse_first_name}>
          <Input name="spouse_first_name" maxLength={100} defaultValue={v("spouse_first_name")} />
        </Field>
        <Field label="Other name" error={e.spouse_other_name}>
          <Input name="spouse_other_name" maxLength={100} defaultValue={v("spouse_other_name")} />
        </Field>
      </Section>

      <Section title="Next of kin">
        <Field label="Surname" error={e.next_of_kin_surname}>
          <Input name="next_of_kin_surname" maxLength={100} defaultValue={v("next_of_kin_surname")} />
        </Field>
        <Field label="First name" error={e.next_of_kin_first_name}>
          <Input name="next_of_kin_first_name" maxLength={100} defaultValue={v("next_of_kin_first_name")} />
        </Field>
        <Field label="Other name" error={e.next_of_kin_other_name}>
          <Input name="next_of_kin_other_name" maxLength={100} defaultValue={v("next_of_kin_other_name")} />
        </Field>
        <div className="sm:col-span-3">
          <Field label="Residential address" error={e.next_of_kin_address}>
            <Input name="next_of_kin_address" maxLength={300} defaultValue={v("next_of_kin_address")} />
          </Field>
        </div>
        <Choices
          label="Gender"
          name="next_of_kin_gender"
          options={GENDERS}
          defaultValue={member.next_of_kin_gender}
          error={e.next_of_kin_gender}
        />
        <Field label="Telephone" error={e.next_of_kin_telephone}>
          <Input name="next_of_kin_telephone" type="tel" maxLength={30} defaultValue={v("next_of_kin_telephone")} />
        </Field>
        <Field label="Mobile" error={e.next_of_kin_phone}>
          <Input name="next_of_kin_phone" type="tel" defaultValue={v("next_of_kin_phone")} />
        </Field>
        <Field label="Relationship" error={e.next_of_kin_relationship}>
          <Input name="next_of_kin_relationship" maxLength={60} defaultValue={v("next_of_kin_relationship")} placeholder="Son, sister…" />
        </Field>
        <Field label="Occupation" error={e.next_of_kin_occupation}>
          <Input name="next_of_kin_occupation" maxLength={100} defaultValue={v("next_of_kin_occupation")} />
        </Field>
      </Section>

      <Section title="Bank account for interest payments">
        <Field label="Bank" error={e.bank_code}>
          <Select
            value={bankChoice}
            onChange={(ev) => setBankChoice(ev.target.value)}
          >
            <option value="">Not given yet</option>
            {banks.map((b) => (
              <option key={b.code} value={b.code}>
                {b.name} ({b.code})
              </option>
            ))}
            <option value="other">Another bank (no CBN code)</option>
          </Select>
          <input
            type="hidden"
            name="bank_code"
            value={bankChoice === "other" ? "" : bankChoice}
          />
        </Field>
        {bankChoice === "other" && (
          <Field label="Bank name" error={e.bank_name}>
            <Input
              name="bank_name"
              defaultValue={member.bank_code ? "" : (member.bank_name ?? "")}
              required
            />
          </Field>
        )}
        <Field
          label="Account number"
          error={e.bank_account_no}
          hint="10 digits"
        >
          <Input
            name="bank_account_no"
            inputMode="numeric"
            maxLength={10}
            defaultValue={member.bank_account_no ?? ""}
            required={Boolean(bankChoice)}
          />
        </Field>
      </Section>

      {requireReason && (
        <Field
          label="Reason for this change"
          error={e.amendment_reason}
          hint="This member is already approved, so the reason is kept in the audit trail."
        >
          <Textarea name="amendment_reason" rows={2} required />
        </Field>
      )}

      {typeof children === "function" ? children(e) : children}

      <Button type="submit" disabled={pending}>
        {pending ? pendingLabel : submitLabel}
      </Button>
    </form>
  );
}
