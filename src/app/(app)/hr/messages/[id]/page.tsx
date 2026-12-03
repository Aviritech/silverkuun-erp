import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireModule, requirePermission } from "@/lib/auth/session";
import { dbFailure } from "@/lib/db-errors";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { staffNameLookup } from "@/modules/accounts/queries";
import { replyToSender, setMessageStatus } from "@/modules/hr/anonymous-messages/actions";
import { MESSAGE_CATEGORIES, MESSAGE_STATUSES, type MessageCategory, type MessageStatus } from "@/modules/hr/anonymous-messages/constants";
import { HrReplyForm, StatusForm } from "@/modules/hr/anonymous-messages/forms";
import { hrModule } from "@/modules/hr/module";

type Message = {
  id: string;
  reference: string;
  category: MessageCategory;
  subject: string;
  body: string;
  status: MessageStatus;
  received_on: string;
  resolved_on: string | null;
};

type Reply = { id: string; from_sender: boolean; author_id: string | null; body: string; sent_on: string };

export default async function AnonymousMessagePage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule(hrModule);
  await requirePermission("hr.messages");
  const { id } = await params;
  const supabase = await createClient();
  const [message, replies] = await Promise.all([
    supabase.from("anonymous_messages").select("id, reference, category, subject, body, status, received_on, resolved_on").eq("id", id).maybeSingle(),
    supabase.from("anonymous_message_replies").select("id, from_sender, author_id, body, sent_on").eq("message_id", id).order("seq"),
  ]);
  if (message.error) throw dbFailure(message.error);
  if (replies.error) throw dbFailure(replies.error);
  if (!message.data) notFound();
  const m = message.data as Message;
  const thread = replies.data as Reply[];
  const staffName = await staffNameLookup(thread.map((r) => r.author_id));
  const status = MESSAGE_STATUSES[m.status];

  return (
    <div className="max-w-4xl space-y-6">
      <p className="text-sm">
        <Link href="/hr/messages" className="text-zinc-600 hover:underline">
          ← Anonymous messages
        </Link>
      </p>
      <PageHeader
        title={m.subject}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={status.tone}>{status.label}</Badge>
            <span className="font-mono text-xs">{m.reference}</span>
            <span>
              · {MESSAGE_CATEGORIES[m.category]} · received {formatDate(m.received_on)}
              {m.resolved_on && ` · resolved ${formatDate(m.resolved_on)}`}
            </span>
          </span>
        }
      />

      <Card title="Message">
        <p className="whitespace-pre-wrap text-sm">{m.body}</p>
      </Card>

      <Card title="Conversation">
        {thread.length === 0 ? (
          <p className="mb-4 text-sm text-zinc-500">No replies yet.</p>
        ) : (
          <ul className="mb-4 space-y-2">
            {thread.map((r) => (
              <li key={r.id} className={`max-w-xl rounded-lg px-3 py-2 text-sm ${r.from_sender ? "bg-zinc-100 text-zinc-900" : "ml-auto bg-ink text-white"}`}>
                <p className={`text-xs ${r.from_sender ? "text-zinc-500" : "text-neutral-200"}`}>
                  {r.from_sender ? "Sender" : staffName(r.author_id)} · {formatDate(r.sent_on)}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap">{r.body}</p>
              </li>
            ))}
          </ul>
        )}
        <HrReplyForm action={replyToSender.bind(null, m.id)} />
      </Card>

      <Card title="Status">
        <StatusForm action={setMessageStatus.bind(null, m.id)} current={m.status} />
      </Card>
    </div>
  );
}
