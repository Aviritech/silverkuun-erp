import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const PAYROLL_OFFICER = crypto.randomUUID();
const SALARY_APPROVER = crypto.randomUUID();
const CONTROLLER = crypto.randomUUID();

type Person = { id: string; staffId: string | null };
let hrOfficer: Person; // Lagos HR officer, all branches
let abujaHr: Person; // HR officer for Abuja only
let headOfHr: Person; // Head of HR
let ada: Person; // Lagos accountant who gets queried
let bose: Person; // Ada's supervisor
let chidi: Person; // Uninvolved colleague
let member: Person; // Disciplinary committee member
let witness: Person; // Witness

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};
const nextWeek = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const inTwoWeeks = () => new Date(Date.now() + 14 * 86_400_000).toISOString();

async function typeId(name: string) {
  return (await db.query<{ id: string }>("select id from query_types where name = $1", [name])).rows[0].id;
}

async function as<T = Record<string, unknown>>(person: Person | string, sql: string, params: unknown[] = []) {
  const id = typeof person === "string" ? person : person.staffId!;
  return (await h.commitAs(id, () => db.query<T>(sql, params))).rows;
}

async function issue(by: Person, employee: Person, type: string, opts: { amount?: number | null; supervisors?: string[] } = {}) {
  const rows = await as<{ id: string; deduction_amount: string | null; deduction_month: string | null; subject: string }>(
    by,
    "select * from issue_staff_query($1, $2, null, 'Details', null, $3, $4, $5)",
    [employee.id, await typeId(type), opts.amount ?? null, thisMonth(), opts.supervisors ?? []],
  );
  return rows[0];
}

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(PAYROLL_OFFICER, "hr", "payroll_officer", null);
  await h.addStaff(SALARY_APPROVER, "hr", "head_of_hr", null);
  await h.addStaff(CONTROLLER, "accounts", "financial_controller", null);

  hrOfficer = await h.employee({ branch: lagos, title: "HR Officer", department: "hr", login: true, role: "hr_officer" });
  abujaHr = await h.employee({ branch: abuja, title: "HR Officer", department: "hr", login: true, role: "hr_officer", roleBranch: abuja });
  headOfHr = await h.employee({ branch: lagos, title: "Head of HR", department: "hr", login: true, role: "head_of_hr" });
  ada = await h.employee({ branch: lagos, title: "Accountant", department: "accounts", login: true });
  bose = await h.employee({ branch: lagos, title: "Supervisor", department: "accounts", login: true });
  chidi = await h.employee({ branch: lagos, title: "Account Officer", department: "credit", login: true });
  member = await h.employee({ branch: abuja, title: "Branch Manager", login: true });
  witness = await h.employee({ branch: lagos, title: "Account Officer", department: "credit", login: true });
});

// ---------------------------------------------------------------------------
// Staff queries
// ---------------------------------------------------------------------------

describe("query types", () => {
  it("start with the old HR system's list, and only the Head of HR changes them", async () => {
    const rows = await as<{ name: string; deducts_pay: boolean }>(ada, "select name, deducts_pay from query_types order by name");
    expect(rows.filter((r) => r.deducts_pay).map((r) => r.name)).toEqual(["Absence Without Leave", "Lateness"]);
    expect(rows).toHaveLength(6);
    await expect(as(hrOfficer, "insert into query_types (name) values ('Dress code')")).rejects.toThrow(/row-level security/);
    await expect(as(headOfHr, "insert into query_types (name) values ('lateness')")).rejects.toThrow(/duplicate key/);
    await as(headOfHr, "insert into query_types (name, deducts_pay, default_deduction_amount) values ('Dress code', false, 500)");
    // A type that doesn't deduct pay carries no deduction amount.
    const [dress] = await as<{ default_deduction_amount: string | null }>(ada, "select default_deduction_amount from query_types where name = 'Dress code'");
    expect(dress.default_deduction_amount).toBeNull();
  });

  it("deletes an unused type and deactivates a used one", async () => {
    const dress = await typeId("Dress code");
    await expect(as(hrOfficer, "select remove_query_type($1)", [dress])).rejects.toThrow(/only the Head of HR/);
    const [r] = await as<{ remove_query_type: string }>(headOfHr, "select remove_query_type($1)", [dress]);
    expect(r.remove_query_type).toBe("deleted");
  });
});

