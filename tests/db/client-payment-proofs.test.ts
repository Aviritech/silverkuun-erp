import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";

const SIG = "data:image/png;base64,iVBORw0KGgo=";
const OFFICER = "00000000-0000-0000-0000-0000000002a1";
const MARKETER = "00000000-0000-0000-0000-0000000002e9"; // brought the client in
const OTHER_STAFF = "00000000-0000-0000-0000-0000000002c1";
const MANAGER = "00000000-0000-0000-0000-0000000002b1";
const RECEIPTS = "00000000-0000-0000-0000-0000000002e1";
const ABUJA_RECEIPTS = "00000000-0000-0000-0000-0000000002e3";

let db: PGlite;
let lagos: string;
let abuja: string;
let lagosBank: string;
let memberId: string;
let planId: string;

async function addStaff(id: string, department: string, role: string | null, branchId: string | null) {
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@kuun.test`]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1::uuid, $1::text, $2, $3)", [id, `${id}@kuun.test`, department]);
  if (role) await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, $2, $3)", [id, role, branchId]);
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

type Proof = { id: string; proof_no: string; status: string; top_up_request_id: string | null; decision_note: string | null };
let fileCounter = 0;

async function upload(by: string, branch: string) {
  fileCounter += 1;
  const path = `${branch}/${by}/${fileCounter}-receipt.pdf`;
  await commitAs(by, () => db.query("insert into storage.objects (bucket_id, name) values ('client-payment-proofs', $1)", [path]));
  return path;
}

async function submit(by: string, member: string, path: string, opts: { amount?: number; type?: string } = {}) {
  return (
    await commitAs(by, () =>
      db.query<Proof>(
        `select * from submit_client_payment_proof($1, $2, current_date - 1, 'bank_transfer', 'TRF-55', $3, null, 'Paid at the bank', 'receipt.pdf', $4, 'application/pdf', 2000)`,
        [member, opts.amount ?? 20000, opts.type ?? "contribution", path],
      ),
    )
  ).rows[0];
}

beforeAll(async () => {
  db = await createTestDatabase();
  const r1 = await db.query<{ id: string }>("insert into regions (code, name) values ('SW', 'South West') returning id");
  lagos = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'LAG', 'Lagos') returning id", [r1.rows[0].id])).rows[0].id;
  abuja = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'ABJ', 'Abuja') returning id", [r1.rows[0].id])).rows[0].id;

  await addStaff(OFFICER, "administration", "admin_officer", lagos);
  await addStaff(MARKETER, "hr", null, null); // any department can bring in clients
  await addStaff(OTHER_STAFF, "credit", null, null);
  await addStaff(MANAGER, "branch_operations", "branch_manager", lagos);
  await addStaff(RECEIPTS, "accounts", "receipts_accountant", lagos);
  await addStaff(ABUJA_RECEIPTS, "accounts", "receipts_accountant", abuja);

  await db.exec("insert into ledger_accounts (code, name, account_type, parent_code, cash_flow_class) values ('1131', 'Lagos bank', 'asset', '1130', 'cash')");
  lagosBank = (await db.query<{ id: string }>("insert into bank_accounts (branch_id, name, ledger_account_code) values ($1, 'Lagos', '1131') returning id", [lagos])).rows[0].id;

  memberId = (
    await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into members (branch_id, first_name, last_name, phone, address, nin, id_type, id_number)
         values ($1, 'Ada', 'Obi', '08030000000', '1 Marina, Lagos', '41000000001', 'national_id', 'A123') returning id`,
        [lagos],
      ),
    )
  ).rows[0].id;
  for (const t of ["kyc_form", "nin_slip", "means_of_id", "utility_bill"]) {
    await commitAs(OFFICER, () =>
      db.query(
        `insert into member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes)
         values ($1, $2, $3, 'f.pdf', $4, 'application/pdf', 1000)`,
        [memberId, lagos, t, `${lagos}/${memberId}/${t}.pdf`],
      ),
    );
  }
  await commitAs(OFFICER, () => db.query("select send_member_to_staff($1, $2)", [memberId, MARKETER]));
  await commitAs(MARKETER, () => db.query("select marketer_review_member($1, null)", [memberId]));
});

async function approveMember() {
  await commitAs(OFFICER, () => db.query("select submit_member($1)", [memberId]));
  await commitAs(MANAGER, () => db.query("select approve_member($1, $2)", [memberId, SIG]));
  planId = (
    await commitAs(OFFICER, () =>
      db.query<{ id: string }>(
        `insert into member_plans (member_id, branch_id, plan_type, contribution_amount, contribution_frequency, start_date, maturity_date)
         values ($1, $2, 'gold', 5000, 'monthly', current_date - 60, current_date + 365) returning id`,
        [memberId, lagos],
      ),
    )
  ).rows[0].id;
}

