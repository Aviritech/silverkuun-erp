import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, createTestDatabase } from "./harness";

// Kuun's KYC form: the new member fields, the carry-over of existing files, and the client's own form saving them.
const MIGRATION = "20261202000001_member_kyc_profile.sql";
const OFFICER = "00000000-0000-0000-0000-0000000005a1";

let db: PGlite;
let lagos: string;
let ninCounter = 30000000000;
let hashCounter = 0;

async function asOfficer<T>(fn: () => Promise<T>): Promise<T> {
  await db.exec(`begin; set local role authenticated; set local request.jwt.claim.sub = '${OFFICER}';`);
  try {
    const out = await fn();
    await db.exec("commit");
    return out;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

async function asService<T>(fn: () => Promise<T>): Promise<T> {
  await db.exec("begin; set local role service_role;");
  try {
    const out = await fn();
    await db.exec("commit");
    return out;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

async function draft(idType: string, idNumber: string, kin: string | null): Promise<string> {
  const res = await asOfficer(() =>
    db.query<{ id: string }>(
      `insert into members (branch_id, first_name, last_name, phone, address, address_lga, address_state, nin, id_type, id_number, next_of_kin_name)
       values ($1, 'Amina', 'Hassan-Biu', '08032024106', 'F01, Kubwa', 'Bwari', 'FCT', $2, $3, $4, $5) returning id`,
      [lagos, String(ninCounter++), idType, idNumber, kin],
    ),
  );
  return res.rows[0].id;
}

async function row(id: string) {
  return (await db.query<Record<string, string | null>>("select * from members where id = $1", [id])).rows[0];
}

const kyc = {
  title: "Mrs",
  first_name: "Amina",
  last_name: "Hassan-Biu",
  phone: "08032024106",
  address: "F01, Kubwa",
  address_lga: "Bwari",
  address_state: "FCT",
  nin: "",
  id_type: "drivers_licence",
  id_number: "DKA26100AA13",
  marital_status: "married",
  nationality: "Nigerian",
  mother_maiden_name: "Obadina",
  place_of_birth: "Kaduna",
  religion: "Christianity",
  place_of_worship: "Streams of Joy, Garki, Abuja",
  state_of_origin: "Borno",
  lga_of_origin: "Biu",
  drivers_licence_no: "DKA26100AA13",
  occupation: "Realtor",
  employment_status: "private_sector",
  employer_name: "Alto Luz Limited",
  employer_country: "Nigeria",
  spouse_surname: "Okunrinmeta",
  spouse_first_name: "Olaiya",
  next_of_kin_surname: "Olaiya",
  next_of_kin_first_name: "Olamide",
  next_of_kin_other_name: "Declan",
  next_of_kin_name: "Olamide Declan Olaiya",
  next_of_kin_address: "F01, Kubwa, Abuja",
  next_of_kin_gender: "male",
  next_of_kin_phone: "08037050801",
  next_of_kin_relationship: "Son",
  next_of_kin_occupation: "Student",
};

let drivers: string;
let voters: string;
let approved: string;
let oneWord: string;

beforeAll(async () => {
  db = await createTestDatabase({ before: MIGRATION });
  const region = await db.query<{ id: string }>("insert into regions (code, name) values ('NC', 'North Central') returning id");
  lagos = (await db.query<{ id: string }>("insert into branches (region_id, code, name) values ($1, 'ABJ', 'Abuja') returning id", [region.rows[0].id]))
    .rows[0].id;
  await db.query("insert into auth.users (id, email) values ($1, 'kyc@kuun.test')", [OFFICER]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1, 'KYC Officer', 'kyc@kuun.test', 'administration')", [OFFICER]);
  await db.query("insert into staff_roles (staff_id, role_code, branch_id) values ($1, 'admin_officer', $2)", [OFFICER, lagos]);

  drivers = await draft("drivers_licence", "DKA26100AA13", "Olamide Declan Olaiya");
  voters = await draft("voters_card", "90F5B1234", "Olamide");
  oneWord = await draft("national_id", "x", null);
  approved = await draft("international_passport", "A01234567", "Grace  Obi");
  await db.exec(
    `begin; select app.begin_workflow(); update members set status = 'approved', membership_no = 'SK-KYC-1' where id = '${approved}'; commit;`,
  );

  await applyMigrations(db, { from: MIGRATION });
});

describe("existing member files", () => {
  it("carry their means of ID over to the KYC boxes", async () => {
    expect((await row(drivers)).drivers_licence_no).toBe("DKA26100AA13");
    expect((await row(voters)).other_id).toBe("Voter's card 90F5B1234");
    const a = await row(approved);
    expect(a.passport_no).toBe("A01234567");
    expect(a.status).toBe("approved");
  });

  it("split the next of kin's name into first, other and surname", async () => {
    expect(await row(drivers)).toMatchObject({
      next_of_kin_first_name: "Olamide",
      next_of_kin_other_name: "Declan",
      next_of_kin_surname: "Olaiya",
    });
    expect(await row(approved)).toMatchObject({ next_of_kin_first_name: "Grace", next_of_kin_other_name: null, next_of_kin_surname: "Obi" });
    expect(await row(voters)).toMatchObject({ next_of_kin_first_name: "Olamide", next_of_kin_surname: null });
    expect((await row(oneWord)).next_of_kin_first_name).toBeNull();
  });

  it("refuse values the KYC form's boxes don't have", async () => {
    await expect(asOfficer(() => db.query("update members set marital_status = 'engaged' where id = $1", [drivers]))).rejects.toThrow();
    await asOfficer(() => db.query("update members set marital_status = 'widowed', employment_status = 'civil_servant' where id = $1", [drivers]));
    expect((await row(drivers)).marital_status).toBe("widowed");
  });
});

describe("the client's own form", () => {
  it("saves every KYC field from a sign-up link, and offers them back on a fix link", async () => {
    hashCounter += 1;
    const hash = hashCounter.toString(16).padStart(64, "0");
    await asOfficer(() => db.query("select create_member_signup_link($1, $2, 'Amina', 3)", [hash, lagos]));
    const id = crypto.randomUUID();
    const member = { ...kyc, nin: String(ninCounter++) };
    await asService(() => db.query("select submit_member_signup($1, $2, $3, '[]')", [hash, id, JSON.stringify(member)]));

    const saved = await row(id);
    expect(saved).toMatchObject({
      title: "Mrs",
      marital_status: "married",
      mother_maiden_name: "Obadina",
      state_of_origin: "Borno",
      drivers_licence_no: "DKA26100AA13",
      id_type: "drivers_licence",
      employment_status: "private_sector",
      employer_name: "Alto Luz Limited",
      spouse_surname: "Okunrinmeta",
      next_of_kin_name: "Olamide Declan Olaiya",
      next_of_kin_gender: "male",
      next_of_kin_occupation: "Student",
      status: "with_marketer",
    });

    // Returned to the client, who opens the fix link and corrects a field.
    await db.exec(`begin; select app.begin_workflow(); update members set status = 'returned', return_reason = 'Check the religion' where id = '${id}'; commit;`);
    hashCounter += 1;
    const fixHash = hashCounter.toString(16).padStart(64, "0");
    await asOfficer(() => db.query("select create_member_fix_link($1, $2, 3)", [fixHash, id]));
    const status = await asService(() =>
      db.query<{ member: Record<string, string | null> }>("select member from member_fix_link_status($1)", [fixHash]),
    );
    expect(status.rows[0].member).toMatchObject({ religion: "Christianity", place_of_birth: "Kaduna", next_of_kin_surname: "Olaiya" });

    await asService(() =>
      db.query("select * from submit_member_fix($1, $2, '[]')", [fixHash, JSON.stringify({ ...member, religion: "Islam", tax_id: "TIN-1" })]),
    );
    expect(await row(id)).toMatchObject({ religion: "Islam", tax_id: "TIN-1", status: "with_marketer" });
  });

  it("keeps the KYC helper away from signed-in users", async () => {
    await expect(
      asOfficer(() => db.query("select app.set_member_kyc($1, '{}'::jsonb)", [drivers])),
    ).rejects.toThrow();
  });
});
