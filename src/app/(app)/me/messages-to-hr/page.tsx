import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { getCurrentStaff } from "@/lib/auth/session";
import { ReadReply, SendMessageForm } from "@/modules/hr/anonymous-messages/forms";

export default async function MessagesToHrPage() {
  await getCurrentStaff();
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Message HR anonymously"
        description="A suggestion, complaint or concern you'd like HR to hear without giving your name."
      />

      <Card title="How your message is handled">
        <ul className="list-disc space-y-2 pl-5 text-sm text-zinc-700">
          <li>
            The ERP stores nothing about who sent it: no name, no login and no entry in the audit trail. Only the day it
            arrived is kept, not the time. Nobody, not even a System Administrator, can see who sent it.
          </li>
          <li>
            To be honest about the limits: the company that hosts the ERP keeps request logs that record which login made a
            request, for a limited time. And what you write can give you away, so leave out details only you would know.
          </li>
          <li>You get a reference and an access code. With both, you can read HR&apos;s replies and answer them, still anonymously.</li>
          <li>
            For fraud, theft or other serious wrongdoing, use{" "}
            <Link href="/me/speak-up" className="font-medium underline">
              Speak up
            </Link>{" "}
            instead. It goes to Internal Audit, not HR.
          </li>
        </ul>
      </Card>

      <Card title="Send a message">
        <SendMessageForm />
      </Card>

      <Card title="Read HR's reply">
        <p className="mb-4 text-sm text-zinc-600">Enter the reference and access code you were given when you sent the message.</p>
        <ReadReply />
      </Card>
    </div>
  );
}
