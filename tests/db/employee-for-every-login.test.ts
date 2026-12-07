import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

const MIGRATION = "20261207000001";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;
let abujaRegion: string;

const BRANCH_MANAGER = crypto.randomUUID(); // made before the migration, branch role, no home branch
const HEAD_OF_HR = crypto.randomUUID(); // made before the migration, organisation-wide
const REGIONAL = crypto.randomUUID(); // made before the migration, region role
const NEWCOMER = crypto.randomUUID(); // made after the migration by the System Administrator
const WAITING = crypto.randomUUID(); // HR already entered them and will link the login
const SWITCHED_OFF = crypto.randomUUID();

type EmployeeRow = {
  first_name: string;
  middle_name: string | null;
  last_name: string;
  branch_id: string;
  department_code: string;
  status: string;
  title: string;
  phone: string | null;
};

async function recordOf(staffId: string): Promise<EmployeeRow | undefined> {
  const { rows } = await db.query<EmployeeRow>(
    `select e.first_name, e.middle_name, e.last_name, e.branch_id, e.department_code, e.status, e.phone, t.name as title
     from employees e join job_titles t on t.id = e.job_title_id where e.staff_id = $1`,
    [staffId],
  );
  return rows[0];
}

async function login(id: string, name: string, department: string) {
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@kuun.test`]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1, $2, $3, $4)", [id, name, `${id}@kuun.test`, department]);
}

beforeAll(async () => {
  db = await createTestDatabase({ before: MIGRATION });
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  abujaRegion = (await db.query<{ region_id: string }>("select region_id from branches where id = $1", [abuja])).rows[0].region_id;

  await login(BRANCH_MANAGER, "Ngozi Ada Eze", "branch_operations");
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'marketer', $2)", [BRANCH_MANAGER, abuja]);
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'branch_manager', $2)", [BRANCH_MANAGER, abuja]);
  await login(HEAD_OF_HR, "Adawiya Yahaya", "hr");
  await db.query("insert into staff_roles (staff_id, role_code) values ($1, 'head_of_hr')", [HEAD_OF_HR]);
  await login(REGIONAL, "Tunde Bello", "branch_operations");
  await db.query("insert into staff_roles (staff_id, role_code, region_id) values ($1, 'internal_auditor', $2)", [REGIONAL, abujaRegion]);

  await applyMigrations(db, { from: MIGRATION });
});

describe("an employee record for every login", () => {
  it("gives every existing login a record, so they get the full My HR menu", async () => {
    const manager = await recordOf(BRANCH_MANAGER);
    expect(manager).toMatchObject({
      first_name: "Ngozi",
      middle_name: "Ada",
      last_name: "Eze",
      branch_id: abuja, // from their branch role
      department_code: "branch_operations",
      status: "active",
      title: "Branch Manager", // the title the leave approval chain knows wins over "Marketer"
      phone: null,
    });

    const head = await recordOf(HEAD_OF_HR);
    expect(head).toMatchObject({ first_name: "Adawiya", middle_name: null, last_name: "Yahaya", title: "Head of HR" });
    expect([lagos, abuja]).toContain(head!.branch_id); // no branch: falls back to the first branch

    expect((await recordOf(REGIONAL))!.branch_id).toBe(abuja); // a branch in their role's region
  });

  it("makes a newer login's record the first time they open the ERP", async () => {
    await login(NEWCOMER, "Chinaza Duru", "administration");
    await db.query("update staff set home_branch_id = $2 where id = $1", [NEWCOMER, lagos]);
    expect(await recordOf(NEWCOMER)).toBeUndefined();

    const id = await h.commitAs(NEWCOMER, async () => (await db.query<{ id: string }>("select ensure_my_employee_record() as id")).rows[0].id);
    expect(id).toBeTruthy();
    expect(await recordOf(NEWCOMER)).toMatchObject({ first_name: "Chinaza", last_name: "Duru", branch_id: lagos, title: "Staff" });

    // A second call returns the same record.
    const again = await h.commitAs(NEWCOMER, async () => (await db.query<{ id: string }>("select ensure_my_employee_record() as id")).rows[0].id);
    expect(again).toBe(id);
  });

  it("leaves alone a login HR is about to link to the record they entered", async () => {
    const entered = await h.employee({ branch: lagos, title: "HR Officer" });
    await db.query("insert into auth.users (id, email) values ($1, $2)", [WAITING, `${WAITING}@kuun.test`]);
    await db.query("insert into staff (id, full_name, email, department_code) values ($1, 'Waiting Person', $2, 'administration')", [WAITING, `${WAITING}@kuun.test`]);
    await db.exec("select set_config('app.workflow', 'on', false)");
    await db.query("update employees set work_email = $2 where id = $1", [entered.id, `${WAITING}@kuun.test`]);
    await db.exec("select set_config('app.workflow', 'off', false)");

    const id = await h.commitAs(WAITING, async () => (await db.query<{ id: string | null }>("select ensure_my_employee_record() as id")).rows[0].id);
    expect(id).toBeNull();
    expect(await recordOf(WAITING)).toBeUndefined();
  });

  it("makes nothing for a switched-off login", async () => {
    await login(SWITCHED_OFF, "Gone Person", "administration");
    await db.query("update staff set is_active = false where id = $1", [SWITCHED_OFF]);
    const id = await h.commitAs(SWITCHED_OFF, async () => (await db.query<{ id: string | null }>("select ensure_my_employee_record() as id")).rows[0].id);
    expect(id).toBeNull();
  });

  it("stops HR entering the same person twice", async () => {
    const duplicate = await h.employee({ branch: abuja, title: "Branch Manager" });
    await expect(
      db.query("update employees set work_email = $2 where id = $1", [duplicate.id, `${BRANCH_MANAGER}@kuun.test`]),
    ).rejects.toThrow(/employees_work_email_idx/);
  });

  it("tells HR which record already holds a login they try to link", async () => {
    // A record made from a login whose email couldn't be its work email.
    const duplicate = await h.employee({ branch: abuja, title: "Branch Manager" });
    await db.exec("select set_config('app.workflow', 'on', false)");
    await db.query("update employees set work_email = null where staff_id = $1", [BRANCH_MANAGER]);
    await db.query("update employees set work_email = $2 where id = $1", [duplicate.id, `${BRANCH_MANAGER}@kuun.test`]);
    await db.exec("select set_config('app.workflow', 'off', false)");
    await expect(h.commitAs(HEAD_OF_HR, () => db.query("select link_employee_login($1)", [duplicate.id]))).rejects.toThrow(
      /already has employee record SK-\d+/,
    );
  });

  it("can't be used to make someone else's record", async () => {
    await expect(h.commitAs(NEWCOMER, () => db.query("select app.create_employee_record_for($1)", [SWITCHED_OFF]))).rejects.toThrow(
      /permission denied/,
    );
  });
});
