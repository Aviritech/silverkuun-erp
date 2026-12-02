import { describe, expect, it } from "vitest";
import { addMonths, contributionSchema, fieldErrors, memberRow, memberSchema, planSchema } from "./schemas";

const validMember = {
  branch_id: "20000000-0000-4000-8000-000000000001",
  title: "",
  first_name: " Ada ",
  middle_name: "",
  last_name: "Obi",
  date_of_birth: "",
  gender: "",
  phone: "08030000000",
  email: "",
  address: "1 Marina",
  address_city: "Lagos Island",
  address_lga: "Lagos Island",
  address_state: "Lagos",
  address_landmark: "",
  nin: "12345678901",
  marital_status: "",
  address_street_number: "",
  nationality: "",
  business_address: "",
  telephone: "",
  mother_maiden_name: "",
  place_of_birth: "",
  religion: "",
  place_of_worship: "",
  state_of_origin: "",
  lga_of_origin: "",
  drivers_licence_no: "",
  passport_no: "",
  pencom_pin: "",
  tax_id: "",
  other_id: "",
  residence_status: "",
  occupation: "",
  business_category: "",
  business_sector: "",
  statutory_information: "",
  employment_status: "",
  employer_name: "",
  employer_address: "",
  employer_country: "",
  employer_state: "",
  employer_lga: "",
  spouse_surname: "",
  spouse_first_name: "",
  spouse_other_name: "",
  next_of_kin_surname: "",
  next_of_kin_first_name: "",
  next_of_kin_other_name: "",
  next_of_kin_address: "",
  next_of_kin_gender: "",
  next_of_kin_telephone: "",
  next_of_kin_phone: "",
  next_of_kin_relationship: "",
  next_of_kin_occupation: "",
  bank_code: "",
  bank_name: "",
  bank_account_no: "",
};

describe("memberSchema", () => {
  it("trims text and turns blank optional fields into nulls", () => {
    const parsed = memberSchema.parse(validMember);
    expect(parsed.first_name).toBe("Ada");
    expect(parsed.email).toBeNull();
    expect(parsed.date_of_birth).toBeNull();
  });

  it("checks the bank account number", () => {
    const result = memberSchema.safeParse({ ...validMember, bank_code: "058", bank_account_no: "12345" });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).bank_account_no).toBe("An account number is 10 digits");
  });

  it("asks for the state and LGA, and keeps town and landmark optional", () => {
    const result = memberSchema.safeParse({ ...validMember, address_state: "", address_lga: " " });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrors(result.error).address_state).toBe("Choose the state");
      expect(fieldErrors(result.error).address_lga).toBe("Enter the LGA");
    }
    expect(memberSchema.safeParse({ ...validMember, address_state: "Lagoss" }).success).toBe(false);
    const ok = memberSchema.parse({ ...validMember, address_city: "", address_landmark: " Opposite First Bank " });
    expect(ok.address_city).toBeNull();
    expect(ok.address_landmark).toBe("Opposite First Bank");
    expect(ok.address_state).toBe("Lagos");
  });

  it("takes the KYC form's tick boxes and rejects anything else", () => {
    const ok = memberSchema.parse({ ...validMember, marital_status: "widowed", employment_status: "private_sector", residence_status: "tenant" });
    expect(ok.marital_status).toBe("widowed");
    expect(ok.employment_status).toBe("private_sector");
    expect(memberSchema.safeParse({ ...validMember, marital_status: "engaged" }).success).toBe(false);
    expect(memberSchema.safeParse({ ...validMember, telephone: "123" }).success).toBe(false);
  });

  it("explains an invalid NIN", () => {
    const result = memberSchema.safeParse({ ...validMember, nin: "123" });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).nin).toBe("A NIN is 11 digits");
  });
});

describe("memberRow", () => {
  const base = memberSchema.parse(validMember);

  it("uses the national ID card when no other ID is given", () => {
    const row = memberRow(base);
    expect(row.id_type).toBe("national_id");
    expect(row.id_number).toBe("12345678901");
    expect(row.next_of_kin_name).toBeNull();
  });

  it("prefers the driver's licence, then the passport", () => {
    expect(memberRow({ ...base, drivers_licence_no: "DKA26100AA13", passport_no: "A0001" })).toMatchObject({
      id_type: "drivers_licence",
      id_number: "DKA26100AA13",
    });
    expect(memberRow({ ...base, passport_no: "A0001" })).toMatchObject({ id_type: "international_passport", id_number: "A0001" });
  });

  it("joins the next of kin's names into their full name", () => {
    const row = memberRow({ ...base, next_of_kin_surname: "Olaiya", next_of_kin_first_name: "Olamide", next_of_kin_other_name: "Declan" });
    expect(row.next_of_kin_name).toBe("Olamide Declan Olaiya");
  });
});

describe("planSchema", () => {
  it("checks the interest pay day chosen with the plan", () => {
    const plan = {
      plan_type: "gold",
      contribution_amount: "50000",
      contribution_frequency: "monthly",
      start_date: "2026-05-01",
      maturity_date: "2027-05-01",
    };
    const result = planSchema.safeParse({ ...plan, interest_pay_day: "32" });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).interest_pay_day).toBe("Choose a day from 1 to 31");
    expect(planSchema.parse({ ...plan, interest_pay_day: "15" }).interest_pay_day).toBe(15);
    // Left out for plans paid at maturity; the action decides whether the plan type needs one.
    expect(planSchema.parse({ ...plan, interest_pay_day: "" }).interest_pay_day).toBeNull();
  });

  it("rejects a maturity date before the start date", () => {
    const result = planSchema.safeParse({
      plan_type: "gold",
      contribution_amount: "50000",
      contribution_frequency: "monthly",
      start_date: "2026-05-01",
      maturity_date: "2026-04-01",
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).maturity_date).toMatch(/after the start/);
  });
});

describe("plans with a fixed tenure", () => {
  it("take a tenure instead of a maturity date", () => {
    const result = planSchema.safeParse({
      plan_type: "target",
      contribution_amount: "50000",
      contribution_frequency: "monthly",
      start_date: "2026-05-01",
      maturity_date: "",
      tenure_months: "6",
    });
    expect(result.success && result.data).toMatchObject({ tenure_months: 6, maturity_date: undefined });
  });

  it("need a maturity date or a tenure", () => {
    const result = planSchema.safeParse({
      plan_type: "gold",
      contribution_amount: "50000",
      contribution_frequency: "monthly",
      start_date: "2026-05-01",
      maturity_date: "",
      tenure_months: "",
    });
    expect(result.success).toBe(false);
  });

  it("mature that many months on, kept to the end of a shorter month", () => {
    expect(addMonths("2026-05-01", 3)).toBe("2026-08-01");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonths("2026-10-15", 12)).toBe("2027-10-15");
  });
});

describe("contributionSchema", () => {
  it("rejects future payment dates and non-positive amounts", () => {
    const result = contributionSchema.safeParse({
      member_plan_id: "20000000-0000-4000-8000-000000000001",
      kind: "scheduled",
      amount: "0",
      paid_on: "2999-01-01",
      payment_method: "cash",
      reference: "",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = fieldErrors(result.error);
      expect(errors.amount).toMatch(/above zero/);
      expect(errors.paid_on).toMatch(/future/);
    }
  });
});
