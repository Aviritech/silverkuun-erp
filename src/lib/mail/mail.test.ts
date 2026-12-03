import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sendMail } from "./send";
import { escapeHtml, noticeHtml } from "./template";

describe("noticeHtml", () => {
  it("escapes everything it is given and links into the ERP", () => {
    const html = noticeHtml(
      { subject: "x", lines: ['A <script>alert("x")</script> & more'], link: { path: "/me/queries", label: "Open <queries>" } },
      "https://erp.example.com/",
      "Ada <b>",
    );
    expect(html).toContain("Dear Ada &lt;b&gt;,");
    expect(html).toContain("A &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; more");
    expect(html).toContain('href="https://erp.example.com/me/queries"');
    expect(html).toContain("Open &lt;queries&gt;");
    expect(html).not.toContain("<script>");
  });

  it("shows a code box only when given one", () => {
    expect(noticeHtml({ subject: "x", lines: [] }, "https://e")).not.toContain("monospace");
    expect(noticeHtml({ subject: "x", lines: [], code: { label: "Temporary password", value: "Abc-123" } }, "https://e")).toContain("Abc-123");
  });

  it("escapes quotes", () => {
    expect(escapeHtml(`'"`)).toBe("&#39;&quot;");
  });
});

describe("sendMail", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does nothing when the mail service isn't configured", async () => {
    vi.stubEnv("MAIL_SERVICE_URL", "");
    vi.stubEnv("MAIL_SERVICE_API_KEY", "");
    const fetchImpl = vi.fn();
    expect(await sendMail({ to: "a@b.c", subject: "s", html: "h" }, fetchImpl as unknown as typeof fetch)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts to the mail service with the ERP's key, wrapped in the shared shell", async () => {
    vi.stubEnv("MAIL_SERVICE_URL", "https://mail.example.com/");
    vi.stubEnv("MAIL_SERVICE_API_KEY", "k-123");
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status: 202 }));
    expect(await sendMail({ to: "a@b.c", subject: "Hello", html: "<p>Hi</p>" }, fetchImpl as unknown as typeof fetch)).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://mail.example.com/api/mail/send");
    expect(init.headers["X-API-Key"]).toBe("k-123");
    expect(JSON.parse(init.body)).toEqual({ to: "a@b.c", subject: "Hello", htmlBody: "<p>Hi</p>", raw: false });
  });

  it("never throws: a refusal or a network failure just returns false", async () => {
    vi.stubEnv("MAIL_SERVICE_URL", "https://mail.example.com");
    vi.stubEnv("MAIL_SERVICE_API_KEY", "k");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = vi.fn().mockResolvedValue(new Response("{}", { status: 429 }));
    expect(await sendMail({ to: "a@b.c", subject: "s", html: "h" }, refused as unknown as typeof fetch)).toBe(false);
    const down = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    expect(await sendMail({ to: "a@b.c", subject: "s", html: "h" }, down as unknown as typeof fetch)).toBe(false);
  });
});
