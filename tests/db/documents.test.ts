import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let lagos: string;
let abuja: string;

const OFFICER_LAGOS = crypto.randomUUID(); // admin officer, Lagos (module.administration, members.read)
const OFFICER_ABUJA = crypto.randomUUID(); // admin officer, Abuja
const CREDIT_LAGOS = crypto.randomUUID(); // credit officer, Lagos (module.credit)
const AUDITOR = crypto.randomUUID(); // internal auditor, whole organisation (documents.read_all)
const SYSADMIN = crypto.randomUUID(); // system admin (documents.manage)
const NO_ROLE = crypto.randomUUID(); // active staff with no role, home branch Abuja

type Hit = { source: string; id: string; title: string; snippet: string | null; total_count: string };

async function search(as: string, query: string | null, opts: { source?: string; archived?: boolean } = {}) {
  return (
    await h.commitAs(as, () =>
      db.query<Hit>("select * from search_documents($1, $2, $3)", [query, opts.source ?? null, opts.archived ?? false]),
    )
  ).rows;
}

/** Uploads a file and saves a library document for it, as the given staff member. */
async function upload(
  as: string,
  doc: { title: string; audience: string; permission?: string | null; branch?: string | null; content?: string; tags?: string[] },
): Promise<string> {
  const id = crypto.randomUUID();
  const path = `${id}/file.pdf`;
  return h.commitAs(as, async () => {
    await db.query("insert into storage.objects (bucket_id, name) values ('documents', $1)", [path]);
    await db.query(
      `insert into documents (id, title, audience, required_permission, branch_id, file_name, storage_path, mime_type,
                              size_bytes, content_text, tags)
       values ($1, $2, $3, $4, $5, 'file.pdf', $6, 'application/pdf', 1000, $7, $8)`,
      [id, doc.title, doc.audience, doc.permission ?? null, doc.branch ?? null, path, doc.content ?? null, doc.tags ?? []],
    );
    return id;
  });
}

async function canDownload(as: string, id: string): Promise<boolean> {
  const { rows } = await h.commitAs(as, () =>
    db.query("select 1 from storage.objects where bucket_id = 'documents' and name like $1", [`${id}/%`]),
  );
  return rows.length > 0;
}

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  ({ lagos, abuja } = await twoBranches(db));
  await h.addStaff(OFFICER_LAGOS, "administration", "admin_officer", lagos);
  await h.addStaff(OFFICER_ABUJA, "administration", "admin_officer", abuja);
  await h.addStaff(CREDIT_LAGOS, "credit", "credit_officer", lagos);
  await h.addStaff(AUDITOR, "internal_audit", "internal_auditor", null);
  await h.addStaff(SYSADMIN, "system", "system_admin", null);
  await h.addStaff(NO_ROLE, "administration", null, null);
  await db.query("update staff set home_branch_id = $1 where id = $2", [abuja, NO_ROLE]);
});

