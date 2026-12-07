import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;
let me: { id: string; staffId: string | null };
let other: { id: string; staffId: string | null };
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const OUTSIDER = crypto.randomUUID();

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  const { lagos } = await twoBranches(db);
  me = await h.employee({ branch: lagos, title: "Account Officer", login: true });
  other = await h.employee({ branch: lagos, title: "Account Officer", login: true });
  await db.query("insert into auth.users (id, email) values ($1, $2)", [OUTSIDER, `${OUTSIDER}@kuun.test`]);
  await db.query("insert into staff (id, full_name, email, department_code) values ($1, 'No Record', $2, 'administration')", [OUTSIDER, `${OUTSIDER}@kuun.test`]);
});

describe("staff passport photo and signature", () => {
  it("lets staff add a passport photo to their own record only", async () => {
    const add = (as: string, employeeId: string) =>
      h.commitAs(as, async () => {
        await db.query("insert into storage.objects (bucket_id, name) values ('hr-documents', $1)", [`${employeeId}/p.png`]);
        await db.query(
          `insert into employee_documents (employee_id, document_type, file_name, storage_path, mime_type, size_bytes)
           values ($1, 'passport_photo', 'p.png', $2, 'image/png', 1000)`,
          [employeeId, `${employeeId}/${crypto.randomUUID()}.png`],
        );
      });
    await add(me.staffId!, me.id);
    await expect(add(me.staffId!, other.id)).rejects.toThrow(/row-level security/);
    // Other document types stay HR's.
    await expect(
      h.commitAs(me.staffId!, () =>
        db.query(
          `insert into employee_documents (employee_id, document_type, file_name, storage_path, mime_type, size_bytes)
           values ($1, 'employment_contract', 'c.pdf', $2, 'application/pdf', 1000)`,
          [me.id, `${me.id}/c.pdf`],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("saves the person's own signature, and only theirs", async () => {
    await h.commitAs(me.staffId!, () => db.query("select set_my_signature($1, 'typed')", [PNG]));
    const row = (await db.query<{ signature_image: string; signature_method: string }>("select signature_image, signature_method from employees where id = $1", [me.id])).rows[0];
    expect(row).toEqual({ signature_image: PNG, signature_method: "typed" });
    expect((await db.query<{ signature_image: string | null }>("select signature_image from employees where id = $1", [other.id])).rows[0].signature_image).toBeNull();

    await expect(h.commitAs(me.staffId!, () => db.query("select set_my_signature('not an image', 'drawn')"))).rejects.toThrow(/draw or type/);
    await expect(h.commitAs(OUTSIDER, () => db.query("select set_my_signature($1, 'drawn')", [PNG]))).rejects.toThrow(/HR record/);
    // Nobody writes it directly.
    await h.commitAs(me.staffId!, () => db.query("update employees set signature_image = null where id = $1", [me.id]));
    expect((await db.query<{ signature_image: string | null }>("select signature_image from employees where id = $1", [me.id])).rows[0].signature_image).toBe(PNG);
  });
});
