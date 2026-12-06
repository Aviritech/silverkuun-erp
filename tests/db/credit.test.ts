import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { loanSchedule, type ScheduleTerms } from "@/modules/credit/schedule";
import { asUser, createTestDatabase } from "./harness";

const SIG = "data:image/png;base64,iVBORw0KGgo=";
const ADMIN_OFFICER = "00000000-0000-0000-0000-0000000000a1";
const MARKETER = "00000000-0000-0000-0000-0000000000e9";
const BRANCH_MANAGER = "00000000-0000-0000-0000-0000000000b1";
const CREDIT_OFFICER = "00000000-0000-0000-0000-0000000000c1";
const CREDIT_OFFICER_2 = "00000000-0000-0000-0000-0000000000c2";
const ABUJA_OFFICER = "00000000-0000-0000-0000-0000000000c3";
const ANALYST = "00000000-0000-0000-0000-0000000000c4";
const HEAD_OF_CREDIT = "00000000-0000-0000-0000-0000000000c5";
const HEAD_OF_CREDIT_2 = "00000000-0000-0000-0000-0000000000c6";
const ACCOUNTANT = "00000000-0000-0000-0000-0000000000e1";
const ACCOUNTANT_2 = "00000000-0000-0000-0000-0000000000e2";
const CONTROLLER = "00000000-0000-0000-0000-0000000000f1";
const CONFIRMER = "00000000-0000-0000-0000-0000000000e5";
const AUDITOR = "00000000-0000-0000-0000-0000000000d1";
const HEAD_OF_BUSINESS = "00000000-0000-0000-0000-0000000000f5";

let db: PGlite;
let lagos: string;
let abuja: string;
let lagosBank: string;
let memberId: string;
let nin = 40000000000;
let ref = 1;

