import "server-only";

/**
 * Outgoing email through Aviritech's shared mail service (aviritech-mail-service). The ERP has its own API key there,
 * which the service maps to a fixed sender ("Silverkuun ERP"), so the ERP can't send as anyone else.
 *
 *   MAIL_SERVICE_URL       e.g. https://mail.aviritech.com (no trailing /api)
 *   MAIL_SERVICE_API_KEY   the key the mail service holds as MAIL_KEY_SILVERKUUN
 *
 * Mail is a courtesy, never part of the work itself: a send that fails, times out or isn't configured is logged and
 * otherwise ignored, so no action ever fails because an email couldn't go out. Everything still shows in the ERP.
 */

export type Mail = { to: string; subject: string; html: string };

let warnedUnconfigured = false;

function config(): { url: string; key: string } | null {
  const url = process.env.MAIL_SERVICE_URL?.replace(/\/+$/, "");
  const key = process.env.MAIL_SERVICE_API_KEY;
  if (!url || !key) {
    if (!warnedUnconfigured) {
      console.warn("MAIL_SERVICE_URL or MAIL_SERVICE_API_KEY is not set; emails are not being sent.");
      warnedUnconfigured = true;
    }
    return null;
  }
  return { url, key };
}

export function mailConfigured(): boolean {
  return !!process.env.MAIL_SERVICE_URL && !!process.env.MAIL_SERVICE_API_KEY;
}

/** Sends one email. Returns whether the mail service accepted it (it then sends in the background). */
export async function sendMail(mail: Mail, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const c = config();
  if (!c) return false;
  try {
    const res = await fetchImpl(`${c.url}/api/mail/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": c.key },
      body: JSON.stringify({ to: mail.to, subject: mail.subject, htmlBody: mail.html, raw: false }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("Mail service refused an email", { status: res.status, subject: mail.subject });
      return false;
    }
    return true;
  } catch (error) {
    console.error("Couldn't reach the mail service", { subject: mail.subject, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
