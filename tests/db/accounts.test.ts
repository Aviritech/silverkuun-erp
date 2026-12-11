import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDatabase } from "./harness";

const SIG = "data:image/png;base64,iVBORw0KGgo=";
const OFFICER = "00000000-0000-0000-0000-0000000000a1";
const MARKETER = "00000000-0000-0000-0000-0000000000e9";
const MANAGER = "00000000-0000-0000-0000-0000000000b1";
const LAGOS_ACCOUNTANT = "00000000-0000-0000-0000-0000000000e1";
const LAGOS_ACCOUNTANT_2 = "00000000-0000-0000-0000-0000000000e2";
const ABUJA_RECEIPTS = "00000000-0000-0000-0000-0000000000e3";
const CONTROLLER = "00000000-0000-0000-0000-0000000000f1";
const AUDITOR = "00000000-0000-0000-0000-0000000000d1";
const HEAD_OPS = "00000000-0000-0000-0000-0000000000c1";
const ABUJA_PAYMENTS = "00000000-0000-0000-0000-0000000000e4";
const CONFIRMER = "00000000-0000-0000-0000-0000000000e5";
const ACCOUNTS_OFFICER = "00000000-0000-0000-0000-0000000000e6";
const ACCOUNTS_OFFICER_2 = "00000000-0000-0000-0000-0000000000e7";
const PAYMENTS_APPROVER = "00000000-0000-0000-0000-0000000000ea";

let db: PGlite;
let lagos: string;
let abuja: string;
let lagosBank: string;
let abujaBank: string;
let memberId: string;
let ninCounter = 30000000000;
let refCounter = 1;

async function addStaff(id: string, department: string, role: string, branchId: string | null) {
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@kuun.test`]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1::uuid, $1::text, $2, $3)", [
    id,
    `${id}@kuun.test`,
    department,
  ]);
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, $2, $3)", [id, role, branchId]);
}

/** Runs as the given staff member and commits, so later steps see the result. */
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

async function approvedMember(): Promise<string> {
  const nin = String(ninCounter++);
  const id = (
    await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into members (branch_id, first_name, last_name, phone, address, nin, id_type, id_number)
         values ($1, 'Ada', 'Obi', '08030000000', '1 Marina, Lagos', $2, 'national_id', 'A123') returning id`,
        [lagos, nin],
      ),
    )
  ).rows[0].id;
  for (const t of ["kyc_form", "nin_slip", "means_of_id", "utility_bill"]) {
    await commitAs(OFFICER, () =>
      db.query(
        `insert into member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes)
         values ($1, $2, $3, 'f.pdf', $4, 'application/pdf', 1000)`,
        [id, lagos, t, `${lagos}/${id}/${t}-${Math.random()}.pdf`],
      ),
    );
  }
  await commitAs(OFFICER, () => db.query("select send_member_to_marketer($1)", [id]));
  await commitAs(MARKETER, () => db.query("select marketer_review_member($1, null)", [id]));
  await commitAs(OFFICER, () => db.query("select submit_member($1)", [id]));
  await commitAs(MANAGER, () => db.query("select approve_member($1, $2)", [id, SIG]));
  return id;
}

type Txn = { id: string; status: string; branch_id: string; journal_entry_id: string | null };

async function draft(
  by: string,
  fields: { direction: "receipt" | "payment"; type: string; amount: number; bank?: string; member?: string | null; interest?: number },
): Promise<Txn> {
  const res = await commitAs(by, () =>
    db.query<Txn>(
      `insert into finance_transactions (direction, transaction_type, txn_date, amount, interest_amount, bank_account_id, member_id,
         reference, description, branch_id)
       values ($1, $2, current_date, $3, $4, $5, $6, $7, 'Test', $8) returning id, status, branch_id, journal_entry_id`,
      [
        fields.direction,
        fields.type,
        fields.amount,
        fields.interest ?? 0,
        fields.bank ?? lagosBank,
        fields.member ?? null,
        `REF-${refCounter++}`,
        lagos,
      ],
    ),
  );
  return res.rows[0];
}

async function attach(by: string, txn: Txn, kind = "supporting") {
  await commitAs(by, () =>
    db.query(
      `insert into finance_attachments (transaction_id, branch_id, kind, file_name, storage_path, mime_type, size_bytes)
       values ($1, $2, $3, 'e.pdf', $4, 'application/pdf', 100)`,
      [txn.id, txn.branch_id, kind, `${txn.branch_id}/${txn.id}/${Math.random()}.pdf`],
    ),
  );
}

async function journalLines(entryId: string) {
  return (
    await db.query<{ account_code: string; debit: string; credit: string }>(
      "select account_code, debit, credit from journal_lines where entry_id = $1 order by line_no",
      [entryId],
    )
  ).rows;
}

async function txnRow(id: string) {
  return (await db.query<Txn>("select id, status, branch_id, journal_entry_id from finance_transactions where id = $1", [id])).rows[0];
}

async function newPlan(member = memberId, planType = "gold", payDay: number | null = null): Promise<string> {
  const res = await commitAs(OFFICER, () =>
    db.query<{ id: string }>(
      `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date,
         interest_pay_day)
       values ($1, $2, $3, 5000, 'monthly', current_date - 60, current_date + 365, $4) returning id`,
      [member, lagos, planType, payDay],
    ),
  );
  return res.rows[0].id;
}

async function setPlan(txnId: string, planId: string) {
  await commitAs(LAGOS_ACCOUNTANT, () => db.query("update finance_transactions set member_plan_id = $2 where id = $1", [txnId, planId]));
}

beforeAll(async () => {
  db = await createTestDatabase();
  const r1 = await db.query<{ id: string }>("insert into regions (code, name) values ('SW', 'South West') returning id");
  const r2 = await db.query<{ id: string }>("insert into regions (code, name) values ('NC', 'North Central') returning id");
  lagos = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'LAG', 'Lagos') returning id", [r1.rows[0].id])).rows[0].id;
  abuja = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'ABJ', 'Abuja') returning id", [r2.rows[0].id])).rows[0].id;

  await addStaff(OFFICER, "administration", "admin_officer", lagos);
  await addStaff(MARKETER, "administration", "marketer", lagos);
  await addStaff(MANAGER, "branch_operations", "branch_manager", lagos);
  await addStaff(LAGOS_ACCOUNTANT, "accounts", "regional_accountant", lagos);
  await addStaff(LAGOS_ACCOUNTANT_2, "accounts", "regional_accountant", lagos);
  await addStaff(ABUJA_RECEIPTS, "accounts", "receipts_accountant", abuja);
  await addStaff(ABUJA_PAYMENTS, "accounts", "payments_accountant", abuja);
  await addStaff(CONTROLLER, "accounts", "financial_controller", null);
  await addStaff(CONFIRMER, "accounts", "receipts_confirmer", null);
  await db.query("insert into staff_roles (staff_id, role_code) values ($1, 'accounts_officer')", [CONFIRMER]);
  await addStaff(ACCOUNTS_OFFICER, "accounts", "accounts_officer", null);
  await addStaff(ACCOUNTS_OFFICER_2, "accounts", "accounts_officer", null);
  await addStaff(PAYMENTS_APPROVER, "accounts", "payments_approver", null);
  await db.query("insert into staff_roles (staff_id, role_code) values ($1, 'payments_accountant')", [PAYMENTS_APPROVER]);
  await addStaff(AUDITOR, "internal_audit", "internal_auditor", null);
  await addStaff(HEAD_OPS, "administration", "head_of_administration", null);

  await db.exec(`
    insert into ledger_accounts (code, name, account_type, parent_code, cash_flow_class) values
      ('1131', 'Lagos bank', 'asset', '1130', 'cash'), ('1132', 'Abuja bank', 'asset', '1130', 'cash');
  `);
  lagosBank = (
    await db.query<{ id: string }>(
      "insert into bank_accounts (branch_id, name, ledger_account_code) values ($1, 'Lagos', '1131') returning id",
      [lagos],
    )
  ).rows[0].id;
  abujaBank = (
    await db.query<{ id: string }>(
      "insert into bank_accounts (branch_id, name, ledger_account_code) values ($1, 'Abuja', '1132') returning id",
      [abuja],
    )
  ).rows[0].id;
  memberId = await approvedMember();
});

