import "server-only";
import { after } from "next/server";
import { serviceClient } from "@/lib/supabase/admin";
import { siteOrigin } from "@/lib/site";
import { mailConfigured, sendMail } from "./send";
import { noticeHtml, type Notice } from "./template";

export type { Notice } from "./template";

type Recipient = { email: string; name: string | null };

/**
 * Who to email. Recipients are looked up with the service role, after the caller's own change has already passed the
 * database's checks: a notification only ever says that something happened and where to look, never more.
 */
export type Audience =
  /** ERP logins, by staff id. Switched-off logins are skipped. */
  | { staffIds: (string | null | undefined)[] }
  /** Employees, by employee id: their linked login's email. Employees without a login are skipped. */
  | { employeeIds: (string | null | undefined)[] }
  /** Everyone whose active login holds the permission for the branch (organisation-wide, its region, or the
   * branch itself); with no branch, everyone who holds it anywhere. */
  | { permission: string; branchId?: string | null; except?: (string | null | undefined)[] }
  /** A single address, such as a new login's work email. */
  | { email: string; name?: string | null };

const clean = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))];

async function recipients(audience: Audience): Promise<Recipient[]> {
  if ("email" in audience) return [{ email: audience.email, name: audience.name ?? null }];
  const db = serviceClient();

  if ("staffIds" in audience) {
    const ids = clean(audience.staffIds);
    if (!ids.length) return [];
    const { data, error } = await db.from("staff").select("email, full_name").in("id", ids).eq("is_active", true);
    if (error) throw error;
    return data.map((s) => ({ email: s.email, name: s.full_name }));
  }

  if ("employeeIds" in audience) {
    const ids = clean(audience.employeeIds);
    if (!ids.length) return [];
    const { data, error } = await db.from("employees").select("staff_id").in("id", ids);
    if (error) throw error;
    return recipients({ staffIds: data.map((e) => e.staff_id) });
  }

  const { data: roles, error: rolesError } = await db.from("role_permissions").select("role_code").eq("permission_code", audience.permission);
  if (rolesError) throw rolesError;
  if (!roles.length) return [];
  const { data: grants, error } = await db
    .from("staff_roles")
    .select("staff_id, branch_id, region_id")
    .in("role_code", roles.map((r) => r.role_code));
  if (error) throw error;

  let regionId: string | null = null;
  if (audience.branchId) {
    const { data: branch } = await db.from("branches").select("region_id").eq("id", audience.branchId).maybeSingle();
    regionId = branch?.region_id ?? null;
  }
  const covers = (g: { branch_id: string | null; region_id: string | null }) =>
    !audience.branchId || (g.branch_id === null && g.region_id === null) || g.branch_id === audience.branchId || (regionId !== null && g.region_id === regionId);
  const except = new Set(clean(audience.except ?? []));
  return recipients({ staffIds: grants.filter(covers).map((g) => g.staff_id).filter((id) => !except.has(id)) });
}

/** Sends one notice to each recipient. Never throws; returns how many the mail service accepted. */
export async function deliver(audience: Audience, notice: Notice, origin: string): Promise<number> {
  if (!mailConfigured()) return 0;
  try {
    const list = await recipients(audience);
    const seen = new Set<string>();
    const results = await Promise.all(
      list
        .filter((r) => {
          const key = r.email.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((r) => sendMail({ to: r.email, subject: notice.subject, html: noticeHtml(notice, origin, r.name) })),
    );
    return results.filter(Boolean).length;
  } catch (error) {
    console.error("Couldn't send a notification", { subject: notice.subject, error: error instanceof Error ? error.message : String(error) });
    return 0;
  }
}

/**
 * Emails a notice once the response has gone back, so the person acting never waits for mail. Call it after the
 * change has succeeded. Safe to call when mail isn't configured.
 */
export async function notify(audience: Audience, notice: Notice): Promise<void> {
  if (!mailConfigured()) return;
  const origin = await siteOrigin();
  after(() => deliver(audience, notice, origin));
}

export type Message = { to: Audience; notice: Notice };
export type ServiceDb = ReturnType<typeof serviceClient>;

/**
 * Like `notify`, but works out who to tell, and what, after the response has gone back: `build` reads what it needs
 * with the service role (the caller's change has already passed the database's checks) and returns the messages.
 */
export async function notifyLater(build: (db: ServiceDb) => Promise<Message[]>): Promise<void> {
  if (!mailConfigured()) return;
  const origin = await siteOrigin();
  after(async () => {
    try {
      const messages = await build(serviceClient());
      await Promise.all(messages.map((m) => deliver(m.to, m.notice, origin)));
    } catch (error) {
      console.error("Couldn't work out a notification", { error: error instanceof Error ? error.message : String(error) });
    }
  });
}
