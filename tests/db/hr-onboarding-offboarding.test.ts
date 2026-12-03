import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const HR_OFFICER = crypto.randomUUID(); // hr_officer for Lagos
const ABUJA_HR = crypto.randomUUID(); // hr_officer for Abuja
const HEAD_OF_HR = crypto.randomUUID(); // head_of_hr, whole organisation

type Person = { id: string; staffId: string | null };

async function onProbation(p: Person) {
  await db.exec("select set_config('app.workflow', 'on', false)");
  try {
    await db.query("update employees set status = 'probation', confirmed_on = null where id = $1", [p.id]);
  } finally {
    await db.exec("select set_config('app.workflow', 'off', false)");
  }
}

let fileCounter = 0;

/** Uploads a file to the hr-documents bucket as the given user (subject to the storage policies). */
async function upload(userId: string, employeeId: string): Promise<string> {
  const path = `${employeeId}/${++fileCounter}-letter.pdf`;
  await h.commitAs(userId, () => db.query("insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [path]));
  return path;
}

/** HR files an offer letter on the employee's record and returns the document id. */
async function offerLetter(userId: string, employeeId: string): Promise<string> {
  const path = await upload(userId, employeeId);
  const { rows } = await h.commitAs(userId, () =>
    db.query<{ id: string }>(
      `insert into employee_documents (employee_id, document_type, file_name, storage_path, mime_type, size_bytes)
       values ($1, 'offer_letter', 'offer.pdf', $2, 'application/pdf', 1000) returning id`,
      [employeeId, path],
    ),
  );
  return rows[0].id;
}

async function startOnboarding(hr: string, employeeId: string, docs: string[] | null = null) {
  const letter = await offerLetter(hr, employeeId);
  const { rows } = await h.commitAs(hr, () =>
    db.query<{ id: string; status: string; required_documents: string[] }>(
      "select * from start_onboarding($1, current_date + 7, $2, 'Welcome aboard', $3)",
      [employeeId, letter, docs],
    ),
  );
  return rows[0];
}

async function caseStatus(table: string, id: string): Promise<string> {
  return (await db.query<{ status: string }>(`select status from ${table} where id = $1`, [id])).rows[0].status;
}

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(HR_OFFICER, "hr", "hr_officer", lagos);
  await h.addStaff(ABUJA_HR, "hr", "hr_officer", abuja);
  await h.addStaff(HEAD_OF_HR, "hr", "head_of_hr", null);
});

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