describe("receipts", () => {
  it("needs evidence and a plan, then posts a balanced journal to the member's savings when someone else approves", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "member_savings", amount: 50000, member: memberId });
    expect(txn.status).toBe("draft");

    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]))).rejects.toThrow(
      /supporting evidence/,
    );
    await attach(LAGOS_ACCOUNTANT, txn);
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]))).rejects.toThrow(
      /choose the savings plan/,
    );
    await setPlan(txn.id, await newPlan());
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    // Operations may still check it, but the Receipts Confirmation Accountant doesn't wait for that (2026-12-11).
    await commitAs(OFFICER, () => db.query("select confirm_member_receipt($1, 'Matches the passbook')", [txn.id]));

    // Only the Receipts Confirmation Accountant credits a member's account, not the accountants or the controller.
    for (const who of [LAGOS_ACCOUNTANT, LAGOS_ACCOUNTANT_2, CONTROLLER]) {
      await expect(commitAs(who, () => db.query("select approve_finance_transaction($1)", [txn.id]))).rejects.toThrow(
        /only the Receipts Confirmation Accountant/,
      );
    }
    await commitAs(CONFIRMER, () => db.query("select approve_finance_transaction($1)", [txn.id]));

    const posted = await txnRow(txn.id);
    expect(posted.status).toBe("posted");
    expect(await journalLines(posted.journal_entry_id!)).toEqual([
      { account_code: "1131", debit: "50000.00", credit: "0.00" },
      { account_code: "2110", debit: "0.00", credit: "50000.00" },
    ]);
    const balance = await asUser(db, CONTROLLER, (tx) =>
      tx.query<{ savings: string }>("select savings from member_balances(current_date) where member_id = $1", [memberId]),
    );
    expect(balance.rows[0].savings).toBe("50000.00");
  });

  it("takes loan repayments only against a loan from the Credit department", async () => {
    await expect(
      draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "loan_repayment", amount: 11000, member: memberId }),
    ).rejects.toThrow(/choose the loan this repayment is for/);
  });

  it("requires a member for member savings", async () => {
    await expect(draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "member_savings", amount: 10 })).rejects.toThrow(/choose the member/);
  });

  it("refuses a reference already used on the same bank account", async () => {
    await commitAs(LAGOS_ACCOUNTANT, () =>
      db.query(
        `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, reference, description, branch_id)
         values ('receipt', 'fee_income', current_date, 10, $1, 'DUP-1', 'x', $2)`,
        [lagosBank, lagos],
      ),
    );
    await expect(
      commitAs(LAGOS_ACCOUNTANT, () =>
        db.query(
          `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, reference, description, branch_id)
           values ('receipt', 'fee_income', current_date, 10, $1, 'dup-1', 'x', $2)`,
          [lagosBank, lagos],
        ),
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it("keeps branches apart: an Abuja accountant can't record or see Lagos receipts", async () => {
    await expect(draft(ABUJA_RECEIPTS, { direction: "receipt", type: "fee_income", amount: 10, bank: lagosBank })).rejects.toThrow(
      /row-level security/,
    );
    const rows = await asUser(db, ABUJA_RECEIPTS, (tx) => tx.query("select id from finance_transactions where branch_id = $1", [lagos]));
    expect(rows.rows).toHaveLength(0);
    const own = await draft(ABUJA_RECEIPTS, { direction: "receipt", type: "fee_income", amount: 10, bank: abujaBank });
    expect(own.branch_id).toBe(abuja);
  });

  it("only takes verified Administration contributions, for the same amount and member", async () => {
    const plan = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date)
         values ($1, $2, 'gold', 5000, 'monthly', current_date, current_date + 365) returning id`,
        [memberId, lagos],
      ),
    );
    const contribution = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
         values ($1, $2, $3, 'scheduled', 5000, current_date, 'cash') returning id`,
        [plan.rows[0].id, memberId, lagos],
      ),
    );
    const insert = () =>
      commitAs(LAGOS_ACCOUNTANT, () =>
        db.query(
          `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, member_id, description,
             contribution_id, branch_id)
           values ('receipt', 'member_savings', current_date, 5000, $1, $2, 'Contribution', $3, $4)`,
          [lagosBank, memberId, contribution.rows[0].id, lagos],
        ),
      );
    await expect(insert()).rejects.toThrow(/verified by Administration/);
    await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [contribution.rows[0].id]));
    const before = await asUser(db, LAGOS_ACCOUNTANT, (tx) => tx.query("select id from contributions_awaiting_posting"));
    expect(before.rows).toHaveLength(1);
    await insert();
    const after = await asUser(db, LAGOS_ACCOUNTANT, (tx) => tx.query("select id from contributions_awaiting_posting"));
    expect(after.rows).toHaveLength(0);
  });
});

describe("payments", () => {
  it("wait for Internal Audit after Accounts approves them, and audit can send them back", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 900 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await expect(commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]))).rejects.toThrow(/Accounts has approved/);
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select audit_approve_payment($1)", [txn.id]))).rejects.toThrow(/not found/);
    const forged = await commitAs(LAGOS_ACCOUNTANT, () => db.query("update finance_transactions set audited_at = now() where id = $1", [txn.id]));
    expect(forged.affectedRows).toBe(0);
    await expect(commitAs(AUDITOR, () => db.query("select audit_decline_payment($1, 'returned', '')", [txn.id]))).rejects.toThrow(/reason/);
    await commitAs(AUDITOR, () => db.query("select audit_decline_payment($1, 'returned', 'Invoice is not addressed to Kuun')", [txn.id]));
    const row = await db.query("select status, decision_reason from finance_transactions where id = $1", [txn.id]);
    expect(row.rows[0]).toEqual({ status: "returned", decision_reason: "Internal Audit: Invoice is not addressed to Kuun" });

    // Resubmitted and approved again, it goes back to Internal Audit.
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    const approved = await commitAs(AUDITOR, () =>
      db.query<{ audited_by: string }>("select audited_by from audit_approve_payment($1)", [txn.id]),
    );
    expect(approved.rows[0].audited_by).toBe(AUDITOR);
    await expect(commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]))).rejects.toThrow(/hasn't yet/);
  });

  it("can't be paid by the approver or without proof, and posts expense against the bank once paid", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 2500 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    expect((await txnRow(txn.id)).status).toBe("approved");

    await attach(LAGOS_ACCOUNTANT, txn, "payment_proof");
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select pay_finance_transaction($1)", [txn.id]))).rejects.toThrow(
      /Internal Audit has to approve/,
    );
    await commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]));
    await expect(commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select pay_finance_transaction($1)", [txn.id]))).rejects.toThrow(
      /you approved this payment/,
    );
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select pay_finance_transaction($1)", [txn.id]));
    expect(await journalLines((await txnRow(txn.id)).journal_entry_id!)).toEqual([
      { account_code: "5300", debit: "2500.00", credit: "0.00" },
      { account_code: "1131", debit: "0.00", credit: "2500.00" },
    ]);
  });

  it("are seen and paid by the Payments desk whatever the branch, without opening up other branches' receipts", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 700 });
    await attach(LAGOS_ACCOUNTANT, txn);
    const receipt = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "fee_income", amount: 5 });

    const seen = await asUser(db, ABUJA_PAYMENTS, (tx) =>
      tx.query<{ id: string }>("select id from finance_transactions where branch_id = $1", [lagos]),
    );
    expect(seen.rows.map((r) => r.id)).toContain(txn.id);
    expect(seen.rows.map((r) => r.id)).not.toContain(receipt.id);
    const evidence = await asUser(db, ABUJA_PAYMENTS, (tx) =>
      tx.query("select id from finance_attachments where transaction_id = $1", [txn.id]),
    );
    expect(evidence.rows).toHaveLength(1);
    const bank = await asUser(db, ABUJA_PAYMENTS, (tx) => tx.query("select id from bank_accounts where id = $1", [lagosBank]));
    expect(bank.rows).toHaveLength(1);

    // Still can't raise requests for another branch.
    await expect(draft(ABUJA_PAYMENTS, { direction: "payment", type: "admin_expense", amount: 1 })).rejects.toThrow(/row-level security/);

    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    await commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]));
    await commitAs(ABUJA_PAYMENTS, () =>
      db.query("insert into storage.objects (bucket_id, name) values ('finance-evidence', $1)", [`${lagos}/${txn.id}/proof.pdf`]),
    );
    await attach(ABUJA_PAYMENTS, txn, "payment_proof");
    await commitAs(ABUJA_PAYMENTS, () => db.query("select pay_finance_transaction($1)", [txn.id]));
    expect((await txnRow(txn.id)).status).toBe("posted");

    // A receipt's evidence folder stays closed to them.
    await expect(
      commitAs(ABUJA_PAYMENTS, () =>
        db.query("insert into storage.objects (bucket_id, name) values ('finance-evidence', $1)", [`${lagos}/${receipt.id}/x.pdf`]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("can be returned with a reason and edited again by its owner only", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "other_expense", amount: 100 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    const whileSubmitted = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query("update finance_transactions set amount = 1 where id = $1", [txn.id]),
    );
    expect(whileSubmitted.affectedRows).toBe(0);
    await commitAs(CONTROLLER, () => db.query("select decline_finance_transaction($1, 'returned', 'Wrong amount')", [txn.id]));
    const other = await asUser(db, LAGOS_ACCOUNTANT_2, (tx) =>
      tx.query("update finance_transactions set amount = 90 where id = $1", [txn.id]),
    );
    expect(other.affectedRows).toBe(0);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("update finance_transactions set amount = 90 where id = $1", [txn.id]));
    await expect(
      commitAs(LAGOS_ACCOUNTANT, () => db.query("update finance_transactions set status = 'posted' where id = $1", [txn.id])),
    ).rejects.toThrow(/approval workflow/);
  });
});