describe("library documents", () => {
  it("are seen by their audience only", async () => {
    const credit = await upload(CREDIT_LAGOS, { title: "Credit policy 2027", audience: "permission", permission: "module.credit" });
    const lagosOnly = await upload(OFFICER_LAGOS, {
      title: "Lagos branch circular",
      audience: "permission",
      permission: "module.administration",
      branch: lagos,
    });
    const mine = await upload(OFFICER_LAGOS, { title: "My private notes", audience: "private" });
    const all = await upload(OFFICER_ABUJA, { title: "Staff handbook", audience: "everyone" });

    const ids = async (as: string) => (await search(as, null)).map((r) => r.id).sort();

    // Credit officers also hold module.administration, so they see the Lagos circular too.
    expect(await ids(CREDIT_LAGOS)).toEqual([credit, lagosOnly, all].sort());
    expect(await ids(OFFICER_LAGOS)).toEqual([lagosOnly, mine, all].sort());
    expect(await ids(OFFICER_ABUJA)).toEqual([all]);
    expect(await ids(NO_ROLE)).toEqual([all]);
    // Internal Audit reads everything, private documents included.
    expect(await ids(AUDITOR)).toEqual([credit, lagosOnly, mine, all].sort());

    // Downloads follow the same rules.
    expect(await canDownload(CREDIT_LAGOS, credit)).toBe(true);
    expect(await canDownload(OFFICER_ABUJA, credit)).toBe(false);
    expect(await canDownload(OFFICER_ABUJA, lagosOnly)).toBe(false);
    expect(await canDownload(OFFICER_ABUJA, mine)).toBe(false);
    expect(await canDownload(NO_ROLE, all)).toBe(true);
  });

  it("can only be shared with a group the uploader belongs to", async () => {
    await expect(
      upload(OFFICER_LAGOS, { title: "Not mine to share", audience: "permission", permission: "module.credit" }),
    ).rejects.toThrow(/group you belong to/);
    await expect(
      upload(OFFICER_LAGOS, { title: "Wrong branch", audience: "permission", permission: "module.administration", branch: abuja }),
    ).rejects.toThrow(/branch you work at/);
  });

  it("need the file uploaded first, into a folder of its own", async () => {
    const id = crypto.randomUUID();
    await expect(
      h.commitAs(OFFICER_LAGOS, () =>
        db.query(
          `insert into documents (id, title, audience, file_name, storage_path, mime_type, size_bytes)
           values ($1, 'No file', 'private', 'x.pdf', $2, 'application/pdf', 10)`,
          [id, `${id}/x.pdf`],
        ),
      ),
    ).rejects.toThrow(/upload the file/);

    // Nobody adds a file to an existing document's folder.
    const existing = await upload(OFFICER_LAGOS, { title: "Has a file", audience: "everyone" });
    await expect(
      h.commitAs(OFFICER_ABUJA, () =>
        db.query("insert into storage.objects (bucket_id, name) values ('documents', $1)", [`${existing}/other.pdf`]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("are found by title, tags and the text inside the file, with a snippet", async () => {
    const id = await upload(OFFICER_LAGOS, {
      title: "Board minutes November",
      audience: "everyone",
      tags: ["Board", " governance "],
      content: "The board approved the new Kuun Exploit plan rates for the Abuja region.",
    });
    expect((await search(NO_ROLE, "board minu")).map((r) => r.id)).toContain(id);
    expect((await search(NO_ROLE, "governance")).map((r) => r.id)).toContain(id);
    const byContent = (await search(NO_ROLE, "exploit")).find((r) => r.id === id);
    expect(byContent?.snippet).toMatch(/<<Exploit>>/);
    expect(await search(NO_ROLE, "nothing-like-this-anywhere")).toEqual([]);
    const tags = await db.query<{ tags: string[] }>("select tags from documents where id = $1", [id]);
    expect(tags.rows[0].tags).toEqual(["board", "governance"]);
  });

  it("are edited and archived by their uploader or a document manager, never deleted", async () => {
    const id = await upload(OFFICER_LAGOS, { title: "Old circular", audience: "everyone" });

    await expect(
      h.commitAs(OFFICER_ABUJA, () => db.query("update documents set title = 'Hijacked' where id = $1 returning id", [id])),
    ).resolves.toMatchObject({ rows: [] });
    await expect(
      h.commitAs(OFFICER_LAGOS, () => db.query("update documents set file_name = 'other.pdf' where id = $1", [id])),
    ).rejects.toThrow(/can't be changed/);

    await h.commitAs(SYSADMIN, () => db.query("update documents set archived_at = now() where id = $1", [id]));
    expect((await search(NO_ROLE, "old circular")).map((r) => r.id)).not.toContain(id);
    expect((await search(OFFICER_LAGOS, "old circular", { archived: true })).map((r) => r.id)).toContain(id);
    expect(await canDownload(NO_ROLE, id)).toBe(false);

    const deleted = await h.commitAs(OFFICER_LAGOS, () => db.query("delete from documents where id = $1 returning id", [id]));
    expect(deleted.rows).toEqual([]);
  });
});

describe("record documents in search", () => {
  it("follow the rules of the record they belong to", async () => {
    await db.exec(`
      set session_replication_role = replica;
      insert into members (id, branch_id, first_name, last_name, phone, address, nin, id_type, id_number, status, created_by, membership_no)
      values ('00000000-0000-0000-0000-00000000d0c1', '${lagos}', 'Adebayo', 'Okafor', '08031234567', '12 Marina',
              '12345678999', 'national_id', 'NG-1', 'approved', '${OFFICER_LAGOS}', 'KUUN-000777');
      insert into member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes, uploaded_by)
      values ('00000000-0000-0000-0000-00000000d0c1', '${lagos}', 'utility_bill', 'nepa.pdf', 'x/y/nepa.pdf', 'application/pdf', 10,
              '${OFFICER_LAGOS}');
      set session_replication_role = origin;
    `);

    const lagosHits = await search(OFFICER_LAGOS, "adebayo");
    expect(lagosHits.map((r) => [r.source, r.title])).toEqual([["member", "Utility Bill"]]);
    expect((await search(OFFICER_LAGOS, "KUUN-000777")).length).toBe(1);
    expect((await search(OFFICER_LAGOS, "utility", { source: "member" })).length).toBe(1);
    expect(await search(OFFICER_ABUJA, "adebayo")).toEqual([]);
    expect(await search(NO_ROLE, "adebayo")).toEqual([]);
  });
});

describe("upgrading", () => {
  it("adds the library to a database that already has documents", async () => {
    const old = await createTestDatabase({ before: "20261204000020" });
    await old.exec(`
      set session_replication_role = replica;
      insert into member_documents (member_id, branch_id, document_type, file_name, storage_path, mime_type, size_bytes, uploaded_by)
      values (gen_random_uuid(), gen_random_uuid(), 'kyc_form', 'kyc.pdf', 'a/b/kyc.pdf', 'application/pdf', 10, gen_random_uuid());
      set session_replication_role = origin;
    `);
    await applyMigrations(old, { from: "20261204000020" });
    // Running it a second time changes nothing.
    await applyMigrations(old, { from: "20261204000020" });
    const rows = await old.query<{ source: string }>("select source from document_index");
    expect(rows.rows).toEqual([{ source: "member" }]);
  });
});
