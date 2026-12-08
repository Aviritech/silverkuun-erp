import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const HR_HEAD = crypto.randomUUID();
const ABUJA_HR = crypto.randomUUID();
const MARKETER = crypto.randomUUID();
const PERSON = crypto.randomUUID();
const OTHER = crypto.randomUUID();

const change = (as: string, employeeId: string, email: string) =>
  h.commitAs(as, () => db.query("select change_employee_sign_in_email($1, $2)", [employeeId, email]));

async function addLogin(id: string, name: string, branch: string) {
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@gmail.com`]);
  await db.query("insert into staff (id, full_name, email, department_code, home_branch_id) values ($1, $2, $3, 'administration', $4)", [
    id,
    name,
    `${id}@gmail.com`,
    branch,
  ]);
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'marketer', $2)", [id, branch]);
}

const recordOf = async (id: string) => (await db.query<{ id: string }>("select id from employees where staff_id = $1", [id])).rows[0].id;

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(HR_HEAD, "hr", "head_of_hr", null);
  await h.addStaff(ABUJA_HR, "hr", "hr_officer", abuja);
  await h.addStaff(MARKETER, "administration", "marketer", lagos);
  await addLogin(PERSON, "Ada Obi", lagos);
  await addLogin(OTHER, "Uche Eze", lagos);
  await db.query("select app.create_missing_employee_records()");
});

describe("HR changing a person's sign-in email from their HR record", () => {
  it("changes the login and the HR work email together", async () => {
    await change(HR_HEAD, await recordOf(PERSON), "  Ada.Obi@SilverkuunGroup.com ");
    expect((await db.query("select s.email, e.work_email from staff s join employees e on e.staff_id = s.id where s.id = $1", [PERSON])).rows[0]).toEqual({
      email: "ada.obi@silverkuungroup.com",
      work_email: "ada.obi@silverkuungroup.com",
    });
  });

  it("refuses an email another login or record already uses", async () => {
    const record = await recordOf(PERSON);
    await expect(change(HR_HEAD, record, `${OTHER}@gmail.com`)).rejects.toThrow(/another login/);
    await db.query("insert into auth.users (id, email) values ($1, 'taken@silverkuungroup.com')", [crypto.randomUUID()]);
    await expect(change(HR_HEAD, record, "taken@silverkuungroup.com")).rejects.toThrow(/another login/);
    await expect(change(HR_HEAD, record, "not-an-email")).rejects.toThrow(/valid email/);
  });

  it("is only for HR who manage the person's branch", async () => {
    const record = await recordOf(PERSON);
    await expect(change(MARKETER, record, "ada@silverkuunloans.com")).rejects.toThrow(/not found/);
    await expect(change(ABUJA_HR, record, "ada@silverkuunloans.com")).rejects.toThrow(/not found/);
  });

  it("still blocks changing the email with a plain update", async () => {
    const record = await recordOf(PERSON);
    await expect(
      h.commitAs(HR_HEAD, () => db.query("update employees set work_email = 'x@silverkuungroup.com' where id = $1", [record])),
    ).rejects.toThrow(/signs in with their work email/);
  });
});