describe("journals", () => {
  async function manualEntry(lines: [string, number, number][], by = LAGOS_ACCOUNTANT): Promise<string> {
    const entry = await commitAs(by, () =>
      db.query<{ id: string }>(
        "insert into journal_entries (branch_id, entry_date, description) values ($1, current_date, 'Manual') returning id",
        [lagos],
      ),
    );
    const id = entry.rows[0].id;
    for (const [i, [account, debit, credit]] of lines.entries()) {
      await commitAs(by, () =>
        db.query("insert into journal_lines (entry_id, line_no, branch_id, account_code, debit, credit) values ($1, $2, $3, $4, $5, $6)", [
          id,
          i,
          lagos,
          account,
          debit,
          credit,
        ]),
      );
    }
    return id;
  }

  it("won't post an unbalanced entry, or let the preparer post their own", async () => {
    const unbalanced = await manualEntry([
      ["5800", 100, 0],
      ["1131", 0, 90],
    ]);
    await expect(commitAs(CONTROLLER, () => db.query("select post_journal_entry($1)", [unbalanced]))).rejects.toThrow(/must equal credits/);

    const balanced = await manualEntry([
      ["5800", 100, 0],
      ["1131", 0, 100],
    ]);
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select post_journal_entry($1)", [balanced]))).rejects.toThrow();
    await commitAs(CONTROLLER, () => db.query("select post_journal_entry($1)", [balanced]));
  });

  it("refuses postings to group headings", async () => {
    await expect(manualEntry([["1100", 100, 0]])).rejects.toThrow(/group heading/);
  });

  it("locks posted entries and corrects them by reversal, marking the transaction reversed", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "other_income", amount: 700 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(CONTROLLER, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    const entryId = (await txnRow(txn.id)).journal_entry_id!;

    const deleted = await asUser(db, CONTROLLER, (tx) => tx.query("delete from journal_entries where id = $1", [entryId]));
    expect(deleted.affectedRows).toBe(0);
    await expect(db.query("delete from journal_entries where id = $1", [entryId])).rejects.toThrow(/never deleted/);
    const lineUpdate = await asUser(db, CONTROLLER, (tx) => tx.query("update journal_lines set debit = 1 where entry_id = $1", [entryId]));
    expect(lineUpdate.affectedRows).toBe(0);

    await commitAs(CONTROLLER, () => db.query("select reverse_journal_entry($1, 'Posted to the wrong account')", [entryId]));
    expect((await txnRow(txn.id)).status).toBe("reversed");
    const net = await db.query<{ net: string }>(
      `select sum(l.debit - l.credit)::text as net from journal_lines l join journal_entries e on e.id = l.entry_id
       where e.id = $1 or e.reverses_entry_id = $1 group by l.account_code limit 1`,
      [entryId],
    );
    expect(Number(net.rows[0].net)).toBe(0);
    await expect(commitAs(CONTROLLER, () => db.query("select reverse_journal_entry($1, 'again')", [entryId]))).rejects.toThrow(
      /already been reversed/,
    );
  });

  it("keeps the trial balance balanced", async () => {
    const tb = await asUser(db, CONTROLLER, (tx) =>
      tx.query<{ debit: string; credit: string }>("select sum(debit)::text as debit, sum(credit)::text as credit from account_balances('2000-01-01', current_date)"),
    );
    expect(tb.rows[0].debit).toBe(tb.rows[0].credit);
  });
});

describe("bank reconciliation", () => {
  it("imports a statement once, skips duplicate lines, auto-matches safe pairs and reconciles to zero", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "fee_income", amount: 4321 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(CONTROLLER, () => db.query("select approve_finance_transaction($1)", [txn.id]));

    const lines = JSON.stringify([
      { date: new Date().toISOString().slice(0, 10), description: "FEE RECEIVED", reference: "X1", amount: 4321, balance: 4321 },
      { date: new Date().toISOString().slice(0, 10), description: "SMS ALERT CHARGES", reference: null, amount: -50, balance: 4271 },
    ]);
    const imported = await commitAs(LAGOS_ACCOUNTANT, () =>
      db.query<{ line_count: number }>("select * from import_bank_statement($1, 's.csv', null, 'sha-1', $2::jsonb)", [lagosBank, lines]),
    );
    expect(imported.rows[0].line_count).toBe(2);

    await expect(
      commitAs(LAGOS_ACCOUNTANT, () => db.query("select import_bank_statement($1, 's.csv', null, 'sha-1', $2::jsonb)", [lagosBank, lines])),
    ).rejects.toThrow(/already been imported/);
    const again = await commitAs(LAGOS_ACCOUNTANT, () =>
      db.query<{ line_count: number; duplicate_count: number }>(
        "select * from import_bank_statement($1, 's2.csv', null, 'sha-2', $2::jsonb)",
        [lagosBank, lines],
      ),
    );
    expect(again.rows[0]).toMatchObject({ line_count: 0, duplicate_count: 2 });

    const charge = await db.query<{ suggested_type: string }>("select suggested_type from bank_statement_lines where amount = -50");
    expect(charge.rows[0].suggested_type).toBe("bank_charges");

    const matched = await commitAs(LAGOS_ACCOUNTANT, () => db.query<{ n: number }>("select auto_match_bank_lines($1) as n", [lagosBank]));
    expect(matched.rows[0].n).toBe(1);

    // The bank charge isn't in the books yet: posting it from the statement line matches it automatically.
    const chargeLine = await db.query<{ id: string }>("select id from bank_statement_lines where amount = -50");
    const fee = await commitAs(LAGOS_ACCOUNTANT, () =>
      db.query<{ id: string }>(
        `insert into finance_transactions (direction, transaction_type, txn_date, amount, bank_account_id, description, statement_line_id, branch_id)
         values ('payment', 'bank_charges', current_date, 50, $1, 'SMS alerts', $2, $3) returning id`,
        [lagosBank, chargeLine.rows[0].id, lagos],
      ),
    );
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [fee.rows[0].id]));
    await commitAs(CONTROLLER, () => db.query("select approve_finance_transaction($1)", [fee.rows[0].id]));
    await commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [fee.rows[0].id]));
    await attach(LAGOS_ACCOUNTANT_2, { ...(await txnRow(fee.rows[0].id)) }, "payment_proof");
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select pay_finance_transaction($1)", [fee.rows[0].id]));
    const line = await db.query<{ status: string }>("select status from bank_statement_lines where id = $1", [chargeLine.rows[0].id]);
    expect(line.rows[0].status).toBe("matched");
  });

  it("won't complete a reconciliation with an unexplained difference, or by its preparer", async () => {
    const rec = await commitAs(LAGOS_ACCOUNTANT, () =>
      db.query<{ id: string; difference: string }>(
        "select * from prepare_bank_reconciliation($1, current_date, 999999)",
        [lagosBank],
      ),
    );
    expect(Number(rec.rows[0].difference)).not.toBe(0);
    await expect(commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select complete_bank_reconciliation($1)", [rec.rows[0].id]))).rejects.toThrow(
      /document the reconciling items/,
    );
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select complete_bank_reconciliation($1)", [rec.rows[0].id]))).rejects.toThrow(
      /someone else must review/,
    );
  });
});

