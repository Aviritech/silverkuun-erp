import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const ADMIN = crypto.randomUUID();
const HR_HEAD = crypto.randomUUID();
const PERSON = crypto.randomUUID();
const NO_RECORD = crypto.randomUUID();

const edit = (as: string, id: string, a: { name: string; email: string; dept: string; branch: string | null; title?: string | null; phone?: string | null }) =>
  h.commitAs(as, () =>
    db.query("select update_staff_profile($1, $2, $3, $4, $5, $6, $7)", [id, a.name, a.email, a.dept, a.branch, a.title ?? null, a.phone ?? null]),
  );

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(ADMIN, "system", "system_admin", null);
  await h.addStaff(HR_HEAD, "hr", "head_of_hr", null);
  await h.addStaff(NO_RECORD, "internal_audit", null, null);
  await db.query("insert into auth.users (id, email) values ($1, $2)", [PERSON, `${PERSON}@kuun.test`]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1, 'Ada Obi', $2, 'administration')", [PERSON, `${PERSON}@kuun.test`]);
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'marketer', $2)", [PERSON, lagos]);
  await db.query("select app.create_missing_employee_records()");
});

describe("System Administrator editing a staff profile", () => {
  it("changes name, department, branch, job title and phone on the login and its HR record, with a job-history line", async () => {
    const title = (await db.query<{ id: string }>("select id from job_titles where name = 'Marketing Manager'")).rows[0].id;
    await edit(ADMIN, PERSON, { name: "Ada  Grace Obi-Eze", email: `${PERSON}@kuun.test`, dept: "credit", branch: abuja, title, phone: "08031112222" });

    const staff = (await db.query("select full_name, department_code, home_branch_id from staff where id = $1", [PERSON])).rows[0];
    // The login shows first and last name, as for every HR-linked login.
    expect(staff).toEqual({ full_name: "Ada Obi-Eze", department_code: "credit", home_branch_id: abuja });
    const employee = (
      await db.query("select first_name, middle_name, last_name, department_code, branch_id, job_title_id, phone from employees where staff_id = $1", [PERSON])
    ).rows[0];
    expect(employee).toEqual({ first_name: "Ada", middle_name: "Grace", last_name: "Obi-Eze", department_code: "credit", branch_id: abuja, job_title_id: title, phone: "08031112222" });
    const history = await db.query<{ event: string }>(
      "select event from employee_job_history h join employees e on e.id = h.employee_id where e.staff_id = $1 order by h.recorded_at",
      [PERSON],
    );
    expect(history.rows.map((r) => r.event)).toEqual(["joined", "redeployment"]);
  });

  it("changes the sign-in email only once the login itself has it", async () => {
    const email = "ada.obi@silverkuungroup.com";
    await expect(edit(ADMIN, PERSON, { name: "Ada Obi", email, dept: "credit", branch: abuja })).rejects.toThrow(/sign-in email in the login first/);
    await db.query("update auth.users set email = $2 where id = $1", [PERSON, email]);
    await edit(ADMIN, PERSON, { name: "Ada Obi", email: email.toUpperCase(), dept: "credit", branch: abuja });
    expect((await db.query("select s.email, e.work_email from staff s join employees e on e.staff_id = s.id where s.id = $1", [PERSON])).rows[0]).toEqual({
      email,
      work_email: email,
    });
  });

  it("refuses an email another login uses, a one-word name and a branchless HR record", async () => {
    await expect(edit(ADMIN, PERSON, { name: "Ada Obi", email: `${HR_HEAD}@kuun.test`, dept: "credit", branch: abuja })).rejects.toThrow(/another login/);
    await expect(edit(ADMIN, PERSON, { name: "Ada", email: "ada.obi@silverkuungroup.com", dept: "credit", branch: abuja })).rejects.toThrow(/first and last/);
    await expect(edit(ADMIN, PERSON, { name: "Ada Obi", email: "ada.obi@silverkuungroup.com", dept: "credit", branch: null })).rejects.toThrow(/choose their branch/);
  });

  it("is for the System Administrator only", async () => {
    await expect(edit(HR_HEAD, PERSON, { name: "Ada Obi", email: "ada.obi@silverkuungroup.com", dept: "credit", branch: lagos })).rejects.toThrow(/only the System Administrator/);
    const profile = await h.commitAs(ADMIN, () => db.query<{ job_title: string; phone: string }>("select * from staff_profile($1)", [PERSON]));
    expect(profile.rows[0]).toMatchObject({ job_title: "Marketing Manager", phone: "08031112222" });
  });
});
