import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const HR_OFFICER = crypto.randomUUID(); // Lagos only
const HEAD_OF_HR = crypto.randomUUID(); // organisation-wide
const ADMIN = crypto.randomUUID();
const OUTSIDER = crypto.randomUUID(); // a login with no employee record, such as an external auditor

type Person = { id: string; staffId: string | null };
let ada: Person; // Lagos, with a login
let bola: Person; // Abuja, with a login

async function grant(as: string, staffId: string, role: string, branchId: string | null, regionId: string | null = null) {
  return h.commitAs(as, () =>
    db.query<{ id: string }>(
      "insert into staff_roles (staff_id, role_code, branch_id, region_id, granted_by) values ($1, $2, $3, $4, $5) returning id",
      [staffId, role, branchId, regionId, as],
    ),
  );
}

async function revoke(as: string, grantId: string) {
  return h.commitAs(as, () => db.query("delete from staff_roles where id = $1 returning id", [grantId]));
}

async function rolesOf(as: string, staffId: string) {
  return h.commitAs(as, () => db.query<{ role_code: string }>("select role_code from staff_roles where staff_id = $1", [staffId]));
}

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(HR_OFFICER, "hr", "hr_officer", lagos);
  await h.addStaff(HEAD_OF_HR, "hr", "head_of_hr", null);
  await h.addStaff(ADMIN, "system", "system_admin", null);
  await h.addStaff(OUTSIDER, "internal_audit", null, null);
  ada = await h.employee({ branch: lagos, title: "Account Officer", department: "credit", login: true });
  bola = await h.employee({ branch: abuja, title: "Account Officer", department: "credit", login: true });
});

describe("HR giving roles", () => {
  it("lets an HR officer give and take away a role on an employee's login in their branch", async () => {
    const { rows } = await grant(HR_OFFICER, ada.staffId!, "credit_officer", lagos);
    expect((await rolesOf(HR_OFFICER, ada.staffId!)).rows.map((r) => r.role_code)).toContain("credit_officer");
    expect((await revoke(HR_OFFICER, rows[0].id)).rows).toHaveLength(1);
  });

  it("keeps a branch HR officer to their own branch", async () => {
    await expect(grant(HR_OFFICER, bola.staffId!, "credit_officer", abuja)).rejects.toThrow(/row-level security/);
    // A wider scope than their own is refused too, even for someone in their branch.
    await expect(grant(HR_OFFICER, ada.staffId!, "credit_officer", null)).rejects.toThrow(/row-level security/);
    expect((await rolesOf(HR_OFFICER, bola.staffId!)).rows).toHaveLength(0);
  });

  it("lets organisation-wide HR give roles anywhere, at any scope", async () => {
    await grant(HEAD_OF_HR, bola.staffId!, "credit_officer", abuja);
    const region = (await db.query<{ region_id: string }>("select region_id from branches where id = $1", [abuja])).rows[0].region_id;
    await grant(HEAD_OF_HR, bola.staffId!, "credit_analyst", null, region);
    await grant(HEAD_OF_HR, bola.staffId!, "internal_auditor", null);
    expect((await rolesOf(HEAD_OF_HR, bola.staffId!)).rows).toHaveLength(3);
  });

  it("never lets HR give administrator or role-giving roles", async () => {
    await expect(grant(HEAD_OF_HR, ada.staffId!, "system_admin", null)).rejects.toThrow(/row-level security/);
    await expect(grant(HEAD_OF_HR, ada.staffId!, "hr_officer", lagos)).rejects.toThrow(/row-level security/);
    await expect(grant(HEAD_OF_HR, ada.staffId!, "head_of_hr", null)).rejects.toThrow(/row-level security/);
    // The System Administrator still can.
    await grant(ADMIN, ada.staffId!, "hr_officer", lagos);
  });

  it("doesn't let HR take an HR or administrator role away either", async () => {
    const { rows } = await db.query<{ id: string }>("select id from staff_roles where staff_id = $1 and role_code = 'hr_officer'", [ada.staffId]);
    expect((await revoke(HEAD_OF_HR, rows[0].id)).rows).toHaveLength(0);
    const admin = await db.query<{ id: string }>("select id from staff_roles where staff_id = $1", [ADMIN]);
    expect((await revoke(HEAD_OF_HR, admin.rows[0].id)).rows).toHaveLength(0);
  });

  it("doesn't let HR change their own roles, or roles on logins that aren't an employee's", async () => {
    await expect(grant(HEAD_OF_HR, HEAD_OF_HR, "credit_officer", null)).rejects.toThrow(/row-level security/);
    await expect(grant(HEAD_OF_HR, OUTSIDER, "internal_auditor", null)).rejects.toThrow(/row-level security/);
  });

  it("doesn't let HR switch a login off or reset it", async () => {
    const { rows } = await h.commitAs(HEAD_OF_HR, () =>
      db.query("update staff set is_active = false, must_change_password = true where id = $1 returning id", [ada.staffId]),
    );
    expect(rows).toHaveLength(0);
    const after = await db.query<{ is_active: boolean }>("select is_active from staff where id = $1", [ada.staffId]);
    expect(after.rows[0].is_active).toBe(true);
  });

  it("shows a branch HR officer only the roles of employees in their branch", async () => {
    expect((await rolesOf(HR_OFFICER, bola.staffId!)).rows).toHaveLength(0);
    expect((await rolesOf(HR_OFFICER, ada.staffId!)).rows.map((r) => r.role_code)).toEqual(["hr_officer"]);
  });
});