describe("internal audit access", () => {
  it("lets the auditor read the books but not change them", async () => {
    const rows = await asUser(db, AUDITOR, (tx) => tx.query("select id from finance_transactions"));
    expect(rows.rows.length).toBeGreaterThan(0);
    await expect(draft(AUDITOR, { direction: "receipt", type: "fee_income", amount: 1 })).rejects.toThrow(/row-level security/);
    const rule = await asUser(db, AUDITOR, (tx) => tx.query("update posting_rules set credit_account = '4400' where transaction_type = 'fee_income'"));
    expect(rule.affectedRows).toBe(0);
  });

  it("flags incomplete KYC and reversals as exceptions for the auditor", async () => {
    await commitAs(OFFICER, () =>
      db.query(
        `insert into members (branch_id, first_name, last_name, phone, address, nin, id_type, id_number, created_at)
         values ($1, 'No', 'Docs', '08030000000', 'Ikeja', $2, 'national_id', 'Z1', now() - interval '30 days')`,
        [lagos, String(ninCounter++)],
      ),
    );
    const found = await asUser(db, AUDITOR, (tx) => tx.query<{ category: string }>("select distinct category from audit_exceptions()"));
    const categories = found.rows.map((r) => r.category);
    expect(categories).toContain("incomplete_kyc");
    expect(categories).toContain("adjustment");
  });

  it("summarises branch activity and the customer register within the caller's branches", async () => {
    const ops = await asUser(db, AUDITOR, (tx) =>
      tx.query<{ receipts_total: string }>(
        "select sum(receipts_total) as receipts_total from branch_operations(current_date - 30, current_date, 'month') where branch_id = $1",
        [lagos],
      ),
    );
    expect(Number(ops.rows[0].receipts_total)).toBeGreaterThan(0);
    const register = await asUser(db, AUDITOR, (tx) => tx.query("select member_id from customer_register()"));
    expect(register.rows.length).toBeGreaterThan(1);
    const abujaView = await asUser(db, ABUJA_RECEIPTS, (tx) => tx.query("select member_id from customer_register()"));
    expect(abujaView.rows).toHaveLength(0);
  });
});

describe("Operations confirms member receipts", () => {
  async function submittedSavings(amount = 7000) {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "member_savings", amount, member: memberId });
    await attach(LAGOS_ACCOUNTANT, txn);
    await setPlan(txn.id, await newPlan());
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    return txn;
  }

  it("queues the receipt for Operations in its branch only, and only Operations can confirm it", async () => {
    const txn = await submittedSavings();
    const queue = await asUser(db, OFFICER, (tx) =>
      tx.query<{ id: string; member_name: string; plan_name: string; bank_account_name: string }>("select * from receipts_to_confirm()"),
    );
    const row = queue.rows.find((r) => r.id === txn.id);
    expect(row).toMatchObject({ member_name: "Ada Obi", plan_name: "Gold", bank_account_name: "Lagos" });
    for (const outsider of [LAGOS_ACCOUNTANT_2, ABUJA_RECEIPTS]) {
      const none = await asUser(db, outsider, (tx) => tx.query("select id from receipts_to_confirm()"));
      expect(none.rows).toHaveLength(0);
    }
    await expect(commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select confirm_member_receipt($1, null)", [txn.id]))).rejects.toThrow(
      /receipt not found/,
    );
    await commitAs(MANAGER, () => db.query("select confirm_member_receipt($1, null)", [txn.id]));
    await expect(commitAs(OFFICER, () => db.query("select confirm_member_receipt($1, null)", [txn.id]))).rejects.toThrow(
      /waiting for Operations/,
    );
    await commitAs(CONFIRMER, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    expect((await txnRow(txn.id)).status).toBe("posted");
  });

  it("sends a mismatch back to Accounts, and a resubmitted receipt needs a fresh confirmation", async () => {
    const txn = await submittedSavings();
    await expect(commitAs(OFFICER, () => db.query("select return_member_receipt($1, 'no')", [txn.id]))).rejects.toThrow(/doesn't match/);
    await commitAs(OFFICER, () => db.query("select return_member_receipt($1, 'Client paid 5,000 not 7,000')", [txn.id]));
    const back = await db.query<{ status: string; decision_reason: string }>("select status, decision_reason from finance_transactions where id = $1", [txn.id]);
    expect(back.rows[0]).toEqual({ status: "returned", decision_reason: "Operations: Client paid 5,000 not 7,000" });

    await commitAs(LAGOS_ACCOUNTANT, () => db.query("update finance_transactions set amount = 5000 where id = $1", [txn.id]));
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    const again = await db.query<{ ops_confirmed_at: string | null }>("select ops_confirmed_at from finance_transactions where id = $1", [txn.id]);
    expect(again.rows[0].ops_confirmed_at).toBeNull();
  });

  it("can't be forged, and the plan must be the member's", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "member_savings", amount: 100, member: memberId });
    await expect(
      commitAs(LAGOS_ACCOUNTANT, () => db.query("update finance_transactions set ops_confirmed_at = now() where id = $1", [txn.id])),
    ).rejects.toThrow(/only through the receipt workflow/);
    const otherPlan = await newPlan(await approvedMember());
    await expect(setPlan(txn.id, otherPlan)).rejects.toThrow(/must belong to the member/);
  });

  it("isn't needed for receipts that aren't member money", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "fee_income", amount: 300 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(CONTROLLER, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    expect((await txnRow(txn.id)).status).toBe("posted");
  });
});

