import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const HR_OFFICER = crypto.randomUUID();
const AUDITOR = crypto.randomUUID();

type Person = { id: string; staffId: string | null };
let ada: Person; // Lagos account officer with a login
let bola: Person; // Abuja branch manager with a login
let chidi: Person; // Lagos accountant, no login
let gone: Person; // resigned
let twinA: Person;
let twinB: Person;

/** Sets fields directly, as the database owner, the way the workflow functions would. */
async function setEmployee(id: string, fields: Record<string, string | null>) {
  const keys = Object.keys(fields);
  await db.exec("select set_config('app.workflow', 'on', false)");
  try {
    await db.query(`update employees set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1`, [
      id,
      ...keys.map((k) => fields[k]),
    ]);
  } finally {
    await db.exec("select set_config('app.workflow', 'off', false)");
  }
}

type Verify = {
  outcome: string;
  full_name: string | null;
  job_title: string | null;
  department: string | null;
  branch: string | null;
  is_current: boolean | null;
  masked_email: string | null;
  masked_phone: string | null;
};

let clientCounter = 0;
/** As the public page's server does: the service role, no signed-in user. A fresh client each time unless given. */
async function verify(query: string, client = `10.0.0.${++clientCounter}`): Promise<Verify> {
  await db.exec("begin; set local role service_role;");
  try {
    const { rows } = await db.query<Verify>("select * from verify_staff($1, $2)", [query, client]);
    await db.exec("commit");
    return rows[0];
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(HR_OFFICER, "hr", "hr_officer", lagos);
  await h.addStaff(AUDITOR, "internal_audit", "internal_auditor", null);

  ada = await h.employee({ branch: lagos, title: "Account Officer", department: "credit", login: true });
  await setEmployee(ada.id, {
    first_name: "Adaeze",
    middle_name: "Ngozi",
    last_name: "Okafor",
    phone: "0803 123 4567",
    work_email: "adaeze.okafor@silverkuun.com",
    address: "12 Allen Avenue, Ikeja",
  });
  bola = await h.employee({ branch: abuja, title: "Branch Manager", login: true, role: "branch_manager", roleBranch: abuja });
  chidi = await h.employee({ branch: lagos, title: "Accountant", department: "accounts" });
  await setEmployee(chidi.id, { first_name: "Chidi", last_name: "Eze", phone: "08051112222" });
  gone = await h.employee({ branch: lagos, title: "Account Officer", department: "credit" });
  await setEmployee(gone.id, {
    first_name: "Gbenga",
    last_name: "Adams",
    phone: "08099998888",
    status: "resigned",
    exit_date: "2026-06-30",
  });
  twinA = await h.employee({ branch: lagos, title: "Accountant", department: "accounts" });
  twinB = await h.employee({ branch: abuja, title: "Account Officer", department: "credit" });
  await setEmployee(twinA.id, { first_name: "John", last_name: "Bello", phone: "08060000001" });
  await setEmployee(twinB.id, { first_name: "John", last_name: "Bello", phone: "08060000002" });
});

