/**
 * The body of an ERP notification. The mail service wraps it in Aviritech's branded shell with the ERP's sender name.
 * Notifications say only what someone needs to act, and send them into the ERP for the rest: no salaries, query
 * details, letters or other HR content goes out by email.
 */
export type Notice = {
  subject: string;
  /** Short paragraphs, plain text (escaped here). */
  lines: string[];
  /** A page in the ERP, such as "/me/queries", and the button text. */
  link?: { path: string; label: string };
  /** Shown in a box, e.g. a temporary password. Plain text. */
  code?: { label: string; value: string };
};

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function noticeHtml(notice: Notice, origin: string, greetingName?: string | null): string {
  const parts: string[] = [];
  if (greetingName) parts.push(`<p>Dear ${escapeHtml(greetingName)},</p>`);
  for (const line of notice.lines) parts.push(`<p style="margin:0 0 12px">${escapeHtml(line)}</p>`);
  if (notice.code) {
    parts.push(
      `<p style="margin:16px 0 4px;color:#52525b;font-size:13px">${escapeHtml(notice.code.label)}</p>` +
        `<p style="margin:0 0 16px;font-family:monospace;font-size:18px;letter-spacing:1px;background:#f4f4f5;padding:10px 14px;border-radius:6px;display:inline-block">${escapeHtml(notice.code.value)}</p>`,
    );
  }
  if (notice.link) {
    const href = `${origin.replace(/\/+$/, "")}${notice.link.path.startsWith("/") ? "" : "/"}${notice.link.path}`;
    parts.push(
      `<p style="margin:20px 0"><a href="${escapeHtml(href)}" style="background:#0b0b0c;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block">${escapeHtml(notice.link.label)}</a></p>`,
    );
  }
  parts.push(`<p style="margin:24px 0 0;color:#71717a;font-size:12px">This is an automatic message from the Silverkuun ERP. Please don't reply to it.</p>`);
  return parts.join("\n");
}