describe("monthly interest payment schedule", () => {
  let payee: string;
  let plan: string;

  beforeAll(async () => {
    payee = await approvedMember();
    const today = new Date().getDate();
    await commitAs(HEAD_OPS, () =>
      db.query(
        `update members set bank_code = '058', bank_name = 'whatever', bank_account_no = '0123456789',
           amendment_reason = 'Bank details from the client' where id = $1`,
        [payee],
      ),
    );
    plan = await newPlan(payee, "gold", today);
    const c = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
         values ($1, $2, $3, 'scheduled', 120000, current_date - 30, 'bank_transfer') returning id`,
        [plan, payee, lagos],
      ),
    );
    await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [c.rows[0].id]));
  });

  it("takes the bank name from the CBN code list and checks the account number", async () => {
    const m = await db.query<{ bank_name: string }>("select bank_name from members where id = $1", [payee]);
    expect(m.rows[0].bank_name).toBe("GTBank");
    await expect(
      commitAs(HEAD_OPS, () =>
        db.query("update members set bank_account_no = '12345', amendment_reason = 'Typo fix here' where id = $1", [payee]),
      ),
    ).rejects.toThrow(/bank_account_no/);
  });

  it("opens plans at the plan type's rate, whatever the officer sends", async () => {
    const res = await commitAs(OFFICER, () =>
      db.query<{ interest_rate: string }>(
        `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date,
           interest_rate) values ($1, $2, 'silver', 1000, 'monthly', current_date, current_date + 30, 99) returning interest_rate`,
        [payee, lagos],
      ),
    );
    // Silver is 4% a month, kept as 48% a year.
    expect(res.rows[0].interest_rate).toBe("48.00");
  });

  it("lists members due today with savings, rate and a month's interest", async () => {
    const res = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query("select * from interest_payment_schedule(current_date) where member_id = $1", [payee]),
    );
    expect(res.rows[0]).toMatchObject({
      beneficiary_name: "Ada Obi",
      bank_name: "GTBank",
      bank_code: "058",
      bank_account_no: "0123456789",
      branch_name: "Lagos",
      total_savings: "120000.00",
      // Gold is 5% a month (60% a year): 6,000 a month on 120,000.
      interest_rate: "60.00",
      amount: "6000.00",
    });
    const tomorrow = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query("select * from interest_payment_schedule(current_date + 1) where member_id = $1", [payee]),
    );
    expect(tomorrow.rows).toHaveLength(0);
  });

  it("only changes a plan's pay day through the workflow, with a reason, for members.amend holders", async () => {
    // No one can update plans directly: there is no update policy, so the row is left alone.
    await commitAs(HEAD_OPS, () => db.query("update member_plans set interest_pay_day = 31 where id = $1", [plan]));
    const unchanged = await db.query<{ interest_pay_day: number }>("select interest_pay_day from member_plans where id = $1", [plan]);
    expect(unchanged.rows[0].interest_pay_day).toBe(new Date().getDate());
    await expect(
      commitAs(OFFICER, () => db.query("select change_plan_interest_pay_day($1, 31, 'Client asked for month end')", [plan])),
    ).rejects.toThrow(/can't change/);
    await expect(
      commitAs(HEAD_OPS, () => db.query("select change_plan_interest_pay_day($1, 31, '')", [plan])),
    ).rejects.toThrow(/say why/);
    await expect(
      commitAs(HEAD_OPS, () => db.query("select change_plan_interest_pay_day($1, 32, 'Client asked for month end')", [plan])),
    ).rejects.toThrow(/1 to 31/);
  });

  it("pays each plan on its own day, and days past the month's end on its last day", async () => {
    // A second plan on another day is paid on that day, not with the first plan.
    const other = await newPlan(payee, "silver", (new Date().getDate() % 28) + 1);
    const c = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
         values ($1, $2, $3, 'scheduled', 60000, current_date - 30, 'bank_transfer') returning id`,
        [other, payee, lagos],
      ),
    );
    await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [c.rows[0].id]));
    const today = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query<{ total_savings: string }>("select * from interest_payment_schedule(current_date) where member_id = $1", [payee]),
    );
    expect(today.rows[0].total_savings).toBe("120000.00");

    await commitAs(HEAD_OPS, () =>
      db.query("select change_plan_interest_pay_day($1, 31, 'Client asked for month end')", [plan]),
    );
    const row = await db.query<{ interest_pay_day: number; pay_day_change_reason: string }>(
      "select interest_pay_day, pay_day_change_reason from member_plans where id = $1",
      [plan],
    );
    expect(row.rows[0]).toEqual({ interest_pay_day: 31, pay_day_change_reason: "Client asked for month end" });
    const res = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query(
        `select * from interest_payment_schedule((date_trunc('month', current_date) + interval '1 month - 1 day')::date)
         where member_id = $1`,
        [payee],
      ),
    );
    expect(res.rows).toHaveLength(1);
  });
});

