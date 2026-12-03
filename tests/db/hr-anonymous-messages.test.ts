import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./harness";
import { people, twoBranches } from "./people";

let db: PGlite;
let h: ReturnType<typeof people>;

const HR = crypto.randomUUID();
const SENDER = crypto.randomUUID();
const ADMIN = crypto.randomUUID();
const COLLEAGUE = crypto.randomUUID();

let reference: string;
let code: string;

beforeAll(async () => {
  db = await createTestDatabase();
  h = people(db);
  const { lagos } = await twoBranches(db);
  await h.addStaff(HR, "hr", "hr_officer", lagos);
  await h.addStaff(SENDER, "credit", "credit_officer", lagos);
  await h.addStaff(ADMIN, "system", "system_admin", null);
  await h.addStaff(COLLEAGUE, "credit", "credit_officer", lagos);
  const sent = await h.commitAs(SENDER, () =>
    db.query<{ reference: string; access_code: string }>("select * from send_anonymous_message('complaint', 'Broken AC', 'The air conditioning has been broken for weeks.')"),
  );
  ({ reference, access_code: code } = sent.rows[0]);
});

describe("anonymous messages to HR", () => {
  it("gives the sender a reference and a one-time access code", () => {
    expect(reference).toMatch(/^HR-[0-9A-F]{8}$/);
    expect(code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  });

  it("stores nothing that ties the message to the sender", async () => {
    const columns = await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name = 'anonymous_messages'",
    );
    expect(columns.rows.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(["sender_id", "staff_id", "created_by"]));
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from audit_log where table_name = 'anonymous_messages'");
    expect(rows[0].n).toBe(0);
    const types = await db.query<{ data_type: string }>(
      "select data_type from information_schema.columns where table_name = 'anonymous_messages' and column_name = 'received_on'",
    );
    expect(types.rows[0].data_type).toBe("date");
  });

  it("is read by HR, not by other staff or the System Administrator", async () => {
    expect((await h.commitAs(HR, () => db.query("select * from anonymous_messages"))).rows).toHaveLength(1);
    expect((await h.commitAs(COLLEAGUE, () => db.query("select * from anonymous_messages"))).rows).toHaveLength(0);
    expect((await h.commitAs(SENDER, () => db.query("select * from anonymous_messages"))).rows).toHaveLength(0);
    expect((await h.commitAs(ADMIN, () => db.query("select * from anonymous_messages"))).rows).toHaveLength(0);
  });

  it("lets HR reply and change the status, and the sender read and answer it with the code", async () => {
    const id = (await db.query<{ id: string }>("select id from anonymous_messages")).rows[0].id;
    await h.commitAs(HR, async () => {
      await db.query("insert into anonymous_message_replies (message_id, from_sender, body) values ($1, false, 'Thanks, we have called the technician.')", [id]);
      await db.query("update anonymous_messages set status = 'resolved' where id = $1", [id]);
    });
    await h.commitAs(SENDER, () => db.query("select anonymous_message_reply($1, $2, 'It is still broken.')", [reference, code]));

    const thread = await h.commitAs(SENDER, () =>
      db.query<{ status: string; replies: { from_sender: boolean; body: string }[] }>("select * from anonymous_message_thread($1, $2)", [reference, code]),
    );
    expect(thread.rows[0].status).toBe("resolved");
    expect(thread.rows[0].replies.map((r) => r.from_sender)).toEqual([false, true]);

    // The sender's reply records no author and leaves nothing in the audit trail.
    const replies = await db.query<{ author_id: string | null }>("select author_id from anonymous_message_replies where from_sender");
    expect(replies.rows[0].author_id).toBeNull();
    const audit = await db.query<{ actor_id: string }>("select actor_id from audit_log where table_name like 'anonymous_message%'");
    expect(audit.rows.map((a) => a.actor_id)).not.toContain(SENDER);
    const resolved = await db.query<{ resolved_on: string | null }>("select resolved_on from anonymous_messages");
    expect(resolved.rows[0].resolved_on).not.toBeNull();
  });

  it("shows nothing for a wrong code, and refuses replies with it", async () => {
    const wrong = await h.commitAs(COLLEAGUE, () => db.query("select * from anonymous_message_thread($1, 'AAAA-BBBB-CCCC')", [reference]));
    expect(wrong.rows).toHaveLength(0);
    await expect(h.commitAs(COLLEAGUE, () => db.query("select anonymous_message_reply($1, 'AAAA-BBBB-CCCC', 'hi')", [reference]))).rejects.toThrow(
      /don't match/,
    );
  });

  it("doesn't let HR change what the sender wrote, write as the sender, or delete a message", async () => {
    const id = (await db.query<{ id: string }>("select id from anonymous_messages")).rows[0].id;
    await expect(h.commitAs(HR, () => db.query("update anonymous_messages set body = 'edited text here' where id = $1", [id]))).rejects.toThrow(
      /can't be changed/,
    );
    await expect(
      h.commitAs(HR, () => db.query("insert into anonymous_message_replies (message_id, from_sender, body) values ($1, true, 'fake')", [id])),
    ).rejects.toThrow();
    expect((await h.commitAs(HR, () => db.query("delete from anonymous_messages where id = $1 returning id", [id]))).rows).toHaveLength(0);
  });
});
