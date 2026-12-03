import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const HR_LAGOS = crypto.randomUUID(); // hr_officer for Lagos only
const ACCOUNTANT_LAGOS = crypto.randomUUID(); // receipts accountant for Lagos
const ACCOUNTANT_ABUJA = crypto.randomUUID(); // receipts accountant for Abuja
const NO_RECORD = crypto.randomUUID(); // staff member with a login but no employee record

type Person = { id: string; staffId: string | null };
let ada: Person; // Lagos
let chi: Person; // Lagos
let bola: Person; // Abuja
let manager: Person; // Lagos branch manager (performance.review, no hr.read)
let officer: Person; // Lagos accounts officer, receives payment proofs

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(HR_LAGOS, "hr", "hr_officer", lagos);
  await h.addStaff(ACCOUNTANT_LAGOS, "accounts", "receipts_accountant", lagos);
  await h.addStaff(ACCOUNTANT_ABUJA, "accounts", "receipts_accountant", abuja);
  await h.addStaff(NO_RECORD, "administration", null, null);
  ada = await h.employee({ branch: lagos, title: "Account Officer", login: true });
  chi = await h.employee({ branch: lagos, title: "Account Officer", login: true });
  bola = await h.employee({ branch: abuja, title: "Account Officer", login: true });
  manager = await h.employee({ branch: lagos, title: "Branch Manager", login: true, role: "branch_manager", roleBranch: lagos });
  officer = await h.employee({ branch: lagos, title: "Accountant", department: "accounts", login: true });
  // Linking a login sets its home branch from the employee record; the helper enters it directly.
  await db.exec("select set_config('app.workflow', 'on', false)");
  await db.query("update staff set home_branch_id = $1 where id = $2", [lagos, officer.staffId]);
  await db.exec("select set_config('app.workflow', 'off', false)");
});

async function newPolicy(title: string): Promise<string> {
  return (
    await h.commitAs(HR_LAGOS, () =>
      db.query<{ id: string }>("insert into policies (title, content) values ($1, 'Be on time.') returning id", [title]),
    )
  ).rows[0].id;
}

async function counts(as: string, policyId: string) {
  const { rows } = await h.commitAs(as, () =>
    db.query<{ acknowledged: number; staff_count: number }>(
      "select acknowledged, staff_count from policy_acknowledgement_counts() where policy_id = $1",
      [policyId],
    ),
  );
  return rows[0];
}