describe("target and child savings", () => {
  let saver: string;

  async function openPlan(planType: string, amount: number, start: string, maturity: string) {
    return commitAs(OFFICER, () =>
      db.query<{ id: string; interest_rate: string; dividends_at_maturity: boolean; interest_pay_day: number | null }>(
        `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date,
           interest_pay_day)
         values ($1, $2, $3, $4, 'monthly', ${start}, ${maturity}, extract(day from current_date))
         returning id, interest_rate, dividends_at_maturity, interest_pay_day`,
        [saver, lagos, planType, amount],
      ),
    );
  }

  beforeAll(async () => {
    saver = await approvedMember();
    await commitAs(HEAD_OPS, () =>
      db.query(
        `update members set bank_code = '058', bank_account_no = '0123456789',
           amendment_reason = 'Bank details from the client' where id = $1`,
        [saver],
      ),
    );
  });

  it("runs target savings for 3, 6 or 12 months only", async () => {
    await expect(openPlan("target", 10000, "current_date", "(current_date + interval '4 months')::date")).rejects.toThrow(
      /3, 6, 12 months/,
    );
    for (const months of [3, 6, 12]) {
      const res = await openPlan("target", 10000, "current_date", `(current_date + interval '${months} months')::date`);
      expect(res.rows[0].dividends_at_maturity).toBe(true);
      // Paid at maturity, so no monthly pay day even if one is sent.
      expect(res.rows[0].interest_pay_day).toBeNull();
    }
  });

  it("runs child savings for 3 months with at least 200,000 naira", async () => {
    await expect(openPlan("child", 199999.99, "current_date", "(current_date + interval '3 months')::date")).rejects.toThrow(
      /at least 200,000\.00/,
    );
    await expect(openPlan("child", 200000, "current_date", "(current_date + interval '6 months')::date")).rejects.toThrow(
      /3 months/,
    );
    const res = await openPlan("child", 200000, "current_date", "(current_date + interval '3 months')::date");
    // Kuun (2026-11-19): child savings interest is paid at maturity, every 3 months.
    expect(res.rows[0].dividends_at_maturity).toBe(true);
  });

  it("counts a month held 21 days or more as a full month, and a shorter part month as nothing", async () => {
    const months = await db.query<{ a: number; b: number; c: number; d: number }>(
      `select app.months_held('2026-01-10', '2026-03-30') as a, app.months_held('2026-01-10', '2026-03-31') as b,
              app.months_held('2026-01-10', '2026-01-30') as c, app.months_held('2026-01-10', '2026-01-31') as d`,
    );
    expect(months.rows[0]).toEqual({ a: 2, b: 3, c: 0, d: 1 });
  });

  it("keeps target savings off the monthly schedule and builds up its dividends for maturity", async () => {
    const plan = await openPlan("target", 100000, "current_date - 70", "(current_date - 70 + interval '3 months')::date");
    const c = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
         values ($1, $2, $3, 'scheduled', 100000, current_date - 70, 'bank_transfer') returning id`,
        [plan.rows[0].id, saver, lagos],
      ),
    );
    await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [c.rows[0].id]));

    const schedule = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query("select * from interest_payment_schedule(current_date) where member_id = $1", [saver]),
    );
    expect(schedule.rows).toHaveLength(0);

    // 100,000 at the placeholder 12% a year is 1,000 a month: 2 full months held so far, 3 by maturity, and no more after.
    const accrued = await asUser(db, OFFICER, (tx) =>
      tx.query<{ now: string; at_maturity: string; later: string }>(
        `select plan_accrued_dividends($1) as now, plan_accrued_dividends($1, current_date + 30) as at_maturity,
                plan_accrued_dividends($1, current_date + 400) as later`,
        [plan.rows[0].id],
      ),
    );
    expect(accrued.rows[0]).toEqual({ now: "2000.00", at_maturity: "3000.00", later: "3000.00" });
  });

  it("leaves a deposit out of the monthly interest until it has been held 21 days", async () => {
    const plan = await openPlan("silver", 100000, "current_date - 60", "(current_date + interval '6 months')::date");
    for (const [amount, daysAgo] of [
      [100000, 30],
      [50000, 20],
    ]) {
      const c = await commitAs(OFFICER, () =>
        db.query<{ id: string }>(
          `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
           values ($1, $2, $3, 'scheduled', $4, current_date - $5::int, 'bank_transfer') returning id`,
          [plan.rows[0].id, saver, lagos, amount, daysAgo],
        ),
      );
      await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [c.rows[0].id]));
    }
    const schedule = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query<{ total_savings: string }>("select total_savings from interest_payment_schedule(current_date) where member_id = $1", [saver]),
    );
    // Other plans of this member from earlier tests may be on the schedule too: only this plan's deposits are new.
    const before = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query<{ s: string }>(
        `select coalesce(sum(c.amount), 0) as s from contributions c join member_plans p on p.id = c.member_plan_id
         where p.member_id = $1 and p.id <> $2 and p.status = 'active' and not p.dividends_at_maturity and c.verified_at is not null
           and c.paid_on <= current_date - 21`,
        [saver, plan.rows[0].id],
      ),
    );
    expect(Number(schedule.rows[0].total_savings) - Number(before.rows[0].s)).toBe(100000);
  });

  it("raises the day's interest payment requests automatically, once, for Accounts to review", async () => {
    const raise = async () => (await db.query<{ n: number }>("select app.raise_interest_payment_requests() as n")).rows[0].n;
    const due = await asUser(db, LAGOS_ACCOUNTANT, (tx) =>
      tx.query<{ amount: string }>("select amount from interest_payment_schedule(current_date) where member_id = $1", [saver]),
    );
    expect(due.rows).toHaveLength(1);
    expect(await raise()).toBeGreaterThanOrEqual(1);
    const txn = (
      await db.query<{ id: string; status: string; amount: string; created_by: string | null; transaction_type: string; direction: string }>(
        "select id, status, amount, created_by, transaction_type, direction from finance_transactions where member_id = $1 and interest_for = current_date",
        [saver],
      )
    ).rows;
    expect(txn).toHaveLength(1);
    expect(txn[0]).toMatchObject({ status: "draft", amount: due.rows[0].amount, created_by: null, transaction_type: "roi_payment", direction: "payment" });
    // Never twice for the same pay date.
    expect(await raise()).toBe(0);
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select app.raise_interest_payment_requests()"))).rejects.toThrow(/permission denied/);
    // An accountant reviews and submits it without an attachment: the schedule is the evidence.
    const submitted = await commitAs(LAGOS_ACCOUNTANT, () =>
      db.query<{ status: string; submitted_by: string }>("select status, submitted_by from submit_finance_transaction($1)", [txn[0].id]),
    );
    expect(submitted.rows[0]).toEqual({ status: "submitted", submitted_by: LAGOS_ACCOUNTANT });
  });
});

describe("liquidation of a member's savings", () => {
  let member: string;
  let plan: string;

  async function savedPlan(amount: number): Promise<string> {
    const p = await newPlan(member, "silver");
    const c = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
         values ($1, $2, $3, 'scheduled', $4, current_date - 20, 'bank_transfer') returning id`,
        [p, member, lagos, amount],
      ),
    );
    await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [c.rows[0].id]));
    return p;
  }

  async function request(planId: string, amount: number, id: string | null = null) {
    return (
      await commitAs(OFFICER, () =>
        db.query<{ id: string; status: string; plan_savings: string; bank_name: string; liquidation_no: string }>(
          "select * from request_liquidation($1, $2, $3, 'Ada Obi', '058', null, '0123456789', 'Plan has matured')",
          [id, planId, amount],
        ),
      )
    ).rows[0];
  }

  beforeAll(async () => {
    member = await approvedMember();
    plan = await savedPlan(80000);
  });

  it("goes from Operations to the Branch Manager, then Accounts pays it through the usual chain and the plan closes", async () => {
    const liq = await request(plan, 80000);
    expect(liq).toMatchObject({ status: "pending_approval", plan_savings: "80000.00", bank_name: "GTBank" });
    expect(liq.liquidation_no).toMatch(/^LIQ-\d{6}$/);

    // One open request per plan; nobody edits the row directly; Accounts can't pay it before the Branch Manager approves.
    await expect(request(plan, 1000)).rejects.toThrow(/already has a liquidation request/);
    const forged = await commitAs(MANAGER, () => db.query("update plan_liquidations set status = 'approved' where id = $1", [liq.id]));
    expect(forged.affectedRows).toBe(0);
    await expect(
      commitAs(LAGOS_ACCOUNTANT, () => db.query("select raise_liquidation_payment($1, $2)", [liq.id, lagosBank])),
    ).rejects.toThrow(/Branch Manager approved/);
    await expect(commitAs(OFFICER, () => db.query("select decide_liquidation($1, true, null)", [liq.id]))).rejects.toThrow(/not found/);

    await commitAs(MANAGER, () => db.query("select decide_liquidation($1, true, 'Member signed the request')", [liq.id]));

    // Operations can read the queue with names; the payout goes in submitted, with the approval as its evidence.
    const queue = await asUser(db, OFFICER, (tx) =>
      tx.query<{ member_name: string; requested_by_name: string; status: string }>(
        "select * from liquidation_requests(array['approved'])",
      ),
    );
    expect(queue.rows).toHaveLength(1);
    const txn = (
      await commitAs(LAGOS_ACCOUNTANT, () =>
        db.query<{ id: string; status: string; transaction_type: string; amount: string; counterparty: string; member_id: string }>(
          "select * from raise_liquidation_payment($1, $2)",
          [liq.id, lagosBank],
        ),
      )
    ).rows[0];
    expect(txn).toMatchObject({ status: "submitted", transaction_type: "savings_withdrawal", amount: "80000.00", counterparty: "Ada Obi", member_id: member });
    await expect(
      commitAs(LAGOS_ACCOUNTANT, () => db.query("select raise_liquidation_payment($1, $2)", [liq.id, lagosBank])),
    ).rejects.toThrow(/already has a payment/);
    // While the payment is in progress, Accounts can't send the request back to Operations.
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select return_liquidation($1, 'Wrong account number')", [liq.id]))).rejects.toThrow(
      /in progress/,
    );

    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    await commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]));
    await attach(LAGOS_ACCOUNTANT, { id: txn.id, status: "approved", branch_id: lagos, journal_entry_id: null }, "payment_proof");
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select pay_finance_transaction($1)", [txn.id]));

    const after = await db.query("select l.status, l.payment_status, p.status as plan_status from plan_liquidations l join member_plans p on p.id = l.member_plan_id where l.id = $1", [liq.id]);
    expect(after.rows[0]).toEqual({ status: "paid", payment_status: "posted", plan_status: "liquidated" });
    expect(await journalLines((await txnRow(txn.id)).journal_entry_id!)).toEqual([
      { account_code: "2110", debit: "80000.00", credit: "0.00" },
      { account_code: "1131", debit: "0.00", credit: "80000.00" },
    ]);
  });

  it("can be sent back for correction by the Branch Manager or by Accounts, and rejected with a reason", async () => {
    const p = await savedPlan(30000);
    const liq = await request(p, 30000);
    await expect(commitAs(OFFICER, () => db.query("select return_liquidation($1, 'Check the account')", [liq.id]))).rejects.toThrow(/not found/);
    await commitAs(MANAGER, () => db.query("select return_liquidation($1, 'Account name differs from the member')", [liq.id]));
    let row = await db.query("select status, decision_note from plan_liquidations where id = $1", [liq.id]);
    expect(row.rows[0]).toEqual({ status: "returned", decision_note: "Branch Manager: Account name differs from the member" });

    await request(p, 30000, liq.id);
    await commitAs(MANAGER, () => db.query("select decide_liquidation($1, true, null)", [liq.id]));
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select return_liquidation($1, 'Bank says the account is closed')", [liq.id]));
    row = await db.query("select status, amount from plan_liquidations where id = $1", [liq.id]);
    expect(row.rows[0]).toEqual({ status: "returned", amount: "30000.00" });

    await request(p, 30000, liq.id);
    await expect(commitAs(MANAGER, () => db.query("select decide_liquidation($1, false, '')", [liq.id]))).rejects.toThrow(/why/);
    await commitAs(MANAGER, () => db.query("select decide_liquidation($1, false, 'Member withdrew the request in writing')", [liq.id]));
    // Rejected, so the plan can have a new request.
    const again = await request(p, 30000);
    expect(again.status).toBe("pending_approval");
    await commitAs(OFFICER, () => db.query("select cancel_liquidation($1, 'Raised by mistake')", [again.id]));
  });

  async function partial(planId: string, amount: number, newPlan: Record<string, unknown> | null) {
    return (
      await commitAs(OFFICER, () =>
        db.query<{ id: string; status: string; new_plan_type: string | null; new_interest_pay_day: number | null }>(
          "select * from request_liquidation($1, $2, $3, 'Ada Obi', '058', null, '0123456789', 'Part payout', $4)",
          [null, planId, amount, newPlan === null ? null : JSON.stringify(newPlan)],
        ),
      )
    ).rows[0];
  }

  async function payOut(liqId: string) {
    await commitAs(MANAGER, () => db.query("select decide_liquidation($1, true, null)", [liqId]));
    const txn = (
      await commitAs(LAGOS_ACCOUNTANT, () =>
        db.query<{ id: string }>("select * from raise_liquidation_payment($1, $2)", [liqId, lagosBank]),
      )
    ).rows[0];
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    await commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]));
    await attach(LAGOS_ACCOUNTANT, { id: txn.id, status: "approved", branch_id: lagos, journal_entry_id: null }, "payment_proof");
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select pay_finance_transaction($1)", [txn.id]));
    return txn.id;
  }

  const savingsOf = async (planId: string) =>
    (await db.query<{ s: string }>("select app.plan_savings($1) as s", [planId])).rows[0].s;

  it("on a part payout, liquidates the whole plan and moves the rest into a new plan with its own instructions", async () => {
    const p = await savedPlan(100000);
    const gold = { plan_type: "gold", contribution_amount: 60000, contribution_frequency: "one_off", tenure_months: 6, interest_pay_day: 25 };

    // Paying less than the savings needs the new plan's instructions, and they follow the plan type's rules.
    await expect(partial(p, 40000, null)).rejects.toThrow(/instructions for the new plan/);
    await expect(partial(p, 40000, { ...gold, interest_pay_day: null })).rejects.toThrow(/interest is paid/);
    await expect(partial(p, 40000, { ...gold, plan_type: "target", tenure_months: 5 })).rejects.toThrow(/runs for 3, 6, 12 months/);
    await expect(partial(p, 40000, { ...gold, plan_type: "nope" })).rejects.toThrow(/choose the plan/);

    // A Target plan pays at maturity, so it keeps no pay day.
    const liq = await partial(p, 40000, { ...gold, plan_type: "target" });
    expect(liq).toMatchObject({ status: "pending_approval", new_plan_type: "target", new_interest_pay_day: null });
    await commitAs(OFFICER, () => db.query("select cancel_liquidation($1, 'Member chose Gold instead')", [liq.id]));

    const ok = await partial(p, 40000, gold);
    const queued = await asUser(db, MANAGER, (tx) =>
      tx.query<Record<string, unknown>>("select * from liquidation_requests(array['pending_approval']) where id = $1", [ok.id]),
    );
    expect(queued.rows[0]).toMatchObject({
      plan_savings: "100000.00",
      current_savings: "100000.00",
      new_plan_name: "Gold",
      new_tenure_months: 6,
      new_interest_pay_day: 25,
      rollover_amount: null,
    });

    const txnId = await payOut(ok.id);

    const after = (
      await db.query<{ status: string; rollover_amount: string; new_member_plan_id: string; plan_status: string }>(
        `select l.status, l.rollover_amount, l.new_member_plan_id, p.status as plan_status
         from plan_liquidations l join member_plans p on p.id = l.member_plan_id where l.id = $1`,
        [ok.id],
      )
    ).rows[0];
    expect(after).toMatchObject({ status: "paid", rollover_amount: "60000.00", plan_status: "liquidated" });

    const fresh = (
      await db.query(
        `select plan_type, status, contribution_amount, contribution_frequency, start_date = current_date as starts_today,
                maturity_date = (current_date + interval '6 months')::date as matures_in_6, interest_pay_day, from_liquidation_id
         from member_plans where id = $1`,
        [after.new_member_plan_id],
      )
    ).rows[0];
    expect(fresh).toEqual({
      plan_type: "gold",
      status: "active",
      contribution_amount: "60000.00",
      contribution_frequency: "one_off",
      starts_today: true,
      matures_in_6: true,
      interest_pay_day: 25,
      from_liquidation_id: ok.id,
    });

    // The opening money counts as paid, so the one-off new plan owes nothing.
    const progress = await db.query("select scheduled_paid, outstanding from plan_progress where plan_id = $1", [after.new_member_plan_id]);
    expect(progress.rows[0]).toEqual({ scheduled_paid: "60000.00", outstanding: "0.00" });

    // The old plan keeps what was paid out; the rest is on the new plan, verified, and Accounts has nothing to post.
    expect(await savingsOf(p)).toBe("40000.00");
    expect(await savingsOf(after.new_member_plan_id)).toBe("60000.00");
    const moves = await db.query<{ amount: string; verified: boolean }>(
      "select amount, verified_at is not null as verified from contributions where kind = 'plan_transfer' and reference = (select liquidation_no from plan_liquidations where id = $1) order by amount",
      [ok.id],
    );
    expect(moves.rows).toEqual([
      { amount: "-60000.00", verified: true },
      { amount: "60000.00", verified: true },
    ]);
    const toPost = await db.query("select 1 from contributions_awaiting_posting where member_plan_id in ($1, $2) and kind::text = 'plan_transfer'", [
      p,
      after.new_member_plan_id,
    ]);
    expect(toPost.rows).toHaveLength(0);
    // Only the payout reaches the ledger.
    expect(await journalLines((await txnRow(txnId)).journal_entry_id!)).toEqual([
      { account_code: "2110", debit: "40000.00", credit: "0.00" },
      { account_code: "1131", debit: "0.00", credit: "40000.00" },
    ]);

    // Staff can't write moves or mark a plan as coming from a liquidation themselves.
    await expect(
      commitAs(OFFICER, () =>
        db.query(
          `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
           values ($1, $2, $3, 'plan_transfer', 500, current_date, 'plan_transfer')`,
          [after.new_member_plan_id, member, lagos],
        ),
      ),
    ).rejects.toThrow(/only through a liquidation/);
    const forged = await commitAs(OFFICER, () =>
      db.query<{ from_liquidation_id: string | null }>(
        `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date,
           interest_pay_day, from_liquidation_id)
         values ($1, $2, 'gold', 5000, 'monthly', current_date, current_date + 365, 1, $3) returning from_liquidation_id`,
        [member, lagos, ok.id],
      ),
    );
    expect(forged.rows[0].from_liquidation_id).toBeNull();
  });

  it("won't pay a full payout if the savings grew since, until Operations adds a new plan for the rest", async () => {
    const p = await savedPlan(50000);
    const liq = await request(p, 50000);
    expect(liq).toMatchObject({ status: "pending_approval" });
    await commitAs(MANAGER, () => db.query("select decide_liquidation($1, true, null)", [liq.id]));
    // Another 10,000 arrives on the plan after the request.
    const c = await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into contributions (member_plan_id, member_id, branch_id, kind, amount, paid_on, payment_method)
         values ($1, $2, $3, 'scheduled', 10000, current_date, 'cash') returning id`,
        [p, member, lagos],
      ),
    );
    await commitAs(MANAGER, () => db.query("select verify_contribution($1)", [c.rows[0].id]));
    await expect(
      commitAs(LAGOS_ACCOUNTANT, () => db.query("select raise_liquidation_payment($1, $2)", [liq.id, lagosBank])),
    ).rejects.toThrow(/no new plan for the rest/);

    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select return_liquidation($1, 'Savings went up; add a plan for the rest')", [liq.id]));
    await commitAs(OFFICER, () =>
      db.query("select request_liquidation($1, null, 50000, 'Ada Obi', '058', null, '0123456789', null, $2)", [
        liq.id,
        JSON.stringify({ plan_type: "silver", contribution_amount: 10000, contribution_frequency: "monthly", tenure_months: 12, interest_pay_day: 1 }),
      ]),
    );
    await payOut(liq.id);
    const row = (await db.query<{ rollover_amount: string; new_member_plan_id: string }>("select * from plan_liquidations where id = $1", [liq.id])).rows[0];
    expect(row.rollover_amount).toBe("10000.00");
    expect(await savingsOf(row.new_member_plan_id)).toBe("10000.00");
  });
});

describe("the paying accountant checks a payment before paying it", () => {
  it("sends an approved payment back to the requester, and it needs Accounts and Internal Audit approval again", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 4000 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    await commitAs(AUDITOR, () => db.query("select audit_approve_payment($1)", [txn.id]));

    await expect(commitAs(AUDITOR, () => db.query("select return_payment_before_paying($1, 'Wrong vendor account')", [txn.id]))).rejects.toThrow(
      /not found/,
    );
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select return_payment_before_paying($1, '')", [txn.id]))).rejects.toThrow(
      /needs correcting/,
    );
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select return_payment_before_paying($1, 'Vendor account number is wrong')", [txn.id]));
    const row = await db.query("select status, decision_reason, approved_at, audited_at from finance_transactions where id = $1", [txn.id]);
    expect(row.rows[0]).toEqual({ status: "returned", decision_reason: "Payments: Vendor account number is wrong", approved_at: null, audited_at: null });

    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(LAGOS_ACCOUNTANT_2, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    await attach(LAGOS_ACCOUNTANT, txn, "payment_proof");
    await expect(commitAs(LAGOS_ACCOUNTANT, () => db.query("select pay_finance_transaction($1)", [txn.id]))).rejects.toThrow(
      /Internal Audit has to approve/,
    );
  });
});

describe("only the Receipts Confirmation Accountant credits a member's account", () => {
  async function memberJournal(by: string, lines: [string, number, number, string | null][]): Promise<string> {
    const id = (
      await commitAs(by, () =>
        db.query<{ id: string }>(
          "insert into journal_entries (branch_id, entry_date, description) values ($1, current_date, 'Member adjustment') returning id",
          [lagos],
        ),
      )
    ).rows[0].id;
    for (const [i, [account, debit, credit, member]] of lines.entries()) {
      await commitAs(by, () =>
        db.query(
          "insert into journal_lines (entry_id, line_no, branch_id, account_code, debit, credit, member_id) values ($1, $2, $3, $4, $5, $6, $7)",
          [id, i, lagos, account, debit, credit, member],
        ),
      );
    }
    return id;
  }

  it("confirms member money once Operations has checked it; nobody else can", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "member_capital", amount: 2500, member: memberId });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    if ((await db.query<{ n: boolean }>("select needs_ops_confirmation as n from finance_transactions where id = $1", [txn.id])).rows[0].n) {
      await commitAs(OFFICER, () => db.query("select confirm_member_receipt($1, 'Matches')", [txn.id]));
    }
    await expect(commitAs(CONTROLLER, () => db.query("select approve_finance_transaction($1)", [txn.id]))).rejects.toThrow(
      /only the Receipts Confirmation Accountant/,
    );
    await commitAs(CONFIRMER, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    expect((await txnRow(txn.id)).status).toBe("posted");
  });

  it("can also confirm, return or reject other receipts, but not approve payments", async () => {
    const fee = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "fee_income", amount: 150 });
    await attach(LAGOS_ACCOUNTANT, fee);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [fee.id]));
    await commitAs(CONFIRMER, () => db.query("select approve_finance_transaction($1)", [fee.id]));
    expect((await txnRow(fee.id)).status).toBe("posted");

    const savings = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "member_capital", amount: 10, member: memberId });
    await attach(LAGOS_ACCOUNTANT, savings);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [savings.id]));
    await commitAs(CONFIRMER, () => db.query("select decline_finance_transaction($1, 'returned', 'Wrong member')", [savings.id]));
    expect((await txnRow(savings.id)).status).toBe("returned");

    const payment = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 50 });
    await attach(LAGOS_ACCOUNTANT, payment);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [payment.id]));
    await expect(commitAs(CONFIRMER, () => db.query("select approve_finance_transaction($1)", [payment.id]))).rejects.toThrow(
      /can't approve this transaction/,
    );
  });

  it("is the only one who can post a journal that credits a member, while anyone with postings posts the rest", async () => {
    const credit = await memberJournal(ACCOUNTS_OFFICER, [
      ["1150", 300, 0, null],
      ["2110", 0, 300, memberId],
    ]);
    for (const who of [ACCOUNTS_OFFICER_2, CONTROLLER]) {
      await expect(commitAs(who, () => db.query("select post_journal_entry($1)", [credit]))).rejects.toThrow(
        /only the Receipts Confirmation Accountant/,
      );
    }
    await commitAs(CONFIRMER, () => db.query("select post_journal_entry($1)", [credit]));

    const ordinary = await memberJournal(ACCOUNTS_OFFICER, [
      ["5800", 40, 0, null],
      ["1131", 0, 40, null],
    ]);
    await commitAs(ACCOUNTS_OFFICER_2, () => db.query("select post_journal_entry($1)", [ordinary]));

    // Taking money off a member is not a credit, so any poster can do it; reversing that would credit them back.
    const debit = await memberJournal(ACCOUNTS_OFFICER, [
      ["2110", 20, 0, memberId],
      ["1150", 0, 20, null],
    ]);
    await commitAs(ACCOUNTS_OFFICER_2, () => db.query("select post_journal_entry($1)", [debit]));
    await expect(commitAs(ACCOUNTS_OFFICER_2, () => db.query("select reverse_journal_entry($1, 'Wrong member')", [debit]))).rejects.toThrow(
      /only the Receipts Confirmation Accountant/,
    );
    await commitAs(CONFIRMER, () => db.query("select reverse_journal_entry($1, 'Wrong member')", [debit]));
  });

  it("can be held by one active person at a time", async () => {
    const other = "00000000-0000-0000-0000-0000000000e8";
    await addStaff(other, "accounts", "accounts_officer", null);
    await expect(db.query("insert into staff_roles (staff_id, role_code) values ($1, 'receipts_confirmer')", [other])).rejects.toThrow(
      /only one person may credit/,
    );
    // A branch-scoped second copy for the same person is fine.
    await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'receipts_confirmer', $2)", [CONFIRMER, lagos]);
    await db.query("delete from staff_roles where staff_id = $1 and role_code = 'receipts_confirmer' and branch_id = $2", [CONFIRMER, lagos]);
  });

  it("is the only holder of the permission among the built-in roles", async () => {
    const holders = await db.query<{ role_code: string }>(
      "select role_code from role_permissions where permission_code = 'accounts.members.credit' order by 1",
    );
    expect(holders.rows.map((r) => r.role_code)).toEqual(["receipts_confirmer"]);
  });
});

describe("the Payments Approver", () => {
  it("approves, returns or rejects payments raised by someone else, but not their own, and not receipts", async () => {
    const payment = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 75 });
    await attach(LAGOS_ACCOUNTANT, payment);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [payment.id]));
    await commitAs(PAYMENTS_APPROVER, () => db.query("select approve_finance_transaction($1)", [payment.id]));
    expect((await txnRow(payment.id)).status).toBe("approved");

    const returned = await draft(LAGOS_ACCOUNTANT, { direction: "payment", type: "admin_expense", amount: 76 });
    await attach(LAGOS_ACCOUNTANT, returned);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [returned.id]));
    await commitAs(PAYMENTS_APPROVER, () => db.query("select decline_finance_transaction($1, 'returned', 'No invoice')", [returned.id]));
    expect((await txnRow(returned.id)).status).toBe("returned");

    const own = await draft(PAYMENTS_APPROVER, { direction: "payment", type: "admin_expense", amount: 77 });
    await attach(PAYMENTS_APPROVER, own);
    await commitAs(PAYMENTS_APPROVER, () => db.query("select submit_finance_transaction($1)", [own.id]));
    await expect(commitAs(PAYMENTS_APPROVER, () => db.query("select approve_finance_transaction($1)", [own.id]))).rejects.toThrow(
      /someone else must approve/,
    );

    const fee = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "fee_income", amount: 78 });
    await attach(LAGOS_ACCOUNTANT, fee);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [fee.id]));
    await expect(commitAs(PAYMENTS_APPROVER, () => db.query("select approve_finance_transaction($1)", [fee.id]))).rejects.toThrow(
      /can't approve this transaction/,
    );
  });
});

describe("other receipts Accounts sends for confirmation", () => {
  it("raises a refund received and the Receipts Confirmation Accountant confirms it", async () => {
    const txn = await draft(LAGOS_ACCOUNTANT, { direction: "receipt", type: "refund_received", amount: 12000 });
    await attach(LAGOS_ACCOUNTANT, txn);
    await commitAs(LAGOS_ACCOUNTANT, () => db.query("select submit_finance_transaction($1)", [txn.id]));
    await commitAs(CONFIRMER, () => db.query("select approve_finance_transaction($1)", [txn.id]));
    const row = await txnRow(txn.id);
    expect(row.status).toBe("posted");
    const credit = await db.query<{ credit: string }>(
      "select l.credit from journal_lines l join finance_transactions t on t.journal_entry_id = l.entry_id where t.id = $1 and l.account_code = '5300'",
      [txn.id],
    );
    expect(Number(credit.rows[0].credit)).toBe(12000);
  });
});