describe("payment proofs staff send for their clients", () => {
  it("lets only the staff member who brought the client in send proof, with a file they uploaded", async () => {
    const path = await upload(OTHER_STAFF, lagos);
    await expect(submit(OTHER_STAFF, memberId, path)).rejects.toThrow(/clients you brought in/);
    await expect(submit(MARKETER, memberId, `${lagos}/${MARKETER}/missing.pdf`)).rejects.toThrow(/upload the proof/);
    // Someone else's upload can't be named.
    await expect(submit(MARKETER, memberId, path)).rejects.toThrow(/upload the proof/);
    // Nor can a file filed under another branch.
    await expect(submit(MARKETER, memberId, await upload(MARKETER, abuja))).rejects.toThrow(/upload the proof/);
  });

  it("can't be uploaded into someone else's folder", async () => {
    await expect(
      commitAs(MARKETER, () => db.query("insert into storage.objects (bucket_id, name) values ('client-payment-proofs', $1)", [`${lagos}/${OTHER_STAFF}/x.pdf`])),
    ).rejects.toThrow(/row-level security/);
  });

  it("waits for Accounts, and Accounts only accepts once the client's file is approved", async () => {
    const proof = await submit(MARKETER, memberId, await upload(MARKETER, lagos));
    expect(proof).toMatchObject({ status: "submitted" });
    expect(proof.proof_no).toMatch(/^PRF-\d{6}$/);

    const seen = await commitAs(RECEIPTS, () => db.query<{ id: string; submitted_by_name: string }>("select * from client_payment_proof_list()"));
    expect(seen.rows.map((r) => r.id)).toContain(proof.id);
    const notSeen = await commitAs(ABUJA_RECEIPTS, () => db.query<{ id: string }>("select * from client_payment_proof_list()"));
    expect(notSeen.rows.map((r) => r.id)).not.toContain(proof.id);
    const other = await commitAs(OTHER_STAFF, () => db.query<{ id: string }>("select * from client_payment_proof_list()"));
    expect(other.rows).toHaveLength(0);

    await expect(commitAs(RECEIPTS, () => db.query("select accept_client_payment_proof($1, $2)", [proof.id, lagosBank]))).rejects.toThrow(
      /isn't approved yet/,
    );
    await expect(commitAs(ABUJA_RECEIPTS, () => db.query("select accept_client_payment_proof($1, $2)", [proof.id, lagosBank]))).rejects.toThrow(
      /not found/,
    );

    await approveMember();
    const accepted = (
      await commitAs(RECEIPTS, () => db.query<Proof>("select * from accept_client_payment_proof($1, $2, null, $3, 'Seen on statement')", [proof.id, lagosBank, planId]))
    ).rows[0];
    expect(accepted.status).toBe("accepted");

    // It became a member inflow with the branch, ready for the officer to log on the plan.
    const inflow = (
      await db.query<{ status: string; inflow_type: string; amount: string; matched_member_id: string; matched_plan_id: string; note: string; requested_by: string }>(
        "select * from top_up_requests where id = $1",
        [accepted.top_up_request_id],
      )
    ).rows[0];
    expect(inflow).toMatchObject({ status: "with_branch", inflow_type: "contribution", matched_member_id: memberId, matched_plan_id: planId, requested_by: RECEIPTS });
    expect(Number(inflow.amount)).toBe(20000);
    expect(inflow.note).toContain(proof.proof_no);

    await commitAs(OFFICER, () => db.query("select log_top_up($1, $2, null)", [accepted.top_up_request_id, planId]));
    const mine = await commitAs(MARKETER, () => db.query<{ inflow_status: string; inflow_no: string }>("select * from client_payment_proof_list() where id = $1", [proof.id]));
    expect(mine.rows[0]).toMatchObject({ inflow_status: "logged" });
  });

  it("goes back to the sender with a reason when Accounts can't match it", async () => {
    const proof = await submit(MARKETER, memberId, await upload(MARKETER, lagos), { type: "top_up" });
    await expect(commitAs(RECEIPTS, () => db.query("select reject_client_payment_proof($1, '')", [proof.id]))).rejects.toThrow(/say why/);
    const rejected = (await commitAs(RECEIPTS, () => db.query<Proof>("select * from reject_client_payment_proof($1, 'Not on the statement')", [proof.id]))).rows[0];
    expect(rejected).toMatchObject({ status: "rejected", decision_note: "Not on the statement", top_up_request_id: null });
    await expect(commitAs(RECEIPTS, () => db.query("select accept_client_payment_proof($1, $2)", [proof.id, lagosBank]))).rejects.toThrow(/isn't waiting/);
  });

  it("can be withdrawn by the sender while it waits, and never edited directly", async () => {
    const proof = await submit(MARKETER, memberId, await upload(MARKETER, lagos));
    await expect(commitAs(OTHER_STAFF, () => db.query("select withdraw_client_payment_proof($1)", [proof.id]))).rejects.toThrow(/not found/);
    await commitAs(MARKETER, () => db.query("update client_payment_proofs set amount = 1 where id = $1", [proof.id]));
    expect(Number((await db.query<{ amount: string }>("select amount from client_payment_proofs where id = $1", [proof.id])).rows[0].amount)).toBe(20000);
    const w = (await commitAs(MARKETER, () => db.query<Proof>("select * from withdraw_client_payment_proof($1)", [proof.id]))).rows[0];
    expect(w.status).toBe("withdrawn");
  });

  it("isn't accepted by the accountant who sent it", async () => {
    // An accountant who brought in a client of their own.
    await db.exec("select set_config('app.workflow', 'on', false)");
    await db.query("update members set introduced_by = $2 where id = $1", [memberId, RECEIPTS]);
    await db.exec("select set_config('app.workflow', 'off', false)");
    const proof = await submit(RECEIPTS, memberId, await upload(RECEIPTS, lagos));
    await expect(commitAs(RECEIPTS, () => db.query("select accept_client_payment_proof($1, $2)", [proof.id, lagosBank]))).rejects.toThrow(
      /someone else in Accounts/,
    );
  });
});
