import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;

const PAYROLL_OFFICER = crypto.randomUUID();
const HEAD_OF_HR = crypto.randomUUID();

type Person = { id: string; staffId: string | null };
let bands: Person; // PAYE from the bands
let byHand: Person; // usual monthly PAYE typed in
let thisMonth: Person; // usual amount, overridden on the run
let runId: string;

const n = (v: unknown) => Number(v);

async function salary(employeeId: string) {
  const res = await h.commitAs(PAYROLL_OFFICER, () =>
    db.query<{ id: string }>(
      `insert into employee_salaries (employee_id, effective_from, basic, housing, transport, medical, utility, other_allowance, reason)
       values ($1, '2026-01-01', 144000, 108000, 72000, 0, 36000, 0, 'Appointment') returning id`,
      [employeeId],
    ),
  );
  await h.commitAs(HEAD_OF_HR, () => db.query("select decide_salary($1, true)", [res.rows[0].id]));
}

async function line(employeeId: string) {
  return (await db.query<Record<string, string | number>>("select * from payroll_lines where run_id = $1 and employee_id = $2", [runId, employeeId]))
    .rows[0];
}

async function recalculate() {
  await h.commitAs(PAYROLL_OFFICER, () => db.query("select recalculate_payroll_run($1)", [runId]));
}

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos } = await twoBranches(db));
  await h.addStaff(PAYROLL_OFFICER, "hr", "payroll_officer", null);
  await h.addStaff(HEAD_OF_HR, "hr", "head_of_hr", null);
  bands = await h.employee({ branch: lagos, title: "Accountant", hired: "2024-01-08" });
  byHand = await h.employee({ branch: lagos, title: "Accountant", hired: "2024-01-08" });
  thisMonth = await h.employee({ branch: lagos, title: "Accountant", hired: "2024-01-08" });
  for (const p of [bands, byHand, thisMonth]) await salary(p.id);
  await db.query("update employees set monthly_paye = 12500 where id = any($1)", [[byHand.id, thisMonth.id]]);
  await h.commitAs(PAYROLL_OFFICER, () =>
    db.query(
      `insert into employee_deductions (employee_id, kind, description, monthly_amount, start_month)
       values ($1, 'hmo', 'Staff HMO', 4000, '2026-01-01')`,
      [byHand.id],
    ),
  );
  runId = (await h.commitAs(PAYROLL_OFFICER, () => db.query<{ id: string }>("select id from create_payroll_run('2026-03-01')"))).rows[0].id;
});

describe("PAYE entered by hand", () => {
  it("works PAYE out from the bands when none is entered", async () => {
    const l = await line(bands.id);
    expect(l.paye_basis).toBe("bands");
    expect(n(l.paye)).toBeGreaterThan(0);
    expect(n(l.paye)).not.toBe(12500);
  });

  it("uses the employee's usual monthly PAYE when HR has entered one", async () => {
    const l = await line(byHand.id);
    expect(l.paye_basis).toBe("by_hand");
    expect(n(l.paye)).toBe(12500);
    expect(n(l.net)).toBe(n(l.gross) - n(l.pension_employee) - n(l.nhf) - 12500 - n(l.deductions));
  });

  it("lets one month's PAYE be changed on the run, including to zero, without counting it as pay", async () => {
    await h.commitAs(PAYROLL_OFFICER, () =>
      db.query(
        "insert into payroll_adjustments (run_id, employee_id, kind, description, amount, taxable) values ($1, $2, 'paye', 'March PAYE', 0, true)",
        [runId, thisMonth.id],
      ),
    );
    await recalculate();
    const l = await line(thisMonth.id);
    expect(l.paye_basis).toBe("this_month");
    expect(n(l.paye)).toBe(0);
    expect(n(l.gross)).toBe(360000);
    const adj = await db.query<{ taxable: boolean }>("select taxable from payroll_adjustments where run_id = $1 and kind = 'paye'", [runId]);
    expect(adj.rows[0].taxable).toBe(false);
  });

  it("takes only one PAYE figure per person per month", async () => {
    await expect(
      h.commitAs(PAYROLL_OFFICER, () =>
        db.query("insert into payroll_adjustments (run_id, employee_id, kind, description, amount) values ($1, $2, 'paye', 'Again', 100)", [
          runId,
          thisMonth.id,
        ]),
      ),
    ).rejects.toThrow(/payroll_adjustments_one_paye_idx|duplicate/);
  });

  it("still refuses zero for other adjustments", async () => {
    await expect(
      h.commitAs(PAYROLL_OFFICER, () =>
        db.query("insert into payroll_adjustments (run_id, employee_id, kind, description, amount) values ($1, $2, 'bonus', 'Nothing', 0)", [
          runId,
          bands.id,
        ]),
      ),
    ).rejects.toThrow(/payroll_adjustments_amount_check/);
  });

  it("refuses a negative monthly PAYE", async () => {
    await expect(db.query("update employees set monthly_paye = -1 where id = $1", [bands.id])).rejects.toThrow(/employees_monthly_paye_check/);
  });
});

describe("HMO deduction", () => {
  it("comes off net pay every month as a recurring deduction", async () => {
    const l = await line(byHand.id);
    expect(n(l.deductions)).toBe(4000);
    const d = await db.query<{ kind: string; amount: string }>(
      "select kind, amount from payroll_line_deductions where line_id = $1",
      [l.id],
    );
    expect(d.rows).toEqual([{ kind: "hmo", amount: "4000.00" }]);
  });
});