describe("policies", () => {
  it("need text or a document, and only HR adds them", async () => {
    await expect(h.commitAs(HR_LAGOS, () => db.query("insert into policies (title) values ('Empty')"))).rejects.toThrow(
      /policies_has_body/,
    );
    await expect(
      h.commitAs(ada.staffId!, () => db.query("insert into policies (title, content) values ('Mine', 'x')")),
    ).rejects.toThrow(/row-level security/);
  });

  it("are acknowledged once per version, by the employee themselves", async () => {
    const policy = await newPolicy("Dress code");
    await h.commitAs(ada.staffId!, () => db.query("select acknowledge_policy($1)", [policy]));
    // Acknowledging again changes nothing.
    await h.commitAs(ada.staffId!, () => db.query("select acknowledge_policy($1)", [policy]));
    const mine = await h.commitAs(ada.staffId!, () =>
      db.query<{ policy_version: number }>("select policy_version from policy_acknowledgements where policy_id = $1", [policy]),
    );
    expect(mine.rows.map((r) => r.policy_version)).toEqual([1]);

    // Nobody writes acknowledgements directly, for themselves or anyone else.
    await expect(
      h.commitAs(ada.staffId!, () =>
        db.query("insert into policy_acknowledgements (policy_id, employee_id, policy_version) values ($1, $2, 1)", [policy, chi.id]),
      ),
    ).rejects.toThrow(/acknowledge button/);
    // Colleagues don't see each other's acknowledgements.
    const others = await h.commitAs(chi.staffId!, () => db.query("select id from policy_acknowledgements where policy_id = $1", [policy]));
    expect(others.rows).toHaveLength(0);
    // Staff without an employee record can read policies but not acknowledge them.
    const visible = await h.commitAs(NO_RECORD, () => db.query("select id from policies where id = $1", [policy]));
    expect(visible.rows).toHaveLength(1);
    await expect(h.commitAs(NO_RECORD, () => db.query("select acknowledge_policy($1)", [policy]))).rejects.toThrow(/isn't linked/);
  });

  it("asks everyone again when HR bumps the version, and counts only the current version", async () => {
    const policy = await newPolicy("Code of conduct");
    await h.commitAs(ada.staffId!, () => db.query("select acknowledge_policy($1)", [policy]));
    await h.commitAs(chi.staffId!, () => db.query("select acknowledge_policy($1)", [policy]));
    await h.commitAs(bola.staffId!, () => db.query("select acknowledge_policy($1)", [policy]));

    // Lagos HR counts Lagos staff only: ada, chi, manager, officer.
    expect(await counts(HR_LAGOS, policy)).toEqual({ acknowledged: 2, staff_count: 4 });

    // The version only goes up one at a time.
    await expect(h.commitAs(HR_LAGOS, () => db.query("update policies set version = 5 where id = $1", [policy]))).rejects.toThrow(
      /one at a time/,
    );
    await h.commitAs(HR_LAGOS, () => db.query("update policies set content = 'Updated', version = version + 1 where id = $1", [policy]));
    expect(await counts(HR_LAGOS, policy)).toEqual({ acknowledged: 0, staff_count: 4 });

    const ack = await h.commitAs(ada.staffId!, () =>
      db.query<{ policy_version: number }>("select * from acknowledge_policy($1)", [policy]),
    );
    expect(ack.rows[0].policy_version).toBe(2);
    expect(await counts(HR_LAGOS, policy)).toEqual({ acknowledged: 1, staff_count: 4 });
  });

  it("can't be acknowledged or read by staff once archived", async () => {
    const policy = await newPolicy("Old leave rules");
    await h.commitAs(HR_LAGOS, () => db.query("update policies set is_active = false where id = $1", [policy]));
    const visible = await h.commitAs(ada.staffId!, () => db.query("select id from policies where id = $1", [policy]));
    expect(visible.rows).toHaveLength(0);
    await expect(h.commitAs(ada.staffId!, () => db.query("select acknowledge_policy($1)", [policy]))).rejects.toThrow(
      /archived/,
    );
    const hr = await h.commitAs(HR_LAGOS, () => db.query("select id from policies where id = $1", [policy]));
    expect(hr.rows).toHaveLength(1);
  });

  it("documents are uploaded only by HR", async () => {
    await h.commitAs(HR_LAGOS, () => db.query("insert into storage.objects (bucket_id, name) values ('hr-policies', 'x/conduct.pdf')"));
    await expect(
      h.commitAs(ada.staffId!, () => db.query("insert into storage.objects (bucket_id, name) values ('hr-policies', 'y/fake.pdf')")),
    ).rejects.toThrow(/row-level security/);
    const read = await h.commitAs(ada.staffId!, () => db.query("select name from storage.objects where bucket_id = 'hr-policies'"));
    expect(read.rows).toHaveLength(1);
  });
});

function submit(staffId: string, employeeId: string | null, period: string, opts: { file?: boolean; path?: string } = {}) {
  const withFile = opts.file ?? true;
  const path = opts.path ?? `${employeeId}/monthly-reports/${crypto.randomUUID()}-report.pdf`;
  return h.commitAs(staffId, () =>
    db.query<{ id: string; reviewed_at: string | null; storage_path: string }>(
      "select * from submit_monthly_report($1::date, 'November', 'Did things', $2, $3, $4, $5)",
      withFile ? [period, "report.pdf", path, "application/pdf", 1000] : [period, null, null, null, null],
    ),
  );
}

describe("monthly reports", () => {
  it("are one per employee per month; resubmitting replaces the report and clears the review", async () => {
    const first = (await submit(ada.staffId!, ada.id, "2026-11-14")).rows[0];
    await h.commitAs(manager.staffId!, () => db.query("select review_monthly_report($1, 'Good month')", [first.id]));

    const again = (await submit(ada.staffId!, ada.id, "2026-11-01")).rows[0];
    expect(again.id).toBe(first.id);
    expect(again.reviewed_at).toBeNull();
    expect(again.storage_path).not.toBe(first.storage_path);

    // Resubmitting without a file keeps the document.
    const keep = (await submit(ada.staffId!, ada.id, "2026-11-01", { file: false })).rows[0];
    expect(keep.storage_path).toBe(again.storage_path);

    const all = await h.commitAs(ada.staffId!, () => db.query("select id from monthly_reports where employee_id = $1", [ada.id]));
    expect(all.rows).toHaveLength(1);
  });

  it("need a document the first time, and can't be for a future month", async () => {
    await expect(submit(chi.staffId!, chi.id, "2026-10-01", { file: false })).rejects.toThrow(/attach your report/);
    await expect(
      h.commitAs(chi.staffId!, () =>
        db.query("select submit_monthly_report((current_date + interval '1 month')::date, 't', 's', 'r.pdf', $1, 'application/pdf', 10)", [
          `${chi.id}/monthly-reports/r.pdf`,
        ]),
      ),
    ).rejects.toThrow(/future month/);
  });

  it("take documents only from the employee's own folder", async () => {
    await expect(submit(chi.staffId!, chi.id, "2026-09-01", { path: `${ada.id}/monthly-reports/a.pdf` })).rejects.toThrow(/own folder/);
    // Storage: their own folder, yes; a colleague's, no.
    await h.commitAs(chi.staffId!, () =>
      db.query("insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [`${chi.id}/monthly-reports/ok.pdf`]),
    );
    await expect(
      h.commitAs(chi.staffId!, () =>
        db.query("insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [`${ada.id}/monthly-reports/no.pdf`]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("are reviewed by HR or heads for the branch, never by the author or other branches", async () => {
    const report = (await submit(chi.staffId!, chi.id, "2026-08-01")).rows[0];
    // Abuja staff and colleagues can't see it.
    const bolaSees = await h.commitAs(bola.staffId!, () => db.query("select id from monthly_reports where id = $1", [report.id]));
    expect(bolaSees.rows).toHaveLength(0);
    await expect(h.commitAs(ada.staffId!, () => db.query("select review_monthly_report($1, 'Nice')", [report.id]))).rejects.toThrow(
      /report not found/,
    );
    // The head reviews without HR file access, and can download the document.
    await h.commitAs(manager.staffId!, () => db.query("select review_monthly_report($1, 'Clear and complete')", [report.id]));
    await db.query("insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [report.storage_path]);
    const file = await h.commitAs(manager.staffId!, () => db.query("select name from storage.objects where name = $1", [report.storage_path]));
    expect(file.rows).toHaveLength(1);
    // ...but not anything else in the employee's folder.
    const other = await h.commitAs(manager.staffId!, () =>
      db.query("select name from storage.objects where bucket_id = 'hr-documents' and name like $1", [`${chi.id}/monthly-reports/ok.pdf`]),
    );
    expect(other.rows).toHaveLength(0);

    // Internal auditors read reports but stay read-only.
    const AUDITOR = crypto.randomUUID();
    await h.addStaff(AUDITOR, "internal_audit", "internal_auditor", null);
    const auditorSees = await h.commitAs(AUDITOR, () => db.query("select id from monthly_reports where id = $1", [report.id]));
    expect(auditorSees.rows).toHaveLength(1);
    await expect(h.commitAs(AUDITOR, () => db.query("select review_monthly_report($1, 'Fine')", [report.id]))).rejects.toThrow(
      /can read this report but not review it/,
    );

    // A comment is needed, and nobody reviews their own report.
    await expect(h.commitAs(HR_LAGOS, () => db.query("select review_monthly_report($1, '  ')", [report.id]))).rejects.toThrow(
      /write a comment/,
    );
    const own = (await submit(manager.staffId!, manager.id, "2026-08-01")).rows[0];
    await expect(h.commitAs(manager.staffId!, () => db.query("select review_monthly_report($1, 'Me')", [own.id]))).rejects.toThrow(
      /your own report/,
    );
    // Nobody edits a report directly: there is no update policy, and the guard refuses even the table owner's
    // direct edits outside the workflow.
    const direct = await h.commitAs(HR_LAGOS, () => db.query("update monthly_reports set review_comment = 'x' where id = $1", [report.id]));
    expect(direct.affectedRows).toBe(0);
    await expect(db.query("update monthly_reports set review_comment = 'x' where id = $1", [report.id])).rejects.toThrow(
      /buttons on the reports page/,
    );
  });

  it("gives heads the names of the people they review", async () => {
    const { rows } = await h.commitAs(manager.staffId!, () => db.query<{ id: string }>("select id from monthly_report_people()"));
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(chi.id);
    expect(ids).not.toContain(bola.id);
    const none = await h.commitAs(ada.staffId!, () => db.query("select id from monthly_report_people()"));
    expect(none.rows).toHaveLength(0);
  });

  it("can be deleted by the employee only before review", async () => {
    const report = (await submit(ada.staffId!, ada.id, "2026-07-01")).rows[0];
    // A reviewer can't delete it.
    const byHr = await h.commitAs(HR_LAGOS, () => db.query("delete from monthly_reports where id = $1 returning id", [report.id]));
    expect(byHr.rows).toHaveLength(0);

    await h.commitAs(HR_LAGOS, () => db.query("select review_monthly_report($1, 'Seen')", [report.id]));
    const reviewed = await h.commitAs(ada.staffId!, () => db.query("delete from monthly_reports where id = $1 returning id", [report.id]));
    expect(reviewed.rows).toHaveLength(0);

    const fresh = (await submit(ada.staffId!, ada.id, "2026-06-01")).rows[0];
    const deleted = await h.commitAs(ada.staffId!, () => db.query("delete from monthly_reports where id = $1 returning id", [fresh.id]));
    expect(deleted.rows).toHaveLength(1);
  });
});

async function sendProof(from: string, to: string, department = "accounts"): Promise<string> {
  return (
    await h.commitAs(from, () =>
      db.query<{ id: string }>(
        `insert into payment_proofs (officer_id, department_code, amount, payment_date, reference, file_name, storage_path, mime_type, size_bytes)
         values ($1, $2, 25000, current_date, 'TRF-1', 'receipt.pdf', $3, 'application/pdf', 2000) returning id`,
        [to, department, `${from}/${crypto.randomUUID()}-receipt.pdf`],
      ),
    )
  ).rows[0].id;
}

describe("payment proofs", () => {
  it("can be sent by staff without an employee record, to an officer chosen from a department", async () => {
    const { rows } = await h.commitAs(NO_RECORD, () =>
      db.query<{ id: string }>("select id from payment_officers('accounts')"),
    );
    expect(rows.map((r) => r.id)).toContain(officer.staffId);
    const proof = await sendProof(NO_RECORD, officer.staffId!);
    expect(proof).toBeTruthy();
  });

  it("refuse sending to yourself, a wrong department, a future date or someone else's folder", async () => {
    await expect(sendProof(officer.staffId!, officer.staffId!)).rejects.toThrow(/other than yourself/);
    await expect(sendProof(ada.staffId!, officer.staffId!, "credit")).rejects.toThrow(/isn't in the department/);
    await expect(
      h.commitAs(ada.staffId!, () =>
        db.query(
          `insert into payment_proofs (officer_id, department_code, payment_date, file_name, storage_path, mime_type, size_bytes)
           values ($1, 'accounts', current_date + 1, 'r.pdf', $2, 'application/pdf', 10)`,
          [officer.staffId, `${ada.staffId}/r.pdf`],
        ),
      ),
    ).rejects.toThrow(/future/);
    await expect(
      h.commitAs(ada.staffId!, () =>
        db.query(
          `insert into payment_proofs (officer_id, department_code, file_name, storage_path, mime_type, size_bytes)
           values ($1, 'accounts', 'r.pdf', $2, 'application/pdf', 10)`,
          [officer.staffId, `${chi.staffId}/r.pdf`],
        ),
      ),
    ).rejects.toThrow(/own folder/);
    await expect(
      h.commitAs(ada.staffId!, () =>
        db.query("insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)", [`${chi.staffId}/r.pdf`]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("are seen by the sender, the officer and Accounts for the officer's branch only", async () => {
    const proof = await sendProof(ada.staffId!, officer.staffId!);
    const sees = async (who: string) =>
      (await h.commitAs(who, () => db.query("select id from payment_proofs where id = $1", [proof]))).rows.length === 1;
    expect(await sees(ada.staffId!)).toBe(true);
    expect(await sees(officer.staffId!)).toBe(true);
    expect(await sees(ACCOUNTANT_LAGOS)).toBe(true);
    expect(await sees(ACCOUNTANT_ABUJA)).toBe(false);
    expect(await sees(chi.staffId!)).toBe(false);
    expect(await sees(HR_LAGOS)).toBe(false);
  });

  it("are confirmed only by the officer, and confirmed is final", async () => {
    const proof = await sendProof(ada.staffId!, officer.staffId!);
    await expect(h.commitAs(ada.staffId!, () => db.query("select answer_payment_proof($1, true)", [proof]))).rejects.toThrow(
      /only the account officer/,
    );
    await expect(h.commitAs(ACCOUNTANT_LAGOS, () => db.query("select answer_payment_proof($1, true)", [proof]))).rejects.toThrow(
      /only the account officer/,
    );
    await expect(h.commitAs(chi.staffId!, () => db.query("select answer_payment_proof($1, true)", [proof]))).rejects.toThrow(
      /payment not found/,
    );
    const direct = await h.commitAs(ada.staffId!, () => db.query("update payment_proofs set status = 'confirmed' where id = $1", [proof]));
    expect(direct.affectedRows).toBe(0);
    await expect(db.query("update payment_proofs set officer_note = 'x' where id = $1", [proof])).rejects.toThrow(/only the account officer/);

    await h.commitAs(officer.staffId!, () => db.query("select answer_payment_proof($1, false, 'Not in the account yet')", [proof]));
    const pending = await db.query<{ status: string; officer_note: string }>("select status, officer_note from payment_proofs where id = $1", [proof]);
    expect(pending.rows[0]).toEqual({ status: "pending", officer_note: "Not in the account yet" });

    await h.commitAs(officer.staffId!, () => db.query("select answer_payment_proof($1, true)", [proof]));
    const confirmed = await db.query<{ status: string; confirmed_by: string }>("select status, confirmed_by from payment_proofs where id = $1", [proof]);
    expect(confirmed.rows[0]).toEqual({ status: "confirmed", confirmed_by: officer.staffId });
    await expect(
      h.commitAs(officer.staffId!, () => db.query("select answer_payment_proof($1, false, 'Oops')", [proof])),
    ).rejects.toThrow(/already been confirmed/);
  });

  it("let only the people who see the proof download its receipt", async () => {
    const proof = await sendProof(ada.staffId!, officer.staffId!);
    const path = (await db.query<{ storage_path: string }>("select storage_path from payment_proofs where id = $1", [proof])).rows[0].storage_path;
    await db.query("insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)", [path]);
    const reads = async (who: string) =>
      (await h.commitAs(who, () => db.query("select name from storage.objects where name = $1", [path]))).rows.length === 1;
    expect(await reads(officer.staffId!)).toBe(true);
    expect(await reads(ACCOUNTANT_LAGOS)).toBe(true);
    expect(await reads(chi.staffId!)).toBe(false);
  });
});