async function addStaff(id: string, department: string, role: string, branchId: string | null) {
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@kuun.test`]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1::uuid, $1::text, $2, $3)", [
    id,
    `${id}@kuun.test`,
    department,
  ]);
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, $2, $3)", [id, role, branchId]);
}

async function commitAs<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`begin; set local role authenticated; set local request.jwt.claim.sub = '${userId}';`);
  try {
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

const q = <T = Record<string, unknown>>(userId: string, sql: string, params: unknown[] = []) =>
  commitAs(userId, () => db.query<T>(sql, params));

async function approvedMember(): Promise<string> {
  const id = (
    await q<{ id: string }>(
      ADMIN_OFFICER,
      `insert into members (branch_id, first_name, last_name, phone, address, nin, id_type, id_number)
       values ($1, 'Ada', 'Obi', '08030000000', '1 Marina, Lagos', $2, 'national_id', 'A123') returning id`,
      [lagos, String(nin++)],
    )
  ).rows[0].id;
  for (const t of ["kyc_form", "nin_slip", "means_of_id", "utility_bill"]) {
    await q(
      ADMIN_OFFICER,
      `insert into member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes)
       values ($1, $2, $3, 'f.pdf', $4, 'application/pdf', 1000)`,
      [id, lagos, t, `${lagos}/${id}/${t}-${Math.random()}.pdf`],
    );
  }
  await q(ADMIN_OFFICER, "select send_member_to_marketer($1)", [id]);
  await q(MARKETER, "select marketer_review_member($1, null)", [id]);
  await q(ADMIN_OFFICER, "select submit_member($1)", [id]);
  await q(BRANCH_MANAGER, "select approve_member($1, $2)", [id, SIG]);
  return id;
}

type Loan = { id: string; status: string; loan_no: string; branch_id: string };

async function draftLoan(
  fields: Partial<{ amount: number; tenor: number; frequency: string; rate: number; method: string; product: string; member: string }> = {},
  by = BRANCH_MANAGER,
): Promise<Loan> {
  return (
    await q<Loan>(
      by,
      `insert into loans (branch_id, member_id, product_code, phone, address, customer_category, employer_name, monthly_income,
         amount_requested, purpose, tenor_months, repayment_frequency, interest_rate, rate_basis, interest_method, repayment_mode,
         account_officer_id, first_repayment_date)
       values ($1, $2, $3, '08030000000', '1 Marina, Lagos', 'salary_earner', 'Lagos State Govt', 350000, $4, 'School fees', $5, $6,
         $7, 'per_month', $8, 'salary_deduction',
         '00000000-0000-0000-0000-0000000000c1', current_date + 30)
       returning id, status, loan_no, branch_id`,
      [
        lagos,
        fields.member ?? memberId,
        fields.product ?? "personal",
        fields.amount ?? 120000,
        fields.tenor ?? 4,
        fields.frequency ?? "monthly",
        fields.rate ?? 2.5,
        fields.method ?? "flat",
      ],
    )
  ).rows[0];
}

async function completeApplication(loan: Loan, by = CREDIT_OFFICER) {
  await q(
    by,
    `insert into loan_documents (loan_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes)
     values ($1, $2, 'application_form', 'form.pdf', $3, 'application/pdf', 1000)`,
    [loan.id, loan.branch_id, `${loan.branch_id}/${loan.id}/${Math.random()}.pdf`],
  );
  await q(
    by,
    `insert into loan_guarantors (loan_id, branch_id, full_name, phone, address, relationship)
     values ($1, $2, 'Bayo Obi', '08031110000', '2 Marina, Lagos', 'Brother')`,
    [loan.id, loan.branch_id],
  );
}

/** The analyst confirms every guarantor on a submitted application. */
async function confirmGuarantors(loan: Loan) {
  await q(ANALYST, "select confirm_loan_guarantor(id, 'Called the guarantor, who confirmed') from loan_guarantors where loan_id = $1", [loan.id]);
}

/** Takes a loan from draft to approved through the real workflow. */
async function approvedLoan(fields: Parameters<typeof draftLoan>[0] = {}): Promise<Loan> {
  const loan = await draftLoan(fields);
  await completeApplication(loan);
  await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
  await confirmGuarantors(loan);
  await q(ANALYST, "select appraise_loan($1, 'clear', 'CRC', '712', 'low', 'approve', $2, 'Steady salary, low obligations')", [
    loan.id,
    fields.amount ?? 120000,
  ]);
  await q(HEAD_OF_CREDIT, "select decide_loan($1, true, $2, null)", [loan.id, fields.amount ?? 120000]);
  await q(HEAD_OF_BUSINESS, "select business_decide_loan($1, true, null)", [loan.id]);
  return loan;
}

type Txn = { id: string; status: string; branch_id: string; interest_amount: string; journal_entry_id: string | null };

async function attach(by: string, txn: Txn, kind = "supporting") {
  await q(
    by,
    `insert into finance_attachments (transaction_id, branch_id, kind, file_name, storage_path, mime_type, size_bytes)
     values ($1, $2, $3, 'e.pdf', $4, 'application/pdf', 100)`,
    [txn.id, txn.branch_id, kind, `${txn.branch_id}/${txn.id}/${Math.random()}.pdf`],
  );
}

/** Accounts pays the loan out: request, approve, then pay with proof. */
async function disburse(loan: Loan, amount: number, daysAgo = 0) {
  // Applications now carry a first repayment date in the future. A loan paid out in the past (to test arrears) is
  // given the old default instead: the first repayment one period after the payout.
  if (daysAgo > 0) {
    await db.exec("set session_replication_role = replica");
    await db.query("update loans set first_repayment_date = null where id = $1", [loan.id]);
    await db.exec("set session_replication_role = origin");
  }
  const txn = (
    await q<Txn>(
      ACCOUNTANT,
      `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, member_id, loan_id, description, branch_id)
       values ('payment', 'loan_disbursement', current_date - $1::int, $2, $3, $4, $5, 'Disbursement', $6)
       returning id, status, branch_id, interest_amount, journal_entry_id`,
      [daysAgo, amount, lagosBank, memberId, loan.id, lagos],
    )
  ).rows[0];
  await q(ACCOUNTANT, "select submit_finance_transaction($1)", [txn.id]);
  await q(CONTROLLER, "select approve_finance_transaction($1)", [txn.id]);
  await q(AUDITOR, "select audit_approve_payment($1)", [txn.id]);
  await attach(ACCOUNTANT_2, txn, "payment_proof");
  await q(ACCOUNTANT_2, "select pay_finance_transaction($1)", [txn.id]);
  return txn;
}

async function repay(loan: Loan, amount: number, daysAgo = 0): Promise<Txn> {
  const txn = (
    await q<Txn>(
      ACCOUNTANT,
      `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, member_id, loan_id, reference,
         description, branch_id)
       values ('receipt', 'loan_repayment', current_date - $1::int, $2, $3, $4, $5, $6, 'Repayment', $7)
       returning id, status, branch_id, interest_amount, journal_entry_id`,
      [daysAgo, amount, lagosBank, memberId, loan.id, `RPY-${ref++}`, lagos],
    )
  ).rows[0];
  await attach(ACCOUNTANT, txn);
  await q(ACCOUNTANT, "select submit_finance_transaction($1)", [txn.id]);
  await q(CONFIRMER, "select approve_finance_transaction($1)", [txn.id]);
  return (await db.query<Txn>("select id, status, branch_id, interest_amount, journal_entry_id from finance_transactions where id = $1", [txn.id])).rows[0];
}

type Book = {
  status: string;
  outstanding_principal: string;
  outstanding_interest: string;
  principal_repaid: string;
  interest_repaid: string;
  overdue_amount: string;
  missed_repayments: number;
  days_past_due: number;
  remaining_installments: number;
  total_expected: string;
  penalty_outstanding: string;
  penalty_repaid: string;
  late_penalty_rate: string;
};

async function book(loanId: string): Promise<Book> {
  return (await asUser(db, HEAD_OF_CREDIT, (tx) => tx.query<Book>("select * from loan_book where id = $1", [loanId]))).rows[0];
}

beforeAll(async () => {
  db = await createTestDatabase();
  const r1 = await db.query<{ id: string }>("insert into regions (code, name) values ('SW', 'South West') returning id");
  const r2 = await db.query<{ id: string }>("insert into regions (code, name) values ('NC', 'North Central') returning id");
  lagos = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'LAG', 'Lagos') returning id", [r1.rows[0].id])).rows[0].id;
  abuja = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'ABJ', 'Abuja') returning id", [r2.rows[0].id])).rows[0].id;

  await addStaff(ADMIN_OFFICER, "administration", "admin_officer", lagos);
  await addStaff(MARKETER, "administration", "marketer", lagos);
  await addStaff(BRANCH_MANAGER, "branch_operations", "branch_manager", lagos);
  await addStaff(CREDIT_OFFICER, "credit", "credit_officer", lagos);
  await addStaff(CREDIT_OFFICER_2, "credit", "credit_officer", lagos);
  await addStaff(ABUJA_OFFICER, "credit", "credit_officer", abuja);
  await addStaff(ANALYST, "credit", "credit_analyst", null);
  await addStaff(HEAD_OF_CREDIT, "credit", "credit_manager", null);
  await addStaff(HEAD_OF_CREDIT_2, "credit", "credit_manager", null);
  await addStaff(ACCOUNTANT, "accounts", "regional_accountant", lagos);
  await addStaff(ACCOUNTANT_2, "accounts", "regional_accountant", lagos);
  await addStaff(CONTROLLER, "accounts", "financial_controller", null);
  await addStaff(CONFIRMER, "accounts", "receipts_confirmer", null);
  await addStaff(AUDITOR, "internal_audit", "internal_auditor", null);
  await addStaff(HEAD_OF_BUSINESS, "management", "head_of_business", null);

  await db.exec(`insert into ledger_accounts (code, name, account_type, parent_code, cash_flow_class) values ('1131', 'Lagos bank', 'asset', '1130', 'cash');`);
  lagosBank = (
    await db.query<{ id: string }>("insert into bank_accounts (branch_id, name, ledger_account_code) values ($1, 'Lagos', '1131') returning id", [lagos])
  ).rows[0].id;
  memberId = await approvedMember();
});

describe("loan schedules", () => {
  it("spreads flat interest evenly and puts rounding on the last instalment", async () => {
    const { rows } = await db.query<{ installment_no: number; due_date: Date; principal_due: string; interest_due: string }>(
      "select * from loan_schedule(100000, 2.5, 'per_month', 'flat', 'monthly', 3, '2026-01-31')",
    );
    expect(rows.map((r) => [r.principal_due, r.interest_due])).toEqual([
      ["33333.33", "2500.00"],
      ["33333.33", "2500.00"],
      ["33333.34", "2500.00"],
    ]);
    expect(rows.map((r) => r.due_date.toISOString().slice(0, 10))).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("charges reducing-balance interest on what is still owed, with equal instalments", async () => {
    const { rows } = await db.query<{ principal_due: string; interest_due: string }>(
      "select * from loan_schedule(100000, 36, 'per_annum', 'reducing_balance', 'monthly', 6, '2026-01-15')",
    );
    expect(rows).toHaveLength(6);
    expect(rows[0].interest_due).toBe("3000.00");
    expect(rows.reduce((s, r) => s + Number(r.principal_due), 0)).toBeCloseTo(100000, 2);
    const payments = rows.slice(0, 5).map((r) => Number(r.principal_due) + Number(r.interest_due));
    expect(new Set(payments.map((p) => p.toFixed(2))).size).toBe(1);
  });

  it("counts weekly and end-of-term instalments from the tenor", async () => {
    const weekly = await db.query("select * from loan_schedule(50000, 5, 'per_month', 'flat', 'weekly', 3, '2026-01-01')");
    expect(weekly.rows).toHaveLength(13);
    const bullet = await db.query<{ principal_due: string; interest_due: string }>(
      "select * from loan_schedule(50000, 5, 'per_month', 'flat', 'end_of_term', 3, '2026-01-01')",
    );
    expect(bullet.rows).toEqual([expect.objectContaining({ principal_due: "50000.00", interest_due: "7500.00" })]);
  });
});

describe("schedule preview", () => {
  it("matches the database schedule the loan will actually get", async () => {
    const cases: ScheduleTerms[] = [
      { principal: 300000, interestRate: 2.5, rateBasis: "per_month", interestMethod: "flat", frequency: "monthly", tenorMonths: 6, start: "2026-01-31" },
      { principal: 1000000, interestRate: 36, rateBasis: "per_annum", interestMethod: "reducing_balance", frequency: "monthly", tenorMonths: 12, start: "2026-03-15" },
      { principal: 250000, interestRate: 3, rateBasis: "per_month", interestMethod: "reducing_balance", frequency: "weekly", tenorMonths: 3, start: "2026-05-01" },
      { principal: 500000, interestRate: 2, rateBasis: "per_month", interestMethod: "flat", frequency: "quarterly", tenorMonths: 9, start: "2026-02-28", firstDue: "2026-06-01" },
      { principal: 80000, interestRate: 5, rateBasis: "per_month", interestMethod: "flat", frequency: "end_of_term", tenorMonths: 2, start: "2026-07-10" },
    ];
    for (const t of cases) {
      const sql = await db.query<{ installment_no: number; due_date: string; principal_due: string; interest_due: string }>(
        "select installment_no, to_char(due_date, 'YYYY-MM-DD') as due_date, principal_due, interest_due from loan_schedule($1, $2, $3, $4, $5, $6, $7, $8)",
        [t.principal, t.interestRate, t.rateBasis, t.interestMethod, t.frequency, t.tenorMonths, t.start, t.firstDue ?? null],
      );
      const expected = sql.rows.map((r) => ({ ...r, principal_due: Number(r.principal_due), interest_due: Number(r.interest_due) }));
      expect(loanSchedule(t)).toEqual(expected);
    }
  });
});

describe("loan applications", () => {
  it("are raised only for approved members, within the product's limits", async () => {
    await expect(draftLoan({ amount: 10 })).rejects.toThrow(/Personal loan loans are between/);
    await expect(draftLoan({ tenor: 24 })).rejects.toThrow(/at most 12 months/);
    const draftMember = (
      await q<{ id: string }>(
        ADMIN_OFFICER,
        `insert into members (branch_id, first_name, last_name, phone, address, nin, id_type, id_number)
         values ($1, 'New', 'Person', '08030000001', 'Ikeja', $2, 'national_id', 'B1') returning id`,
        [lagos, String(nin++)],
      )
    ).rows[0].id;
    await expect(draftLoan({ member: draftMember })).rejects.toThrow(/approved members/);
  });

  it("are started only by the Branch Manager, with a first repayment date", async () => {
    await expect(draftLoan({}, CREDIT_OFFICER)).rejects.toThrow(/row-level security/);
    await expect(
      q(
        BRANCH_MANAGER,
        `insert into loans (branch_id, member_id, product_code, phone, address, customer_category, amount_requested, purpose,
           tenor_months, repayment_frequency, interest_rate, rate_basis, interest_method, repayment_mode, account_officer_id)
         values ($1, $2, 'personal', '08030000002', 'Lagos', 'salary_earner', 120000, 'Fees', 4, 'monthly', 2.5, 'per_month', 'flat',
           'salary_deduction', $3)`,
        [lagos, memberId, CREDIT_OFFICER],
      ),
    ).rejects.toThrow(/first repayment date/);
    const loan = await draftLoan();
    // The account officer completes and submits what the Branch Manager started.
    await q(CREDIT_OFFICER, "update loans set purpose = 'School fees and books' where id = $1", [loan.id]);
    // The Branch Manager can upload the applicant's passport photograph and the other documents.
    const doc = (kind: string) =>
      q(
        BRANCH_MANAGER,
        `insert into loan_documents (loan_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes)
         values ($1, $2, $3, 'p.jpg', $4, 'image/jpeg', 1000)`,
        [loan.id, loan.branch_id, kind, `${loan.branch_id}/${loan.id}/${Math.random()}.jpg`],
      );
    await doc("passport_photo");
    await doc("bank_statement");
    await completeApplication(loan);
    await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
  });

  it("can have the Branch Manager as the loan officer, from start to submission", async () => {
    const loan = (
      await q<Loan>(
        BRANCH_MANAGER,
        `insert into loans (branch_id, member_id, product_code, phone, address, customer_category, amount_requested, purpose,
           tenor_months, repayment_frequency, interest_rate, rate_basis, interest_method, repayment_mode, first_repayment_date)
         values ($1, $2, 'personal', '08030000002', 'Lagos', 'salary_earner', 120000, 'Fees', 4, 'monthly', 2.5, 'per_month', 'flat',
           'salary_deduction', current_date + 30)
         returning id, status, loan_no, branch_id, account_officer_id`,
        [lagos, memberId],
      )
    ).rows[0] as Loan & { account_officer_id: string };
    expect(loan.account_officer_id).toBe(BRANCH_MANAGER);
    await completeApplication(loan, BRANCH_MANAGER);
    await q(BRANCH_MANAGER, "select submit_loan($1)", [loan.id]);
    const after = await q<{ status: string }>(HEAD_OF_CREDIT, "select status from loans where id = $1", [loan.id]);
    expect(after.rows[0].status).toBe("submitted");
    // They are one of the account officers the Head of Credit can reassign loans to.
    const officers = await q<{ id: string }>(BRANCH_MANAGER, "select id from credit_officers() where id = $1", [BRANCH_MANAGER]);
    expect(officers.rows).toHaveLength(1);
  });

  it("can be for someone who is not a member, named on the application", async () => {
    const insert = (name: string | null) =>
      q<Loan & { member_id: string | null }>(
        BRANCH_MANAGER,
        `insert into loans (branch_id, member_id, applicant_name, applicant_bank_name, applicant_bank_account_no, product_code, phone,
           address, customer_category, amount_requested, purpose, tenor_months, repayment_frequency, interest_rate, rate_basis,
           interest_method, repayment_mode, account_officer_id, first_repayment_date)
         values ($1, null, $2, 'Access Bank', '0123456789', 'personal', '08030000002', 'Lagos', 'business_owner', 120000, 'Stock', 4,
           'monthly', 2.5, 'per_month', 'flat', 'bank_transfer', $3, current_date + 30)
         returning id, status, loan_no, branch_id, member_id`,
        [lagos, name, CREDIT_OFFICER],
      );
    await expect(insert(null)).rejects.toThrow(/applicant's full name/);
    const loan = (await insert("Tolu Bankole")).rows[0];
    expect(loan.member_id).toBeNull();
    expect(loan.loan_no).toMatch(/^LN-LAG-/);
    const row = await q<{ member_name: string }>(HEAD_OF_CREDIT, "select member_name from loan_book where id = $1", [loan.id]);
    expect(row.rows[0].member_name).toBe("Tolu Bankole");
    // It goes through the same approvals and is paid out without a member on the money.
    await completeApplication(loan);
    await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
    await confirmGuarantors(loan);
    await q(ANALYST, "select appraise_loan($1, 'clear', null, null, 'low', 'approve', 120000, 'Steady trade income, good references')", [loan.id]);
    await q(HEAD_OF_CREDIT, "select decide_loan($1, true, 120000, null)", [loan.id]);
    await q(HEAD_OF_BUSINESS, "select business_decide_loan($1, true, null)", [loan.id]);
    const queued = await q(ACCOUNTANT, "select member_name from loans_awaiting_disbursement where id = $1", [loan.id]);
    expect(queued.rows[0]).toMatchObject({ member_name: "Tolu Bankole" });
    const txn = (
      await q<Txn>(
        ACCOUNTANT,
        `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, loan_id, description, branch_id)
         values ('payment', 'loan_disbursement', current_date, 120000, $1, $2, 'Disbursement', $3)
         returning id, status, branch_id, interest_amount, journal_entry_id`,
        [lagosBank, loan.id, lagos],
      )
    ).rows[0];
    await q(ACCOUNTANT, "select submit_finance_transaction($1)", [txn.id]);
    await q(CONTROLLER, "select approve_finance_transaction($1)", [txn.id]);
    await q(AUDITOR, "select audit_approve_payment($1)", [txn.id]);
    await attach(ACCOUNTANT_2, txn, "payment_proof");
    await q(ACCOUNTANT_2, "select pay_finance_transaction($1)", [txn.id]);
    const after = await q<{ status: string }>(HEAD_OF_CREDIT, "select status from loans where id = $1", [loan.id]);
    expect(after.rows[0].status).toBe("active");
  });

  it("need documents and a guarantor before they go for appraisal", async () => {
    const loan = await draftLoan();
    expect(loan.loan_no).toMatch(/^LN-LAG-\d{6}$/);
    await expect(q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id])).rejects.toThrow(/upload the signed application form/);
    await q(
      CREDIT_OFFICER,
      `insert into loan_documents (loan_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes)
       values ($1, $2, 'application_form', 'form.pdf', $3, 'application/pdf', 1000)`,
      [loan.id, loan.branch_id, `${loan.branch_id}/${loan.id}/form.pdf`],
    );
    await expect(q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id])).rejects.toThrow(/at least one guarantor/);
  });

  it("asks for a proforma invoice on asset finance", async () => {
    const loan = await draftLoan({ product: "asset", amount: 300000 });
    await completeApplication(loan);
    await expect(q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id])).rejects.toThrow(/proforma invoice/);
  });

  it("keep preparing, appraising and approving with different people", async () => {
    const loan = await draftLoan();
    await completeApplication(loan);
    await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
    await expect(q(CREDIT_OFFICER, "update loans set purpose = 'Changed' where id = $1", [loan.id]).then((r) => r.affectedRows)).resolves.toBe(0);
    await expect(
      q(CREDIT_OFFICER, "select appraise_loan($1, 'clear', null, null, 'low', 'approve', 100000, 'Looks fine')", [loan.id]),
    ).rejects.toThrow(/loan not found/);
    await expect(q(HEAD_OF_CREDIT, "select decide_loan($1, true, 100000, null)", [loan.id])).rejects.toThrow(/only appraised/);
    await confirmGuarantors(loan);
    await q(ANALYST, "select appraise_loan($1, 'clear', 'CRC', '700', 'medium', 'approve', 100000, 'Salary covers the instalment')", [
      loan.id,
    ]);
    await expect(q(ANALYST, "select decide_loan($1, true, 100000, null)", [loan.id])).rejects.toThrow(/loan not found/);
    await expect(q(HEAD_OF_CREDIT, "select decide_loan($1, true, 200000, null)", [loan.id])).rejects.toThrow(/no more than the amount requested/);
    const decided = await q<{ status: string; approved_amount: string }>(
      HEAD_OF_CREDIT,
      "select status, approved_amount from decide_loan($1, true, 100000, 'Approved at the recommended amount')",
      [loan.id],
    );
    expect(decided.rows[0]).toEqual({ status: "credit_approved", approved_amount: "100000.00" });

    // Then the Head of Business, who must be someone other than the Head of Credit, before Accounts can pay it out.
    await expect(q(HEAD_OF_CREDIT, "select business_decide_loan($1, true, null)", [loan.id])).rejects.toThrow(/loan not found/);
    await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'head_of_business', null)", [HEAD_OF_CREDIT]);
    await expect(q(HEAD_OF_CREDIT, "select business_decide_loan($1, true, null)", [loan.id])).rejects.toThrow(/someone else/);
    await db.query("delete from staff_roles where staff_id = $1 and role_code = 'head_of_business'", [HEAD_OF_CREDIT]);
    const awaiting = await asUser(db, ACCOUNTANT, (tx) => tx.query("select id from loans_awaiting_disbursement where id = $1", [loan.id]));
    expect(awaiting.rows).toHaveLength(0);
    const final = await q<{ status: string; business_approved_by: string }>(
      HEAD_OF_BUSINESS,
      "select status, business_approved_by from business_decide_loan($1, true, 'Fits the business plan')",
      [loan.id],
    );
    expect(final.rows[0]).toEqual({ status: "approved", business_approved_by: HEAD_OF_BUSINESS });
  });

  it("lets the Head of Business return or reject what the Head of Credit approved", async () => {
    const toBusiness = async () => {
      const loan = await draftLoan();
      await completeApplication(loan);
      await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
      await confirmGuarantors(loan);
      await q(ANALYST, "select appraise_loan($1, 'clear', 'CRC', '700', 'low', 'approve', 120000, 'Salary covers the instalment')", [loan.id]);
      await q(HEAD_OF_CREDIT, "select decide_loan($1, true, 120000, null)", [loan.id]);
      return loan;
    };
    const returned = await toBusiness();
    await expect(q(HEAD_OF_CREDIT, "select return_loan($1, 'Second thoughts')", [returned.id])).rejects.toThrow(/with the Head of Business/);
    await q(HEAD_OF_BUSINESS, "select return_loan($1, 'Reduce the tenor to three months')", [returned.id]);
    const row = await db.query("select status, approved_amount, approved_by from loans where id = $1", [returned.id]);
    expect(row.rows[0]).toEqual({ status: "returned", approved_amount: null, approved_by: null });

    const rejected = await toBusiness();
    await expect(q(HEAD_OF_BUSINESS, "select business_decide_loan($1, false, '')", [rejected.id])).rejects.toThrow(/reason for rejecting/);
    const r = await q<{ status: string }>(HEAD_OF_BUSINESS, "select status from business_decide_loan($1, false, 'Sector exposure is too high')", [
      rejected.id,
    ]);
    expect(r.rows[0].status).toBe("rejected");
  });

  it("need every guarantor confirmed by someone other than the officer before appraisal", async () => {
    const loan = await draftLoan();
    await completeApplication(loan);
    // Confirmation can't be typed in while preparing.
    await q(CREDIT_OFFICER, "update loan_guarantors set confirmed_by = $2, confirmed_at = now() where loan_id = $1", [loan.id, CREDIT_OFFICER]);
    expect((await db.query("select confirmed_at from loan_guarantors where loan_id = $1", [loan.id])).rows[0]).toEqual({ confirmed_at: null });
    await expect(
      q(ANALYST, "select confirm_loan_guarantor(id, 'Called them') from loan_guarantors where loan_id = $1", [loan.id]),
    ).rejects.toThrow(/while the application is being appraised/);

    await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
    await expect(
      q(ANALYST, "select appraise_loan($1, 'clear', 'CRC', '700', 'low', 'approve', 100000, 'Salary covers the instalment')", [loan.id]),
    ).rejects.toThrow(/confirm every guarantor/);
    await expect(
      q(CREDIT_OFFICER, "select confirm_loan_guarantor(id, 'Called them') from loan_guarantors where loan_id = $1", [loan.id]),
    ).rejects.toThrow(/not found/);
    await expect(q(ANALYST, "select confirm_loan_guarantor(id, '') from loan_guarantors where loan_id = $1", [loan.id])).rejects.toThrow(
      /how you confirmed/,
    );
    await confirmGuarantors(loan);
    const g = await db.query("select confirmed_by, confirmation_note from loan_guarantors where loan_id = $1", [loan.id]);
    expect(g.rows[0]).toEqual({ confirmed_by: ANALYST, confirmation_note: "Called the guarantor, who confirmed" });
    await q(ANALYST, "select appraise_loan($1, 'clear', 'CRC', '700', 'low', 'approve', 100000, 'Salary covers the instalment')", [loan.id]);

    // If the application comes back and the officer changes a guarantor, it must be confirmed again.
    await q(HEAD_OF_CREDIT, "select return_loan($1, 'Check the guarantor''s address')", [loan.id]);
    await q(CREDIT_OFFICER, "update loan_guarantors set address = '3 Marina, Lagos' where loan_id = $1", [loan.id]);
    expect((await db.query("select confirmed_at from loan_guarantors where loan_id = $1", [loan.id])).rows[0]).toEqual({ confirmed_at: null });
  });

  it("can be returned with a reason, corrected and sent again, or rejected", async () => {
    const loan = await draftLoan();
    await completeApplication(loan);
    await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
    await expect(q(ANALYST, "select return_loan($1, '')", [loan.id])).rejects.toThrow(/say what needs correcting/);
    await q(ANALYST, "select return_loan($1, 'Attach the latest payslip')", [loan.id]);
    await q(CREDIT_OFFICER, "update loans set purpose = 'School fees and books' where id = $1", [loan.id]);
    await q(CREDIT_OFFICER, "select submit_loan($1)", [loan.id]);
    await confirmGuarantors(loan);
    await q(ANALYST, "select appraise_loan($1, 'adverse', 'CRC', '410', 'high', 'decline', null, 'Two loans in default elsewhere')", [loan.id]);
    await expect(q(HEAD_OF_CREDIT, "select decide_loan($1, false, null, '')", [loan.id])).rejects.toThrow(/reason for rejecting/);
    const rejected = await q<{ status: string }>(HEAD_OF_CREDIT, "select status from decide_loan($1, false, null, 'Adverse bureau report')", [
      loan.id,
    ]);
    expect(rejected.rows[0].status).toBe("rejected");
  });

  it("stay within the officer's branch, and are read-only to auditors", async () => {
    const loan = await draftLoan();
    const seen = await asUser(db, ABUJA_OFFICER, (tx) => tx.query("select id from loans where id = $1", [loan.id]));
    expect(seen.rows).toHaveLength(0);
    const audited = await asUser(db, AUDITOR, (tx) => tx.query("select id from loans where id = $1", [loan.id]));
    expect(audited.rows).toHaveLength(1);
    await expect(draftLoan({}, AUDITOR)).rejects.toThrow(/row-level security|account officer/);
  });
});

describe("disbursement through Accounts", () => {
  it("pays out exactly the approved amount, then activates the loan with its schedule", async () => {
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    const awaiting = await asUser(db, ACCOUNTANT, (tx) => tx.query("select id from loans_awaiting_disbursement where id = $1", [loan.id]));
    expect(awaiting.rows).toHaveLength(1);

    await expect(disburse(loan, 100000)).rejects.toThrow(/approved amount of ₦120,000.00/);
    const txn = await disburse(loan, 120000);

    const row = (
      await asUser(db, CREDIT_OFFICER, (tx) =>
        tx.query<{ status: string; disbursement_status: string; schedule_version: number; maturity_date: Date }>(
          "select status, disbursement_status, schedule_version, maturity_date from loans where id = $1",
          [loan.id],
        ),
      )
    ).rows[0];
    expect(row).toMatchObject({ status: "active", disbursement_status: "posted", schedule_version: 1 });
    const schedule = await asUser(db, CREDIT_OFFICER, (tx) =>
      tx.query<{ principal_due: string; interest_due: string }>(
        "select principal_due, interest_due from loan_schedule_status where loan_id = $1 order by installment_no",
        [loan.id],
      ),
    );
    expect(schedule.rows).toHaveLength(4);
    expect(schedule.rows[0]).toEqual({ principal_due: "30000.00", interest_due: "3000.00" });

    const lines = await db.query<{ account_code: string; debit: string; credit: string }>(
      `select l.account_code, l.debit, l.credit from journal_lines l join finance_transactions t on t.journal_entry_id = l.entry_id
       where t.id = $1 order by l.line_no`,
      [txn.id],
    );
    expect(lines.rows).toEqual([
      { account_code: "1210", debit: "120000.00", credit: "0.00" },
      { account_code: "1131", debit: "0.00", credit: "120000.00" },
    ]);
    await expect(disburse(loan, 120000)).rejects.toThrow(/only approved loans can be paid out/);
  });
});

describe("repayments", () => {
  it("are split into interest and principal by the database, and close the loan when fully paid", async () => {
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000);

    // Instalments are 30,000 principal + 3,000 interest. 4,000 pays the first instalment's interest and 1,000 principal.
    const first = await repay(loan, 4000);
    expect(first).toMatchObject({ status: "posted", interest_amount: "3000.00" });
    const lines = await db.query<{ account_code: string; credit: string }>(
      "select account_code, credit from journal_lines where entry_id = $1 and credit > 0 order by line_no",
      [first.journal_entry_id],
    );
    expect(lines.rows).toEqual([
      { account_code: "1210", credit: "1000.00" },
      { account_code: "4100", credit: "3000.00" },
    ]);
    let position = await book(loan.id);
    expect(position).toMatchObject({ outstanding_principal: "119000.00", outstanding_interest: "9000.00", interest_repaid: "3000.00" });

    await expect(repay(loan, 200000)).rejects.toThrow(/more than the ₦128,000.00 still owed/);

    // 32,000 finishes instalment one (29,000 principal) and pays instalment two's interest.
    const second = await repay(loan, 32000);
    expect(second.interest_amount).toBe("3000.00");
    await repay(loan, 96000);
    position = await book(loan.id);
    expect(position).toMatchObject({ status: "closed", outstanding_principal: "0.00", outstanding_interest: "0.00", total_expected: "132000.00" });
  });

  it("reopens a closed loan when Accounts reverses a repayment", async () => {
    const loan = await approvedLoan({ amount: 60000, tenor: 2 });
    await disburse(loan, 60000);
    const all = await repay(loan, 63000);
    expect((await book(loan.id)).status).toBe("closed");
    const entry = (await db.query<{ journal_entry_id: string }>("select journal_entry_id from finance_transactions where id = $1", [all.id])).rows[0];
    await q(CONTROLLER, "select reverse_journal_entry($1, 'Bounced transfer')", [entry.journal_entry_id]);
    expect(await book(loan.id)).toMatchObject({ status: "active", outstanding_principal: "60000.00", outstanding_interest: "3000.00" });
  });

  it("shows arrears: amount overdue, missed repayments and days past due, and flags them for Internal Audit", async () => {
    const loan = await approvedLoan({ amount: 90000, tenor: 3 });
    await disburse(loan, 90000, 75);
    // Two instalments of 32,250 fell due 45 and 15 days ago; 10,000 was paid.
    await repay(loan, 10000, 40);
    const position = await book(loan.id);
    expect(position).toMatchObject({ missed_repayments: 2, days_past_due: expect.any(Number), overdue_amount: "54500.00" });
    expect(position.days_past_due).toBeGreaterThanOrEqual(43);
    const exceptions = await asUser(db, AUDITOR, (tx) =>
      tx.query<{ category: string; severity: string }>("select category, severity from audit_exceptions() where record_id = $1", [loan.id]),
    );
    expect(exceptions.rows).toEqual([{ category: "overdue_loan", severity: "medium" }]);
    const ops = await asUser(db, AUDITOR, (tx) =>
      tx.query<{ loans_disbursed_total: string }>(
        "select sum(loans_disbursed_total)::text as loans_disbursed_total from branch_operations(current_date - 100, current_date)",
      ),
    );
    expect(Number(ops.rows[0].loans_disbursed_total)).toBeGreaterThanOrEqual(90000);
  });
});

describe("restructuring", () => {
  it("is requested by the Head of Credit, approved by the Head of Business, and reschedules what is still owed", async () => {
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    await repay(loan, 33000, 5);
    const firstDue = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const terms = "6, 'monthly', 2.5, 'per_month', 'flat', $2, 'Customer lost overtime pay'";
    await expect(q(CREDIT_OFFICER, `select id from request_loan_restructure($1, ${terms})`, [loan.id, firstDue])).rejects.toThrow(
      /only the Head of Credit/,
    );
    const request = (await q<{ id: string }>(HEAD_OF_CREDIT, `select id from request_loan_restructure($1, ${terms})`, [loan.id, firstDue])).rows[0];
    // Another Head of Credit can't approve it: it needs the Head of Business.
    await expect(q(HEAD_OF_CREDIT_2, "select decide_loan_restructure($1, true, null)", [request.id])).rejects.toThrow(/only the Head of Business/);
    await expect(q(CREDIT_OFFICER, "select decide_loan_restructure($1, true, null)", [request.id])).rejects.toThrow(/only the Head of Business/);
    await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'head_of_business', null)", [HEAD_OF_CREDIT]);
    await expect(q(HEAD_OF_CREDIT, "select decide_loan_restructure($1, true, null)", [request.id])).rejects.toThrow(/someone else/);
    await db.query("delete from staff_roles where staff_id = $1 and role_code = 'head_of_business'", [HEAD_OF_CREDIT]);

    await q(HEAD_OF_BUSINESS, "select decide_loan_restructure($1, true, 'Agreed with the customer')", [request.id]);

    const position = await book(loan.id);
    expect(position).toMatchObject({ status: "active", outstanding_principal: "90000.00", remaining_installments: 6, penalty_outstanding: "0.00" });
    // Earlier repayments still count towards what the customer has paid in total.
    expect(position.principal_repaid).toBe("30000.00");
    const restructure = (
      await asUser(db, AUDITOR, (tx) =>
        tx.query<{ status: string; outstanding_principal: string; carried_penalty: string; decided_by: string }>(
          "select status, outstanding_principal, carried_penalty, decided_by from loan_restructures where id = $1",
          [request.id],
        ),
      )
    ).rows[0];
    expect(restructure).toEqual({ status: "approved", outstanding_principal: "90000.00", carried_penalty: "0.00", decided_by: HEAD_OF_BUSINESS });
  });

  it("can be declined by the Head of Business with a reason", async () => {
    const loan = await approvedLoan({ amount: 60000, tenor: 2 });
    await disburse(loan, 60000);
    const firstDue = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const request = (
      await q<{ id: string }>(HEAD_OF_CREDIT, "select id from request_loan_restructure($1, 4, 'monthly', 2.5, 'per_month', 'flat', $2, 'Asked for more time')", [
        loan.id,
        firstDue,
      ])
    ).rows[0];
    await expect(q(HEAD_OF_BUSINESS, "select decide_loan_restructure($1, false, '')", [request.id])).rejects.toThrow(/reason for declining/);
    const r = await q<{ status: string }>(HEAD_OF_BUSINESS, "select status from decide_loan_restructure($1, false, 'Customer is already in arrears')", [request.id]);
    expect(r.rows[0].status).toBe("rejected");
  });
});

describe("late repayment penalty", () => {
  it("no longer builds up by itself", async () => {
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    expect(await book(loan.id)).toMatchObject({ overdue_amount: "33000.00", penalty_outstanding: "0.00", late_penalty_rate: "0.0000" });
  });

  it("is applied by the Head of Credit, as a percentage of what is overdue or an amount, and paid after the overdue instalments", async () => {
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    const apply = (by: string, rate: number | null, amount: number | null, reason = "Ignored three reminders") =>
      q<{ charge_no: string; amount: string; overdue_amount: string }>(
        by,
        "select charge_no, amount, overdue_amount from apply_loan_penalty($1, $2, $3, $4)",
        [loan.id, rate, amount, reason],
      );
    await disburse(loan, 120000, 0);
    await expect(apply(HEAD_OF_CREDIT, 10, null)).rejects.toThrow(/nothing overdue/);
    await db.query("update loan_installments set due_date = due_date - 40 where loan_id = $1", [loan.id]);
    await expect(apply(CREDIT_OFFICER, 10, null)).rejects.toThrow(/only the Head of Credit/);
    await expect(apply(HEAD_OF_CREDIT, 10, 500)).rejects.toThrow(/either a percentage/);
    await expect(apply(HEAD_OF_CREDIT, null, null)).rejects.toThrow(/either a percentage/);
    await expect(apply(HEAD_OF_CREDIT, 10, null, "x")).rejects.toThrow(/say why/);
    await expect(q(HEAD_OF_CREDIT, "insert into loan_penalty_charges (charge_no, loan_id, branch_id, schedule_version, charged_on, overdue_amount, amount, reason, charged_by) values ('X', $1, $2, 1, current_date, 1, 1, 'Typed in', $3)", [loan.id, lagos, HEAD_OF_CREDIT])).rejects.toThrow();

    const charge = (await apply(HEAD_OF_CREDIT, 10, null)).rows[0];
    expect(charge).toMatchObject({ amount: "3300.00", overdue_amount: "33000.00" });
    expect(charge.charge_no).toMatch(/^PEN-\d{6}$/);
    expect(await book(loan.id)).toMatchObject({ penalty_outstanding: "3300.00" });

    // A payment covers the overdue instalment first, then the penalty, then what isn't due yet.
    const txn = await repay(loan, 33000 + 3300 + 1000);
    expect(txn).toMatchObject({ status: "posted", interest_amount: "4000.00" });
    const split = (await db.query<{ penalty_amount: string }>("select penalty_amount from finance_transactions where id = $1", [txn.id])).rows[0];
    expect(split.penalty_amount).toBe("3300.00");
    const lines = await db.query<{ account_code: string; credit: string }>(
      "select account_code, credit from journal_lines where entry_id = $1 and credit > 0 order by line_no",
      [txn.journal_entry_id],
    );
    expect(lines.rows).toEqual([
      { account_code: "1210", credit: "30000.00" },
      { account_code: "4100", credit: "4000.00" },
      { account_code: "4150", credit: "3300.00" },
    ]);
    expect(await book(loan.id)).toMatchObject({ penalty_outstanding: "0.00", penalty_repaid: "3300.00" });
  });

  it("can be withdrawn by the Head of Credit until it is paid", async () => {
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    const first = (await q<{ id: string }>(HEAD_OF_CREDIT, "select id from apply_loan_penalty($1, null, 500, 'Paid late again')", [loan.id])).rows[0];
    await expect(q(CREDIT_OFFICER, "select withdraw_loan_penalty($1, 'Applied by mistake')", [first.id])).rejects.toThrow(/only the Head of Credit/);
    await expect(q(HEAD_OF_CREDIT_2, "select withdraw_loan_penalty($1, '')", [first.id])).rejects.toThrow(/say why/);
    await q(HEAD_OF_CREDIT_2, "select withdraw_loan_penalty($1, 'Applied by mistake')", [first.id]);
    expect(await book(loan.id)).toMatchObject({ penalty_outstanding: "0.00" });
    await expect(q(HEAD_OF_CREDIT, "select withdraw_loan_penalty($1, 'Applied by mistake')", [first.id])).rejects.toThrow(/already been withdrawn/);

    const second = (await q<{ id: string }>(HEAD_OF_CREDIT, "select id from apply_loan_penalty($1, null, 700, 'Paid late again')", [loan.id])).rows[0];
    await repay(loan, 33000 + 700);
    await expect(q(HEAD_OF_CREDIT, "select withdraw_loan_penalty($1, 'Customer complained')", [second.id])).rejects.toThrow(/already been paid/);
  });

  it("keeps the loan open until the penalty is paid", async () => {
    const loan = await approvedLoan({ amount: 60000, tenor: 2 });
    await disburse(loan, 60000, 75);
    await q(HEAD_OF_CREDIT, "select apply_loan_penalty($1, null, 1000, 'Both instalments missed')", [loan.id]);
    await expect(repay(loan, 64001)).rejects.toThrow(/more than the ₦64,000.00/);
    await repay(loan, 63000);
    expect(await book(loan.id)).toMatchObject({ status: "active", outstanding_principal: "0.00", penalty_outstanding: "1000.00" });
    await repay(loan, 1000);
    expect(await book(loan.id)).toMatchObject({ status: "closed", penalty_outstanding: "0.00", penalty_repaid: "1000.00" });
  });
});

describe("reminders", () => {
  it("are recorded by the account officer for active loans only", async () => {
    const draft = await draftLoan();
    await expect(
      q(CREDIT_OFFICER, "insert into loan_reminders (loan_id, branch_id, kind, channel) values ($1, $2, 'upcoming', 'sms')", [draft.id, lagos]),
    ).rejects.toThrow(/active loans/);
    const loan = await approvedLoan();
    await disburse(loan, 120000);
    await q(CREDIT_OFFICER_2, "insert into loan_reminders (loan_id, branch_id, kind, channel, note) values ($1, $2, 'upcoming', 'call', 'Will pay Friday')", [
      loan.id,
      lagos,
    ]);
    const seen = await asUser(db, CREDIT_OFFICER, (tx) => tx.query("select * from loan_reminders where loan_id = $1", [loan.id]));
    expect(seen.rows).toHaveLength(1);
    await expect(
      q(HEAD_OF_CREDIT_2, "insert into loan_reminders (loan_id, branch_id, kind, channel) values ($1, $2, 'upcoming', 'sms')", [loan.id, abuja]),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("overdue repayments taken from savings", () => {
  const recover = async () => (await db.query<{ n: number }>("select app.recover_loan_arrears_from_savings() as n")).rows[0].n;

  /** A new member with active plans holding the given verified savings, oldest plan first. Loans then go to this member. */
  async function saverWith(...savings: number[]): Promise<string[]> {
    memberId = await approvedMember();
    const plans: string[] = [];
    for (const [i, amount] of savings.entries()) {
      const plan = (
        await q<{ id: string }>(
          ADMIN_OFFICER,
          `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date)
           values ($1, $2, 'gold', 5000, 'monthly', $3, '2027-06-01') returning id`,
          [memberId, lagos, `2026-0${i + 1}-01`],
        )
      ).rows[0].id;
      const c = (
        await q<{ id: string }>(
          ADMIN_OFFICER,
          `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
           values ($1, $2, $3, 'scheduled', $4, '2026-07-01', 'cash') returning id`,
          [plan, memberId, lagos, amount],
        )
      ).rows[0].id;
      await q(BRANCH_MANAGER, "select verify_contribution($1)", [c]);
      plans.push(plan);
    }
    return plans;
  }
  const savingsOf = async (plan: string) =>
    (await db.query<{ s: string }>("select app.plan_savings($1) as s", [plan])).rows[0].s;

  it("takes the overdue instalment from the oldest plan first, then the next, with the journal and loan updated, and no penalty", async () => {
    const [older, newer] = await saverWith(10000, 50000);
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    // A penalty the Head of Credit applied isn't taken from savings.
    await q(HEAD_OF_CREDIT, "select apply_loan_penalty($1, null, 500, 'Missed the first instalment')", [loan.id]);

    expect(await recover()).toBe(2);
    expect(await savingsOf(older)).toBe("0.00");
    expect(await savingsOf(newer)).toBe("27000.00");
    expect(await book(loan.id)).toMatchObject({
      overdue_amount: "0.00",
      principal_repaid: "30000.00",
      interest_repaid: "3000.00",
      penalty_outstanding: "500.00",
      status: "active",
    });

    const rows = await asUser(db, HEAD_OF_CREDIT, (tx) =>
      tx.query<{ amount: string; principal: string; interest: string; member_plan_id: string; contribution_id: string; journal_entry_id: string; deduction_no: string }>(
        "select * from loan_savings_deductions where loan_id = $1 order by amount",
        [loan.id],
      ),
    );
    expect(rows.rows.map((r) => [r.member_plan_id, r.amount, r.principal, r.interest])).toEqual([
      [older, "10000.00", "7000.00", "3000.00"],
      [newer, "23000.00", "23000.00", "0.00"],
    ]);
    expect(rows.rows[0].deduction_no).toMatch(/^LRS-\d{6}$/);
    const deduction = (
      await db.query<{ kind: string; amount: string; verified_at: Date | null; recorded_by: string | null; payment_method: string }>(
        "select kind, amount, verified_at, recorded_by, payment_method from contributions where id = $1",
        [rows.rows[0].contribution_id],
      )
    ).rows[0];
    expect(deduction).toMatchObject({ kind: "loan_deduction", amount: "-10000.00", recorded_by: null, payment_method: "savings_deduction" });
    expect(deduction.verified_at).not.toBeNull();
    const lines = await db.query<{ account_code: string; debit: string; credit: string; member_id: string }>(
      "select account_code, debit, credit, member_id from journal_lines where entry_id = $1 order by line_no",
      [rows.rows[0].journal_entry_id],
    );
    expect(lines.rows).toEqual([
      { account_code: "2110", debit: "10000.00", credit: "0.00", member_id: memberId },
      { account_code: "1210", debit: "0.00", credit: "7000.00", member_id: memberId },
      { account_code: "4100", debit: "0.00", credit: "3000.00", member_id: memberId },
    ]);
    const entry = (await db.query<{ status: string; source: string }>("select status, source from journal_entries where id = $1", [rows.rows[0].journal_entry_id]))
      .rows[0];
    expect(entry).toEqual({ status: "posted", source: "savings_recovery" });
    const repayments = await db.query<{ source: string; principal: string; interest: string; penalty: string }>(
      "select source, principal, interest, penalty from loan_repayments where loan_id = $1 order by amount",
      [loan.id],
    );
    expect(repayments.rows).toEqual([
      { source: "savings", principal: "7000.00", interest: "3000.00", penalty: "0.00" },
      { source: "savings", principal: "23000.00", interest: "0.00", penalty: "0.00" },
    ]);
    // Accounts isn't asked to post the deduction as a receipt or payment.
    const awaiting = await db.query("select 1 from contributions_awaiting_posting where id = $1", [rows.rows[0].contribution_id]);
    expect(awaiting.rows).toHaveLength(0);

    // Nothing more is overdue today, so a second run takes nothing.
    expect(await recover()).toBe(0);
  });

  it("never takes a plan below zero, and leaves the rest overdue", async () => {
    const [plan] = await saverWith(5000);
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    expect(await recover()).toBe(1);
    expect(await savingsOf(plan)).toBe("0.00");
    expect(await book(loan.id)).toMatchObject({ overdue_amount: "28000.00" });
    expect(await recover()).toBe(0);
  });

  it("doesn't touch instalments that aren't due yet", async () => {
    const [plan] = await saverWith(50000);
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 0);
    expect(await recover()).toBe(0);
    expect(await savingsOf(plan)).toBe("50000.00");
  });

  it("waits while Accounts has a repayment for the loan in progress", async () => {
    const [plan] = await saverWith(50000);
    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    await q(
      ACCOUNTANT,
      `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, member_id, loan_id, reference, description, branch_id)
       values ('receipt', 'loan_repayment', current_date, 1000, $1, $2, $3, $4, 'Repayment', $5)`,
      [lagosBank, memberId, loan.id, `RPY-${ref++}`, lagos],
    );
    expect(await recover()).toBe(0);
    expect(await savingsOf(plan)).toBe("50000.00");
  });

  it("closes a loan once everything is paid from savings", async () => {
    await saverWith(70000);
    const loan = await approvedLoan({ amount: 60000, tenor: 2 });
    await disburse(loan, 60000, 75);
    expect(await recover()).toBe(1);
    expect(await book(loan.id)).toMatchObject({ status: "closed", outstanding_principal: "0.00", outstanding_interest: "0.00" });
  });

  it("can't be recorded, reversed or run by staff", async () => {
    const [plan] = await saverWith(50000);
    await expect(
      q(
        ADMIN_OFFICER,
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method, reference)
         values ($1, $2, $3, 'loan_deduction', -10, current_date, 'savings_deduction', 'x')`,
        [plan, memberId, lagos],
      ),
    ).rejects.toThrow(/automatically/);
    await expect(q(HEAD_OF_CREDIT, "select app.recover_loan_arrears_from_savings()")).rejects.toThrow(/permission denied/);

    const loan = await approvedLoan({ amount: 120000, tenor: 4 });
    await disburse(loan, 120000, 40);
    expect(await recover()).toBe(1);
    const deduction = (await db.query<{ id: string; amount: string }>("select id, amount from contributions where member_plan_id = $1 and kind = 'loan_deduction'", [plan]))
      .rows[0];
    await expect(
      q(
        ADMIN_OFFICER,
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method, reverses_id, notes)
         values ($1, $2, $3, 'reversal', $4, current_date, 'cash', $5, 'Undo')`,
        [plan, memberId, lagos, -Number(deduction.amount), deduction.id],
      ),
    ).rejects.toThrow();
    await expect(q(HEAD_OF_CREDIT, "delete from loan_savings_deductions")).resolves.toBeDefined();
    expect((await db.query("select 1 from loan_savings_deductions where loan_id = $1", [loan.id])).rows).toHaveLength(1);
  });
});