describe("organogram", () => {
  type Row = {
    id: string;
    full_name: string;
    job_title: string;
    department_code: string;
    department_name: string;
    branch_id: string;
    branch_name: string;
    is_me: boolean;
  };

  it("lists every current employee to any active staff member, names and jobs only", async () => {
    const { rows, fields } = await h.commitAs(ada.staffId!, () => db.query<Row>("select * from organogram()"));
    expect(fields.map((f) => f.name)).toEqual([
      "id",
      "full_name",
      "job_title",
      "department_code",
      "department_name",
      "branch_id",
      "branch_name",
      "is_me",
    ]);
    const ids = rows.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([ada.id, bola.id, chidi.id, twinA.id, twinB.id]));
    expect(ids).not.toContain(gone.id);
    const me = rows.find((r) => r.id === ada.id)!;
    expect(me).toMatchObject({ full_name: "Adaeze Okafor", job_title: "Account Officer", department_code: "credit", branch_name: "Lagos", is_me: true });
    expect(rows.filter((r) => r.is_me)).toHaveLength(1);
  });

  it("filters by branch", async () => {
    const { rows } = await h.commitAs(ada.staffId!, () => db.query<Row>("select * from organogram($1)", [abuja]));
    expect(rows.map((r) => r.id).sort()).toEqual([bola.id, twinB.id].sort());
  });

  it("shows HR staff without an employee record too, but nobody signed out or switched off", async () => {
    const hr = await h.commitAs(HR_OFFICER, () => db.query("select id from organogram()"));
    expect(hr.rows.length).toBeGreaterThan(0);

    await db.query("update staff set is_active = false where id = $1", [bola.staffId]);
    try {
      const off = await h.commitAs(bola.staffId!, () => db.query("select id from organogram()"));
      expect(off.rows).toHaveLength(0);
    } finally {
      await db.query("update staff set is_active = true where id = $1", [bola.staffId]);
    }

    await expect(
      (async () => {
        await db.exec("begin; set local role anon;");
        try {
          await db.query("select id from organogram()");
        } finally {
          await db.exec("rollback");
        }
      })(),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("verify_staff matching", () => {
  it("finds a current employee by exact work email, any case", async () => {
    const r = await verify("  ADAEZE.Okafor@silverkuun.com ");
    expect(r).toMatchObject({
      outcome: "found",
      full_name: "Adaeze Okafor",
      job_title: "Account Officer",
      department: "Credit",
      branch: "Lagos",
      is_current: true,
      masked_email: "a***@silverkuun.com",
      masked_phone: "*******4567",
    });
  });

  it("doesn't match part of an email", async () => {
    expect((await verify("okafor@silverkuun.com")).outcome).toBe("not_found");
  });

  it("finds by phone in any Nigerian format", async () => {
    for (const q of ["08031234567", "+234 803 123 4567", "2348031234567", "0803-123-4567", "8031234567"]) {
      const r = await verify(q);
      expect(r.outcome, q).toBe("found");
      expect(r.full_name).toBe("Adaeze Okafor");
    }
    expect((await verify("1234567")).outcome).toBe("not_found");
  });

  it("finds by full name: first and last, or first, middle and last, ignoring case and spacing", async () => {
    expect((await verify("adaeze okafor")).outcome).toBe("found");
    expect((await verify("Adaeze   Ngozi  OKAFOR")).outcome).toBe("found");
    expect((await verify("Adaeze")).outcome).toBe("not_found");
    expect((await verify("Okafor")).outcome).toBe("not_found");
    expect((await verify("Ada Okafor")).outcome).toBe("not_found");
  });

  it("never returns the address, employee number or unmasked contact details", async () => {
    const r = await verify("Chidi Eze");
    expect(Object.keys(r).sort()).toEqual(
      ["branch", "department", "full_name", "is_current", "job_title", "masked_email", "masked_phone", "outcome"].sort(),
    );
    expect(r.masked_phone).toBe("*******2222");
    expect(r.masked_email).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/08051112222|Lagos.*Lagos|EMP/);
  });

  it("gives no details when several people share the name", async () => {
    const r = await verify("John Bello");
    expect(r).toEqual({
      outcome: "ambiguous",
      full_name: null,
      job_title: null,
      department: null,
      branch: null,
      is_current: null,
      masked_email: null,
      masked_phone: null,
    });
    expect((await verify("08060000002")).outcome).toBe("found");
  });

  it("shows former staff as no longer working here, without their job", async () => {
    const r = await verify("gbenga adams");
    expect(r).toMatchObject({ outcome: "former", full_name: "Gbenga Adams", is_current: false, job_title: null, branch: null, masked_phone: null });
  });

  it("refuses an empty query", async () => {
    await expect(verify("   ")).rejects.toThrow(/enter a work email, phone number or full name/);
  });
});

describe("verify_staff rate limit and log", () => {
  it("allows 10 lookups a minute per client, then refuses", async () => {
    for (let i = 0; i < 10; i++) await verify("nobody here", "198.51.100.7");
    await expect(verify("Adaeze Okafor", "198.51.100.7")).rejects.toThrow(/too many searches/);
    // Another connection is unaffected.
    expect((await verify("Adaeze Okafor", "198.51.100.8")).outcome).toBe("found");
  });

  it("stores only a hash of the client, and prunes old rows", async () => {
    const { rows } = await db.query<{ client_hash: string }>("select client_hash from app.staff_verification_lookups");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.client_hash))).toBe(true);
    expect(rows.some((r) => r.client_hash.includes("198.51"))).toBe(false);

    await db.query(
      "insert into app.staff_verification_lookups (client_hash, outcome, at) values (repeat('a', 64), 'found', now() - interval '91 days')",
    );
    await verify("Chidi Eze");
    const old = await db.query("select 1 from app.staff_verification_lookups where at < now() - interval '90 days'");
    expect(old.rows).toHaveLength(0);
  });

  it("can only be run by the service role", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`begin; set local role ${role}; set local request.jwt.claim.sub = '${HR_OFFICER}';`);
      try {
        await expect(db.query("select * from verify_staff('Adaeze Okafor', '1.1.1.1')")).rejects.toThrow(/permission denied/);
      } finally {
        await db.exec("rollback");
      }
    }
  });

  it("keeps the log itself out of reach of staff", async () => {
    await expect(h.commitAs(HR_OFFICER, () => db.query("select * from app.staff_verification_lookups"))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("shows HR and internal audit daily counts, and nobody else", async () => {
    type Day = { lookups: number; found: number; not_found: number; ambiguous: number; former: number; clients: number };
    for (const who of [HR_OFFICER, AUDITOR]) {
      const { rows } = await h.commitAs(who, () => db.query<Day>("select * from staff_verification_summary()"));
      expect(rows.length).toBeGreaterThan(0);
      const total = rows.reduce((n, r) => n + r.lookups, 0);
      expect(total).toBe(rows.reduce((n, r) => n + r.found + r.not_found + r.ambiguous + r.former, 0));
      expect(rows[0].clients).toBeGreaterThan(1);
    }
    const ordinary = await h.commitAs(ada.staffId!, () => db.query("select * from staff_verification_summary()"));
    expect(ordinary.rows).toHaveLength(0);
  });
});