describe("onboarding", () => {
  it("starts only for someone on probation, once at a time, by HR for their branch", async () => {
    const hire = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const letter = await offerLetter(HR_OFFICER, hire.id);
    await expect(
      h.commitAs(HR_OFFICER, () => db.query("select start_onboarding($1, current_date, $2)", [hire.id, letter])),
    ).rejects.toThrow(/only staff on probation/);

    await onProbation(hire);
    await expect(
      h.commitAs(ABUJA_HR, () => db.query("select start_onboarding($1, current_date, $2)", [hire.id, letter])),
    ).rejects.toThrow(/employee not found/);

    const started = (
      await h.commitAs(HR_OFFICER, () =>
        db.query<{ status: string; required_documents: string[] }>(
          "select * from start_onboarding($1, current_date, $2, null, array[' Guarantor form ', 'guarantor form', '', 'CV'])",
          [hire.id, letter],
        ),
      )
    ).rows[0];
    expect(started.status).toBe("invited");
    expect(started.required_documents).toEqual(["Guarantor form", "CV"]);

    await expect(
      h.commitAs(HR_OFFICER, () => db.query("select start_onboarding($1, current_date, $2)", [hire.id, letter])),
    ).rejects.toThrow(/already has an onboarding in progress/);
  });

  it("needs an offer letter on the employee's own file", async () => {
    const a = await h.employee({ branch: lagos, title: "Account Officer" });
    const b = await h.employee({ branch: lagos, title: "Account Officer" });
    await onProbation(a);
    await onProbation(b);
    const lettersForB = await offerLetter(HR_OFFICER, b.id);
    await expect(
      h.commitAs(HR_OFFICER, () => db.query("select start_onboarding($1, current_date, $2)", [a.id, lettersForB])),
    ).rejects.toThrow(/attach the offer letter/);
  });

  it("uses the default document list when HR names none", async () => {
    const hire = await h.employee({ branch: lagos, title: "Account Officer" });
    await onProbation(hire);
    const c = await startOnboarding(HR_OFFICER, hire.id);
    expect(c.required_documents).toHaveLength(6);
    expect(c.required_documents[0]).toBe("Passport photograph");
  });

  it("is never started or handled by HR on their own record", async () => {
    const hrPerson = await h.employee({ branch: lagos, title: "HR Officer", login: true, role: "hr_officer", roleBranch: lagos });
    await onProbation(hrPerson);
    const letter = await offerLetter(HEAD_OF_HR, hrPerson.id);
    await expect(
      h.commitAs(hrPerson.staffId!, () => db.query("select start_onboarding($1, current_date, $2)", [hrPerson.id, letter])),
    ).rejects.toThrow(/someone else has to make this change/);

    const c = (
      await h.commitAs(HEAD_OF_HR, () =>
        db.query<{ id: string }>("select * from start_onboarding($1, current_date, $2)", [hrPerson.id, letter]),
      )
    ).rows[0];
    await expect(
      h.commitAs(hrPerson.staffId!, () => db.query("select finish_onboarding($1, false)", [c.id])),
    ).rejects.toThrow(/handle your own onboarding/);
  });

  it("lets the new hire answer, upload to their own folder only, and HR complete after acceptance", async () => {
    const hire = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const other = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    await onProbation(hire);
    const c = await startOnboarding(HR_OFFICER, hire.id, ["Guarantor form", "Bank details"]);

    // The new hire sees their onboarding; someone else doesn't.
    expect((await h.commitAs(hire.staffId!, () => db.query("select id from onboarding_cases where id = $1", [c.id]))).rows).toHaveLength(1);
    expect((await h.commitAs(other.staffId!, () => db.query("select id from onboarding_cases where id = $1", [c.id]))).rows).toHaveLength(0);

    await h.commitAs(hire.staffId!, () => db.query("select mark_onboarding_seen($1)", [c.id]));
    expect((await db.query<{ first_seen_at: string | null }>("select first_seen_at from onboarding_cases where id = $1", [c.id])).rows[0].first_seen_at).not.toBeNull();

    // No direct edits: there is no update policy, and the guard refuses even HR.
    await h.commitAs(hire.staffId!, () => db.query("update onboarding_cases set status = 'completed' where id = $1", [c.id]));
    expect(await caseStatus("onboarding_cases", c.id)).toBe("invited");
    await expect(db.query("update onboarding_cases set status = 'completed' where id = $1", [c.id])).rejects.toThrow(
      /change only through/,
    );

    // HR can't complete before the offer is accepted.
    await expect(h.commitAs(HR_OFFICER, () => db.query("select finish_onboarding($1, true)", [c.id]))).rejects.toThrow(
      /hasn't accepted the offer/,
    );

    // Uploads can't go in someone else's folder.
    await expect(upload(hire.staffId!, other.id)).rejects.toThrow();

    // A file that was never uploaded can't be filed; nor can a file in someone else's folder.
    await expect(
      h.commitAs(hire.staffId!, () =>
        db.query("select respond_to_offer($1, true, null, 'a.pdf', $2, 'application/pdf', 100)", [c.id, `${hire.id}/missing.pdf`]),
      ),
    ).rejects.toThrow(/hasn't been uploaded/);
    const othersFile = await upload(other.staffId!, other.id);
    await expect(
      h.commitAs(hire.staffId!, () =>
        db.query("select add_onboarding_document($1, 'Bank details', 'other', 'b.pdf', $2, 'application/pdf', 100)", [c.id, othersFile]),
      ),
    ).rejects.toThrow(/your own folder/);

    // Someone else can't file documents on the new hire's onboarding.
    const otherOwn = await upload(other.staffId!, other.id);
    await expect(
      h.commitAs(other.staffId!, () =>
        db.query("select add_onboarding_document($1, 'Bank details', 'other', 'b.pdf', $2, 'application/pdf', 100)", [c.id, otherOwn]),
      ),
    ).rejects.toThrow(/onboarding not found/);

    // The new hire can't file HR's kinds of documents.
    const own = await upload(hire.staffId!, hire.id);
    await expect(
      h.commitAs(hire.staffId!, () =>
        db.query("select add_onboarding_document($1, 'Contract', 'employment_contract', 'c.pdf', $2, 'application/pdf', 100)", [c.id, own]),
      ),
    ).rejects.toThrow(/comes from HR/);

    // A guarantor form, labelled as asked.
    const doc = (
      await h.commitAs(hire.staffId!, () =>
        db.query<{ document_type: string; label: string; uploaded_by: string }>(
          "select * from add_onboarding_document($1, 'Guarantor form', 'guarantor_form', 'g.pdf', $2, 'application/pdf', 100)",
          [c.id, own],
        ),
      )
    ).rows[0];
    expect(doc).toMatchObject({ document_type: "guarantor_form", label: "Guarantor form", uploaded_by: hire.staffId });

    // Declining needs the signed letter; then they change their mind and accept.
    await expect(
      h.commitAs(hire.staffId!, () => db.query("select respond_to_offer($1, false, null, null, null, null, null)", [c.id])),
    ).rejects.toThrow(/upload your signed rejection letter/);
    const decline = await upload(hire.staffId!, hire.id);
    await h.commitAs(hire.staffId!, () =>
      db.query("select respond_to_offer($1, false, 'Not now', 'no.pdf', $2, 'application/pdf', 100)", [c.id, decline]),
    );
    expect(await caseStatus("onboarding_cases", c.id)).toBe("offer_declined");
    const accept = await upload(hire.staffId!, hire.id);
    await h.commitAs(hire.staffId!, () =>
      db.query("select respond_to_offer($1, true, 'Happy to join', 'yes.pdf', $2, 'application/pdf', 100)", [c.id, accept]),
    );
    expect(await caseStatus("onboarding_cases", c.id)).toBe("offer_accepted");

    await h.commitAs(HR_OFFICER, () => db.query("select finish_onboarding($1, true, 'All in')", [c.id]));
    expect(await caseStatus("onboarding_cases", c.id)).toBe("completed");

    // Once it is closed, the new hire can't add documents any more.
    const late = await upload(hire.staffId!, hire.id);
    await expect(
      h.commitAs(hire.staffId!, () =>
        db.query("select add_onboarding_document($1, 'Bank details', 'other', 'b.pdf', $2, 'application/pdf', 100)", [c.id, late]),
      ),
    ).rejects.toThrow(/this onboarding is closed/);
    await expect(h.commitAs(HR_OFFICER, () => db.query("select finish_onboarding($1, false)", [c.id]))).rejects.toThrow(
      /already completed/,
    );
  });

  it("can be edited and cancelled by HR while open", async () => {
    const hire = await h.employee({ branch: lagos, title: "Account Officer" });
    await onProbation(hire);
    const c = await startOnboarding(HR_OFFICER, hire.id);
    const newLetter = await offerLetter(HR_OFFICER, hire.id);
    const updated = (
      await h.commitAs(HR_OFFICER, () =>
        db.query<{ offer_letter_id: string; required_documents: string[] }>(
          "select * from update_onboarding($1, current_date + 14, 'Updated', array['CV'], $2)",
          [c.id, newLetter],
        ),
      )
    ).rows[0];
    expect(updated).toMatchObject({ offer_letter_id: newLetter, required_documents: ["CV"] });

    await h.commitAs(HR_OFFICER, () => db.query("select finish_onboarding($1, false, 'Did not turn up')", [c.id]));
    expect(await caseStatus("onboarding_cases", c.id)).toBe("cancelled");
    // Cancelling doesn't record an exit.
    expect((await db.query<{ status: string }>("select status from employees where id = $1", [hire.id])).rows[0].status).toBe("probation");
    // And a new onboarding can start.
    await startOnboarding(HR_OFFICER, hire.id);
  });
});

// ---------------------------------------------------------------------------
// Resignation and offboarding
// ---------------------------------------------------------------------------

async function resign(p: Person, lastDay: string | null = null) {
  const { rows } = await h.commitAs(p.staffId!, () =>
    db.query<{ id: string; status: string }>("select * from submit_resignation('I am leaving to study.', $1::date)", [lastDay]),
  );
  return rows[0];
}

/** Takes a resignation as far as cleared, with the given last working day. */
async function toCleared(p: Person, officer: Person, lastDay: string) {
  const c = await resign(p);
  await h.commitAs(HR_OFFICER, () => db.query("select review_resignation($1, $2::date, 'Fine')", [c.id, lastDay]));
  await h.commitAs(HR_OFFICER, () => db.query("select send_resignation_to_clearance($1, array[$2]::uuid[], 'Check loans')", [c.id, officer.id]));
  await h.commitAs(officer.staffId!, () => db.query("select clear_resignation($1, 'Nothing owed')", [c.id]));
  return c;
}

async function employeeRow(id: string) {
  return (
    await db.query<{ status: string; exit_date: string | null; staff_active: boolean }>(
      `select e.status, e.exit_date::text, s.is_active as staff_active
       from employees e left join staff s on s.id = e.staff_id where e.id = $1`,
      [id],
    )
  ).rows[0];
}

describe("resignation", () => {
  let officer: Person;

  beforeAll(async () => {
    officer = await h.employee({ branch: lagos, title: "Accountant", department: "accounts", login: true });
  });

  it("needs a letter, allows one at a time, and can be withdrawn only up to HR review", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    await expect(h.commitAs(p.staffId!, () => db.query("select submit_resignation('  ')"))).rejects.toThrow(
      /write your resignation letter or upload it/,
    );
    await expect(
      h.commitAs(p.staffId!, () => db.query("select submit_resignation('Bye', current_date - 1)")),
    ).rejects.toThrow(/can't be in the past/);

    const c = await resign(p);
    await expect(resign(p)).rejects.toThrow(/already have a resignation in progress/);

    await h.commitAs(p.staffId!, () => db.query("select withdraw_resignation($1)", [c.id]));
    expect(await caseStatus("resignation_cases", c.id)).toBe("withdrawn");

    // A new one, reviewed and sent to clearance: too late to withdraw.
    const again = await resign(p);
    await h.commitAs(HR_OFFICER, () => db.query("select review_resignation($1, current_date + 10)", [again.id]));
    await h.commitAs(p.staffId!, () => db.query("select withdraw_resignation($1)", [again.id])); // still hr_review: allowed
    const third = await resign(p);
    await h.commitAs(HR_OFFICER, () => db.query("select review_resignation($1, current_date + 10)", [third.id]));
    await h.commitAs(HR_OFFICER, () => db.query("select send_resignation_to_clearance($1, array[$2]::uuid[])", [third.id, officer.id]));
    await expect(h.commitAs(p.staffId!, () => db.query("select withdraw_resignation($1)", [third.id]))).rejects.toThrow(
      /past the point where it can be withdrawn/,
    );
  });

  it("accepts an uploaded letter from the employee's own folder only", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const q = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const theirs = await upload(q.staffId!, q.id);
    await expect(
      h.commitAs(p.staffId!, () =>
        db.query("select submit_resignation(null, null, 'r.pdf', $1, 'application/pdf', 100)", [theirs]),
      ),
    ).rejects.toThrow(/your own folder/);
    const mine = await upload(p.staffId!, p.id);
    const c = (
      await h.commitAs(p.staffId!, () =>
        db.query<{ letter_document_id: string }>("select * from submit_resignation(null, null, 'r.pdf', $1, 'application/pdf', 100)", [mine]),
      )
    ).rows[0];
    const doc = (await db.query<{ document_type: string; label: string }>("select document_type, label from employee_documents where id = $1", [c.letter_document_id])).rows[0];
    expect(doc).toEqual({ document_type: "exit_letter", label: "Resignation letter" });
  });

  it("runs the questionnaire: the employee may start it, and every question must be answered", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const c = await resign(p);
    const started = (
      await h.commitAs(p.staffId!, () => db.query<{ status: string; questions: string[] }>("select * from start_exit_questionnaire($1)", [c.id]))
    ).rows[0];
    expect(started.status).toBe("exit_interview");
    expect(started.questions).toHaveLength(8);

    await expect(
      h.commitAs(p.staffId!, () => db.query("select submit_exit_questionnaire($1, $2::text[])", [c.id, ["One answer"]])),
    ).rejects.toThrow(/answer every question/);
    const answers = Array.from({ length: 8 }, (_, i) => `Answer ${i + 1}`);
    answers[3] = " ";
    await expect(
      h.commitAs(p.staffId!, () => db.query("select submit_exit_questionnaire($1, $2::text[])", [c.id, answers])),
    ).rejects.toThrow(/answer question 4/);
    answers[3] = "Good";
    await h.commitAs(p.staffId!, () => db.query("select submit_exit_questionnaire($1, $2::text[])", [c.id, answers]));
    expect(await caseStatus("resignation_cases", c.id)).toBe("hr_review");

    // Once HR has arranged something, the employee can't start it themselves.
    const p2 = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const c2 = await resign(p2);
    await h.commitAs(HR_OFFICER, () => db.query("select schedule_exit_interview($1, now() + interval '2 days', 'Board room')", [c2.id]));
    await expect(h.commitAs(p2.staffId!, () => db.query("select start_exit_questionnaire($1)", [c2.id]))).rejects.toThrow(
      /already arranged/,
    );
    await h.commitAs(p2.staffId!, () => db.query("select accept_exit_interview($1)", [c2.id]));
    expect(await caseStatus("resignation_cases", c2.id)).toBe("hr_review");
  });

  it("snapshots the questions, so changing the list later doesn't change what was asked", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const c = await resign(p);
    await h.commitAs(HR_OFFICER, () => db.query("select send_exit_questionnaire($1)", [c.id]));
    await expect(
      h.commitAs(HR_OFFICER, () => db.query("insert into exit_questions (text, sort_order) values ('New?', 9)")),
    ).rejects.toThrow();
    await h.commitAs(HEAD_OF_HR, () => db.query("insert into exit_questions (text, sort_order) values ('New?', 9)"));
    const { rows } = await db.query<{ questions: string[] }>("select questions from resignation_cases where id = $1", [c.id]);
    expect(rows[0].questions).toHaveLength(8);
    await h.commitAs(HEAD_OF_HR, () => db.query("update exit_questions set is_active = false where text = 'New?'"));
  });

  it("shows clearance officers only what they need, and lets them clear", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const bystander = await h.employee({ branch: lagos, title: "Accountant", department: "accounts", login: true });
    const c = await resign(p);
    await h.commitAs(p.staffId!, () => db.query("select start_exit_questionnaire($1)", [c.id]));
    await h.commitAs(p.staffId!, () =>
      db.query("select submit_exit_questionnaire($1, $2::text[])", [c.id, Array.from({ length: 8 }, () => "Secret answer")]),
    );

    // Clearance can't be requested before HR review, nor from the leaver themselves.
    await expect(
      h.commitAs(HR_OFFICER, () => db.query("select send_resignation_to_clearance($1, array[$2]::uuid[])", [c.id, officer.id])),
    ).rejects.toThrow(/can't be done while the resignation is hr review|review the resignation/);
    await h.commitAs(HR_OFFICER, () => db.query("select review_resignation($1, current_date + 5, 'HR only note')", [c.id]));
    await expect(
      h.commitAs(HR_OFFICER, () => db.query("select send_resignation_to_clearance($1, array[$2]::uuid[])", [c.id, p.id])),
    ).rejects.toThrow(/can't clear themselves/);
    await h.commitAs(HR_OFFICER, () =>
      db.query("select send_resignation_to_clearance($1, array[$2]::uuid[], 'Check advances')", [c.id, officer.id]),
    );

    // The officer can't read the resignation row (letter, answers) or HR's note, only the clearance view.
    expect((await h.commitAs(officer.staffId!, () => db.query("select id from resignation_cases where id = $1", [c.id]))).rows).toHaveLength(0);
    expect((await h.commitAs(officer.staffId!, () => db.query("select * from resignation_review_notes where case_id = $1", [c.id]))).rows).toHaveLength(0);
    const view = await h.commitAs(officer.staffId!, () => db.query<Record<string, unknown>>("select * from my_clearance_cases() where id = $1", [c.id]));
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).toMatchObject({ status: "clearance", clearance_note: "Check advances" });
    expect(Object.keys(view.rows[0])).not.toContain("answers");

    // The employee sees their answers but not HR's note; HR sees both.
    expect((await h.commitAs(p.staffId!, () => db.query<{ answers: string[] }>("select answers from resignation_cases where id = $1", [c.id]))).rows[0].answers[0]).toBe("Secret answer");
    expect((await h.commitAs(p.staffId!, () => db.query("select * from resignation_review_notes where case_id = $1", [c.id]))).rows).toHaveLength(0);
    expect((await h.commitAs(HR_OFFICER, () => db.query<{ note: string }>("select note from resignation_review_notes where case_id = $1", [c.id]))).rows[0].note).toBe("HR only note");

    // Someone who wasn't named sees nothing and can't clear.
    expect((await h.commitAs(bystander.staffId!, () => db.query("select * from my_clearance_cases()"))).rows).toHaveLength(0);
    await expect(h.commitAs(bystander.staffId!, () => db.query("select clear_resignation($1)", [c.id]))).rejects.toThrow(/not found/);
    // Nor can the leaver.
    await expect(h.commitAs(p.staffId!, () => db.query("select clear_resignation($1)", [c.id]))).rejects.toThrow(/not found|can't clear yourself/);

    await h.commitAs(officer.staffId!, () => db.query("select clear_resignation($1, 'Nothing outstanding')", [c.id]));
    const cleared = (await db.query<{ status: string; cleared_by: string }>("select status, cleared_by from resignation_cases where id = $1", [c.id])).rows[0];
    expect(cleared).toEqual({ status: "cleared", cleared_by: officer.staffId });
  });

  it("needs the Head of HR to close, and closing marks the employee resigned and switches off their login", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    await h.commitAs(HR_OFFICER, () =>
      db.query("insert into employee_contracts (employee_id, contract_type, start_date) values ($1, 'permanent', '2020-01-06')", [p.id]),
    );
    const c = await toCleared(p, officer, new Date(Date.now() - 86400000).toISOString().slice(0, 10));

    await expect(h.commitAs(HR_OFFICER, () => db.query("select close_resignation($1)", [c.id]))).rejects.toThrow(/not found/);
    const closed = (await h.commitAs(HEAD_OF_HR, () => db.query<{ status: string }>("select * from close_resignation($1)", [c.id]))).rows[0];
    expect(closed.status).toBe("completed");

    const row = await employeeRow(p.id);
    expect(row.status).toBe("resigned");
    expect(row.exit_date).toBe(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
    expect(row.staff_active).toBe(false);
    const history = await db.query<{ event: string }>("select event from employee_job_history where employee_id = $1 order by recorded_at desc limit 1", [p.id]);
    expect(history.rows[0].event).toBe("resigned");
    const contract = await db.query<{ terminated_on: string | null }>("select terminated_on::text from employee_contracts where employee_id = $1", [p.id]);
    expect(contract.rows[0].terminated_on).not.toBeNull();
  });

  it("schedules a file whose last working day hasn't passed, and the nightly job closes it afterwards", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const c = await toCleared(p, officer, new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
    const scheduled = (await h.commitAs(HEAD_OF_HR, () => db.query<{ status: string }>("select * from close_resignation($1)", [c.id]))).rows[0];
    expect(scheduled.status).toBe("closing_scheduled");
    expect((await employeeRow(p.id)).status).toBe("active");

    // Nobody signed in can run the job.
    await expect(h.commitAs(HEAD_OF_HR, () => db.query("select app.close_due_resignations()"))).rejects.toThrow();

    // Not due yet.
    expect((await db.query<{ n: number }>("select app.close_due_resignations() as n")).rows[0].n).toBe(0);

    // The last working day passes (moved back as the database owner to stand in for time passing).
    await db.exec("select set_config('app.workflow', 'on', false)");
    await db.query("update resignation_cases set last_working_day = current_date - 1 where id = $1", [c.id]);
    await db.exec("select set_config('app.workflow', 'off', false)");

    expect((await db.query<{ n: number }>("select app.close_due_resignations() as n")).rows[0].n).toBe(1);
    expect(await caseStatus("resignation_cases", c.id)).toBe("completed");
    const row = await employeeRow(p.id);
    expect(row.status).toBe("resigned");
    expect(row.staff_active).toBe(false);
  });

  it("closes today's leaver now, or tonight when HR chooses the last working day", async () => {
    const p = await h.employee({ branch: lagos, title: "Account Officer", login: true });
    const today = new Date().toISOString().slice(0, 10);
    const c = await toCleared(p, officer, today);
    const scheduled = (await h.commitAs(HEAD_OF_HR, () => db.query<{ status: string }>("select * from close_resignation($1, true)", [c.id]))).rows[0];
    expect(scheduled.status).toBe("closing_scheduled");
    expect((await db.query<{ n: number }>("select app.close_due_resignations() as n")).rows[0].n).toBe(0);
    // Changing their mind: close it now.
    const closed = (await h.commitAs(HEAD_OF_HR, () => db.query<{ status: string }>("select * from close_resignation($1, false)", [c.id]))).rows[0];
    expect(closed.status).toBe("completed");
    expect((await employeeRow(p.id)).status).toBe("resigned");
  });

  it("isn't handled by HR on their own resignation", async () => {
    const hrPerson = await h.employee({ branch: lagos, title: "HR Officer", department: "hr", login: true, role: "head_of_hr", roleBranch: null });
    const c = await resign(hrPerson);
    await expect(h.commitAs(hrPerson.staffId!, () => db.query("select review_resignation($1, current_date)", [c.id]))).rejects.toThrow(
      /handle your own resignation/,
    );
    await h.commitAs(hrPerson.staffId!, () => db.query("update resignation_cases set status = 'completed' where id = $1", [c.id]));
    expect(await caseStatus("resignation_cases", c.id)).toBe("submitted");
    await expect(db.query("update resignation_cases set status = 'completed' where id = $1", [c.id])).rejects.toThrow(
      /change only through their steps/,
    );
  });
});
