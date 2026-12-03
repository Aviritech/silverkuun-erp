import "server-only";
import { mailConfigured } from "./send";
import { notify } from "./notify";

/**
 * Emails a new or reset login's temporary password to the login's own address, as the old HR system did. The password
 * only works once: it must be changed at the first sign-in. Returns the sentence to add to the on-screen message.
 */
export async function emailTemporaryPassword(email: string, name: string | null, password: string, reset: boolean): Promise<string> {
  if (!mailConfigured()) return "";
  await notify(
    { email, name },
    {
      subject: reset ? "Your Silverkuun ERP password has been reset" : "Your Silverkuun ERP login",
      lines: [
        reset
          ? "Your password for the Silverkuun ERP has been reset. Sign in with the temporary password below."
          : `A login has been created for you on the Silverkuun ERP. Sign in with this email address (${email}) and the temporary password below.`,
        "You'll be asked to choose your own password when you sign in. If you weren't expecting this, tell HR.",
      ],
      code: { label: "Temporary password", value: password },
      link: { path: "/login", label: "Sign in" },
    },
  );
  return " It has also been emailed to them.";
}