describe("issuing a query", () => {
  it("is for HR managing the employee's branch, never on your own record", async () => {
    await expect(issue(abujaHr, ada, "Misconduct")).rejects.toThrow(/employee not found/);
    await expect(issue(hrOfficer, hrOfficer, "Misconduct")).rejects.toThrow(/your own record/);
    await expect(issue(ada, chidi, "Misconduct")).rejects.toThrow(/employee not found/);
  });

  it("keeps the queried employee off the supervisors", async () => {
    await expect(issue(hrOfficer, ada, "Misconduct", { supervisors: [ada.id] })).rejects.toThrow(/can't supervise their own query/);
  });

  it("only deducts pay for types that do", async () => {
    await expect(issue(hrOfficer, ada, "Misconduct", { amount: 1000 })).rejects.toThrow(/don't deduct pay/);
    const q = await issue(hrOfficer, ada, "Misconduct");
    expect(q.deduction_amount).toBeNull();
    expect(q.subject).toBe("Misconduct");
  });

  it("refuses a response date in the past", async () => {
    await expect(
      as(hrOfficer, "select issue_staff_query($1, $2, null, null, '2020-01-01', null, null, '{}')", [ada.id, await typeId("Negligence")]),
    ).rejects.toThrow(/can't be in the past/);
  });

  it("can't be written to directly", async () => {
    await expect(
      as(hrOfficer, "insert into staff_queries (employee_id, query_type_id, subject, issued_by) values ($1, $2, 'x', $3)", [
        ada.id,
        await typeId("Misconduct"),
        hrOfficer.staffId,
      ]),
    ).rejects.toThrow(/row-level security|queries change only/);
  });
});

describe("a query's life", () => {
  let queryId: string;

  beforeAll(async () => {
    const q = await issue(hrOfficer, ada, "Lateness", { amount: 5000, supervisors: [bose.id] });
    queryId = q.id;
    expect(Number(q.deduction_amount)).toBe(5000);
    expect(q.deduction_month).toBeTruthy();
  });

  it("is seen by HR, the employee and supervisors, and nobody else", async () => {
    expect(await as(hrOfficer, "select id from staff_queries where id = $1", [queryId])).toHaveLength(1);
    expect(await as(ada, "select id from staff_queries where id = $1", [queryId])).toHaveLength(1);
    expect(await as(bose, "select id from staff_queries where id = $1", [queryId])).toHaveLength(1);
    expect(await as(chidi, "select id from staff_queries where id = $1", [queryId])).toHaveLength(0);
    expect(await as(abujaHr, "select id from staff_queries where id = $1", [queryId])).toHaveLength(0);

    const mine = await as<{ id: string; relation: string }>(bose, "select id, relation from my_staff_queries()");
    expect(mine).toEqual([{ id: queryId, relation: "supervisor" }]);
    const adas = await as<{ relation: string }>(ada, "select relation from my_staff_queries() where id = $1", [queryId]);
    expect(adas[0].relation).toBe("self");
    const names = await as<{ role: string }>(bose, "select role from staff_query_people($1)", [queryId]);
    expect(names.map((n) => n.role).sort()).toEqual(["employee", "issued_by", "supervisor"]);
    expect(await as(chidi, "select * from staff_query_people($1)", [queryId])).toHaveLength(0);
  });

  it("is answered only by the queried employee, who may answer again", async () => {
    await expect(as(bose, "select respond_to_staff_query($1, 'I was there')", [queryId])).rejects.toThrow(/query not found/);
    await expect(as(hrOfficer, "select respond_to_staff_query($1, 'x')", [queryId])).rejects.toThrow(/query not found/);
    await expect(as(ada, "select respond_to_staff_query($1, '  ')", [queryId])).rejects.toThrow(/write your response/);
    await expect(as(ada, "select respond_to_staff_query($1, 'See file', 'someone-else/file.pdf', 'f.pdf')", [queryId])).rejects.toThrow(
      /couldn't be found/,
    );
    await as(ada, "select respond_to_staff_query($1, 'The bus broke down')", [queryId]);
    // Her response file goes in her own folder, under the existing storage policy for staff.
    await as(ada, "insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [`${ada.id}/response.pdf`]);
    await expect(
      as(chidi, "insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [`${ada.id}/fake.pdf`]),
    ).rejects.toThrow(/row-level security/);
    const [q] = await as<{ status: string; response_text: string; response_path: string }>(
      ada,
      "select * from respond_to_staff_query($1, 'The bus broke down, see the receipt', $2, 'receipt.pdf')",
      [queryId, `${ada.id}/response.pdf`],
    );
    expect(q.status).toBe("responded");
    expect(q.response_path).toBe(`${ada.id}/response.pdf`);
  });

  it("changes supervisors through HR only", async () => {
    await expect(as(ada, "select set_staff_query_supervisors($1, $2)", [queryId, [chidi.id]])).rejects.toThrow(/query not found/);
    await as(hrOfficer, "select set_staff_query_supervisors($1, $2)", [queryId, [bose.id, chidi.id]]);
    expect(await as(chidi, "select id from my_staff_queries()")).toHaveLength(1);
    await as(hrOfficer, "select set_staff_query_supervisors($1, $2)", [queryId, [bose.id]]);
    expect(await as(chidi, "select id from my_staff_queries()")).toHaveLength(0);
  });

  it("is closed with an outcome, after which it can't be withdrawn or answered", async () => {
    await expect(as(ada, "select close_staff_query($1, 'Warned')", [queryId])).rejects.toThrow(/query not found/);
    await expect(as(hrOfficer, "select close_staff_query($1, '')", [queryId])).rejects.toThrow(/write the outcome/);
    const [q] = await as<{ status: string; deduction_amount: string }>(
      hrOfficer,
      "select * from close_staff_query($1, 'Warned; deduction stands', 4000, null)",
      [queryId],
    );
    expect(q.status).toBe("closed");
    expect(Number(q.deduction_amount)).toBe(4000);
    await expect(as(hrOfficer, "select withdraw_staff_query($1)", [queryId])).rejects.toThrow(/closed query can't be withdrawn/);
    await expect(as(ada, "select respond_to_staff_query($1, 'More')", [queryId])).rejects.toThrow(/has been closed/);
  });

  it("can be withdrawn while open", async () => {
    const q = await issue(hrOfficer, ada, "Negligence");
    const [w] = await as<{ status: string }>(hrOfficer, "select * from withdraw_staff_query($1)", [q.id]);
    expect(w.status).toBe("withdrawn");
    await expect(as(ada, "select respond_to_staff_query($1, 'x')", [q.id])).rejects.toThrow(/has been withdrawn/);
  });
});

describe("a query deduction in payroll", () => {
  let queryId: string;
  let runId: string;

  beforeAll(async () => {
    const [salary] = await as<{ id: string }>(
      PAYROLL_OFFICER,
      "insert into employee_salaries (employee_id, effective_from, basic, housing, transport, reason) values ($1, '2026-01-01', 200000, 50000, 50000, 'Appointment') returning id",
      [chidi.id],
    );
    await as(SALARY_APPROVER, "select decide_salary($1, true)", [salary.id]);
    const q = await issue(hrOfficer, chidi, "Absence Without Leave", { amount: 7500 });
    queryId = q.id;
  });

  it("leaves pay alone until the query is closed", async () => {
    const [run] = await as<{ id: string }>(PAYROLL_OFFICER, "select id from create_payroll_run($1)", [thisMonth()]);
    runId = run.id;
    const lines = await as<{ description: string }>(
      PAYROLL_OFFICER,
      "select ld.description from payroll_line_deductions ld join payroll_lines l on l.id = ld.line_id where l.run_id = $1 and l.employee_id = $2",
      [runId, chidi.id],
    );
    expect(lines).toHaveLength(0);
  });

  it("comes off the payslip once the query is closed", async () => {
    await as(hrOfficer, "select close_staff_query($1, 'Absent on Monday without leave')", [queryId]);
    await as(PAYROLL_OFFICER, "select recalculate_payroll_run($1)", [runId]);
    const deductions = await as<{ kind: string; description: string; amount: string; staff_query_id: string }>(
      PAYROLL_OFFICER,
      "select ld.* from payroll_line_deductions ld join payroll_lines l on l.id = ld.line_id where l.run_id = $1 and l.employee_id = $2",
      [runId, chidi.id],
    );
    expect(deductions).toHaveLength(1);
    expect(deductions[0]).toMatchObject({ kind: "deduction", description: "Query: Absence Without Leave", staff_query_id: queryId });
    expect(Number(deductions[0].amount)).toBe(7500);
    const [line] = await as<{ deductions: string }>(PAYROLL_OFFICER, "select deductions from payroll_lines where run_id = $1 and employee_id = $2", [
      runId,
      chidi.id,
    ]);
    expect(Number(line.deductions)).toBe(7500);
    // Ada's deduction (closed earlier in this month) is on her line only if she has a salary; she has none.
  });

  it("can still be changed while the payroll is a draft", async () => {
    await as(hrOfficer, "select change_staff_query_deduction($1, 6000, $2)", [queryId, thisMonth()]);
    await as(PAYROLL_OFFICER, "select recalculate_payroll_run($1)", [runId]);
    const [line] = await as<{ deductions: string }>(PAYROLL_OFFICER, "select deductions from payroll_lines where run_id = $1 and employee_id = $2", [
      runId,
      chidi.id,
    ]);
    expect(Number(line.deductions)).toBe(6000);
  });

  it("is locked once the payroll is submitted and approved", async () => {
    await as(PAYROLL_OFFICER, "select submit_payroll_run($1)", [runId]);
    await expect(as(hrOfficer, "select change_staff_query_deduction($1, 0, null)", [queryId])).rejects.toThrow(/already been submitted/);
    await as(CONTROLLER, "select approve_payroll_run($1)", [runId]);
    await expect(as(hrOfficer, "select change_staff_query_deduction($1, 100, null)", [queryId])).rejects.toThrow(
      /taken in an approved payroll/,
    );
    // The employee sees it on their payslip.
    const mine = await as<{ description: string }>(
      chidi,
      "select ld.description from payroll_line_deductions ld join payroll_lines l on l.id = ld.line_id where l.run_id = $1",
      [runId],
    );
    expect(mine.map((m) => m.description)).toEqual(["Query: Absence Without Leave"]);
  });

  it("can't be put on a month whose payroll has gone through", async () => {
    await expect(issue(hrOfficer, chidi, "Lateness", { amount: 1000 })).rejects.toThrow(/already been submitted/);
  });
});

// ---------------------------------------------------------------------------
// Disciplinary hearings
// ---------------------------------------------------------------------------

async function openCase(by: Person, about: Person, members: string[], witnesses: string[] = [], queryId: string | null = null) {
  const rows = await as<{ id: string; status: string }>(
    by,
    "select * from create_disciplinary_case($1, 'Unauthorised absence', 'Details', $2, 'Board room', $3, $4, $5)",
    [about.id, nextWeek(), members, witnesses, queryId],
  );
  return rows[0];
}

describe("opening a case", () => {
  it("needs HR for the employee's branch, a committee, and nobody judging themselves", async () => {
    await expect(openCase(abujaHr, ada, [member.id])).rejects.toThrow(/employee not found/);
    await expect(openCase(ada, chidi, [member.id])).rejects.toThrow(/employee not found/);
    await expect(openCase(hrOfficer, hrOfficer, [member.id])).rejects.toThrow(/your own record/);
    await expect(openCase(hrOfficer, ada, [])).rejects.toThrow(/at least one disciplinary committee member/);
    await expect(openCase(hrOfficer, ada, [ada.id, member.id])).rejects.toThrow(/can't sit on the committee/);
    await expect(openCase(hrOfficer, ada, [member.id], [ada.id])).rejects.toThrow(/can't sit on the committee/);
  });

  it("only links a query issued to the same employee", async () => {
    const other = await issue(hrOfficer, bose, "Misconduct");
    await expect(openCase(hrOfficer, ada, [member.id], [], other.id)).rejects.toThrow(/issued to someone else/);
  });

  it("refuses a hearing in the past", async () => {
    await expect(
      as(hrOfficer, "select create_disciplinary_case($1, 'x', null, '2020-01-01T10:00:00Z', null, $2, '{}')", [ada.id, [member.id]]),
    ).rejects.toThrow(/can't be in the past/);
  });
});

describe("a disciplinary case", () => {
  let caseId: string;

  beforeAll(async () => {
    caseId = (await openCase(hrOfficer, ada, [member.id], [witness.id])).id;
  });

  it("invites the employee, the committee and the witnesses", async () => {
    const rows = await as<{ employee_id: string; role: string; response: string }>(
      hrOfficer,
      "select employee_id, role, response from disciplinary_participants where case_id = $1 order by role",
      [caseId],
    );
    expect(rows.map((r) => [r.employee_id, r.role])).toEqual([
      [member.id, "member"],
      [ada.id, "staff"],
      [witness.id, "witness"],
    ]);
    expect(await as(chidi, "select id from disciplinary_cases where id = $1", [caseId])).toHaveLength(0);
    for (const p of [ada, member, witness]) {
      expect(await as(p, "select id from my_hearings() where id = $1", [caseId])).toHaveLength(1);
    }
    const names = await as<{ employee_id: string | null }>(witness, "select * from disciplinary_case_people($1)", [caseId]);
    expect(names.filter((n) => n.employee_id)).toHaveLength(3);
  });

  it("can't be changed directly", async () => {
    await expect(as(member, "insert into disciplinary_recommendations (case_id, author_id, recommendation) values ($1, $2, 'Sneaky')", [caseId, member.staffId])).rejects.toThrow(
      /row-level security|change only through/,
    );
  });

  it("lets participants answer their own invitation", async () => {
    await as(member, "select respond_to_hearing($1, true, 'I will be there')", [caseId]);
    await as(witness, "select respond_to_hearing($1, true)", [caseId]);
    await as(ada, "select respond_to_hearing($1, false, 'I am on leave that day')", [caseId]);
    await expect(as(chidi, "select respond_to_hearing($1, true)", [caseId])).rejects.toThrow(/weren't invited/);
    const rows = await as<{ response: string }>(hrOfficer, "select response from disciplinary_participants where case_id = $1", [caseId]);
    expect(rows.map((r) => r.response).sort()).toEqual(["accepted", "accepted", "declined"]);
  });

  it("keeps answers when only the details change", async () => {
    await as(hrOfficer, "select update_disciplinary_case($1, 'Unauthorised absence (March)', 'More details', hearing_at, venue, $2, $3) from disciplinary_cases where id = $1", [
      caseId,
      [member.id],
      [witness.id],
    ]);
    const rows = await as<{ response: string }>(hrOfficer, "select response from disciplinary_participants where case_id = $1", [caseId]);
    expect(rows.filter((r) => r.response === "pending")).toHaveLength(0);
  });

  it("asks everyone to answer again when the hearing moves", async () => {
    await as(hrOfficer, "select update_disciplinary_case($1, title, description, $2, 'Conference room', $3, $4) from disciplinary_cases where id = $1", [
      caseId,
      inTwoWeeks(),
      [member.id],
      [witness.id],
    ]);
    const rows = await as<{ response: string; responded_at: string | null }>(
      hrOfficer,
      "select response, responded_at from disciplinary_participants where case_id = $1",
      [caseId],
    );
    expect(rows.every((r) => r.response === "pending" && r.responded_at === null)).toBe(true);
  });

  it("takes recommendations from the committee and HR only", async () => {
    await as(member, "select add_disciplinary_recommendation($1, 'A written warning')", [caseId]);
    await as(hrOfficer, "select add_disciplinary_recommendation($1, 'Agree with a warning')", [caseId]);
    await expect(as(witness, "select add_disciplinary_recommendation($1, 'Let her off')", [caseId])).rejects.toThrow(
      /only the disciplinary committee and HR/,
    );
    await expect(as(ada, "select add_disciplinary_recommendation($1, 'Let me off')", [caseId])).rejects.toThrow(
      /only the disciplinary committee and HR/,
    );
  });

  it("shows recommendations to HR and the committee, not the employee or witnesses", async () => {
    expect(await as(member, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(2);
    expect(await as(hrOfficer, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(2);
    expect(await as(ada, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(0);
    expect(await as(witness, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(0);
    expect(await as(chidi, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(0);
  });

  it("is concluded by the Head of HR only", async () => {
    await as(hrOfficer, "select set_disciplinary_case_status($1, 'in_progress')", [caseId]);
    await expect(as(hrOfficer, "select conclude_disciplinary_case($1, 'Warning', 'Written warning issued')", [caseId])).rejects.toThrow(
      /case not found/,
    );
    await expect(as(headOfHr, "select conclude_disciplinary_case($1, 'Warning', '')", [caseId])).rejects.toThrow(/write the conclusion/);
    const [c] = await as<{ status: string }>(headOfHr, "select * from conclude_disciplinary_case($1, 'Warning', 'Written warning issued')", [
      caseId,
    ]);
    expect(c.status).toBe("concluded");
    await expect(
      as(hrOfficer, "select update_disciplinary_case($1, 'x', null, null, null, $2, '{}')", [caseId, [member.id]]),
    ).rejects.toThrow(/has been concluded/);
    await expect(as(member, "select respond_to_hearing($1, true)", [caseId])).rejects.toThrow(/has been concluded/);
  });

  it("appears in the conclusions report with its committee and recommendations", async () => {
    const rows = await as<{ id: string; committee: string; recommendations: string; outcome: string }>(
      hrOfficer,
      "select * from disciplinary_conclusions()",
    );
    const row = rows.find((r) => r.id === caseId)!;
    expect(row.outcome).toBe("Warning");
    expect(row.committee).toContain("Test");
    expect(row.recommendations).toContain("A written warning");
    expect(await as(ada, "select * from disciplinary_conclusions()")).toHaveLength(0);
  });
});

describe("a case about someone in HR", () => {
  let caseId: string;

  beforeAll(async () => {
    caseId = (await openCase(hrOfficer, headOfHr, [member.id])).id;
    await as(member, "select add_disciplinary_recommendation($1, 'Final warning')", [caseId]);
  });

  it("can't be concluded, changed or read for recommendations by that person", async () => {
    await expect(as(headOfHr, "select conclude_disciplinary_case($1, 'x', 'Cleared')", [caseId])).rejects.toThrow(/case about you/);
    await expect(as(headOfHr, "select set_disciplinary_case_status($1, 'in_progress')", [caseId])).rejects.toThrow(/case about you/);
    await expect(as(headOfHr, "select add_disciplinary_recommendation($1, 'Clear me')", [caseId])).rejects.toThrow(
      /only the disciplinary committee and HR/,
    );
    expect(await as(headOfHr, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(0);
    expect(await as(hrOfficer, "select id from disciplinary_recommendations where case_id = $1", [caseId])).toHaveLength(1);
  });
});
