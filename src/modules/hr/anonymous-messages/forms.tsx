"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { Badge, Button, Field, FormError, Input, Select, Textarea } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { formatDate } from "@/lib/format";
import { useFormAction } from "@/lib/use-form-action";
import { lookUpMessage, replyAsSender, sendAnonymousMessage } from "./actions";
import { MESSAGE_CATEGORIES, MESSAGE_STATUSES, type MessageStatus, type SenderThread } from "./constants";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/** The reference and code, shown once after a message is sent. */
function Receipt({ reference, code }: { reference: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
      <p className="font-medium text-ink">Your message has been sent to HR.</p>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-amber-900">Reference</dt>
          <dd className="select-all font-mono text-lg tracking-wider text-ink">{reference}</dd>
        </div>
        <div>
          <dt className="text-xs text-amber-900">Access code</dt>
          <dd className="select-all font-mono text-lg tracking-wider text-ink">{code}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(`Reference: ${reference}\nAccess code: ${code}`);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy both"}
        </Button>
        <span className="text-sm text-amber-900">
          Write these down to read HR&apos;s reply. They are shown only once and can&apos;t be recovered.
        </span>
      </div>
    </div>
  );
}

export function SendMessageForm() {
  const [state, formAction, pending] = useFormAction(sendAnonymousMessage, {});
  const e = state.fieldErrors ?? {};
  if (state.ok && state.message && state.secret) return <Receipt reference={state.message} code={state.secret} />;
  return (
    <form onSubmit={formAction} className="space-y-4">
      <FormError message={state.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What is it about?" error={e.category}>
          <Select name="category" defaultValue="" required>
            <option value="">Choose</option>
            {Object.entries(MESSAGE_CATEGORIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subject" error={e.subject}>
          <Input name="subject" maxLength={200} required />
        </Field>
      </div>
      <Field label="Message" error={e.body} hint="Leave out anything that would identify you if you want to stay anonymous.">
        <Textarea name="body" rows={6} maxLength={4000} required />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? "Sending…" : "Send anonymously"}
      </Button>
    </form>
  );
}

/** Opens a sent message. The reference and code live only in this component's state, never in the URL. */
export function ReadReply() {
  const [reference, setReference] = useState("");
  const [code, setCode] = useState("");
  const [found, setFound] = useState<SenderThread | null>(null);
  const [error, setError] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const reply = useRef<HTMLTextAreaElement>(null);

  function look(event?: FormEvent) {
    event?.preventDefault();
    setError(undefined);
    setErrors({});
    start(async () => {
      const result = await lookUpMessage(reference, code);
      setError(result.error);
      setErrors(result.fieldErrors ?? {});
      setFound(result.thread ?? null);
    });
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const body = reply.current?.value ?? "";
    setError(undefined);
    setErrors({});
    start(async () => {
      const result = await replyAsSender(reference, code, body);
      if (result.error || result.fieldErrors) {
        setError(result.error);
        setErrors(result.fieldErrors ?? {});
        return;
      }
      if (reply.current) reply.current.value = "";
      const refreshed = await lookUpMessage(reference, code);
      if (refreshed.thread) setFound(refreshed.thread);
    });
  }

  if (!found) {
    return (
      <form onSubmit={look} className="space-y-4" autoComplete="off">
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Reference" error={errors.reference}>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="HR-1A2B3C4D" required />
          </Field>
          <Field label="Access code" error={errors.code}>
            <Input type="password" value={code} onChange={(e) => setCode(e.target.value)} placeholder="1A2B-3C4D-5E6F" autoComplete="off" required />
          </Field>
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Looking…" : "Open my message"}
        </Button>
      </form>
    );
  }

  const status = MESSAGE_STATUSES[found.status];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium text-ink">{found.subject}</p>
          <p className="text-sm text-zinc-600">
            <span className="font-mono">{found.reference}</span> · sent {formatDate(found.received_on)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Badge tone={status.tone}>{status.senderLabel}</Badge>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setFound(null);
              setReference("");
              setCode("");
            }}
          >
            Close
          </Button>
        </div>
      </div>
      <p className="whitespace-pre-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm">{found.body}</p>
      <div className="space-y-2">
        <p className="text-sm font-medium text-zinc-800">Replies</p>
        {found.replies.length === 0 ? (
          <p className="text-sm text-zinc-500">No reply yet.</p>
        ) : (
          <ul className="space-y-2">
            {found.replies.map((m, i) => (
              <li key={i} className={`max-w-xl rounded-lg px-3 py-2 text-sm ${m.from_sender ? "ml-auto bg-ink text-white" : "bg-zinc-100 text-zinc-900"}`}>
                <p className={`text-xs ${m.from_sender ? "text-neutral-200" : "text-zinc-500"}`}>
                  {m.from_sender ? "You" : "HR"} · {formatDate(m.sent_on)}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <form onSubmit={send} className="space-y-2">
        <FormError message={error} />
        <Field label="Reply to HR" error={errors.body}>
          <Textarea ref={reply} rows={3} maxLength={4000} required />
        </Field>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send reply"}
        </Button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// HR
// ---------------------------------------------------------------------------

export function HrReplyForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useFormAction(action, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} onSubmit={formAction} className="space-y-2">
      <FormError message={state.error} />
      <Field
        label="Reply"
        error={state.fieldErrors?.body}
        hint="The sender reads it when they open the message with their reference and code. They aren't notified."
      >
        <Textarea name="body" rows={3} maxLength={4000} required />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? "Sending…" : "Send reply"}
      </Button>
    </form>
  );
}

export function StatusForm({ action, current }: { action: Action; current: MessageStatus }) {
  const [state, formAction, pending] = useFormAction(action, {});
  return (
    <form onSubmit={formAction} className="space-y-2">
      <FormError message={state.error} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Field label="Status" error={state.fieldErrors?.status}>
            <Select name="status" defaultValue={current}>
              {Object.entries(MESSAGE_STATUSES).map(([value, s]) => (
                <option key={value} value={value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {state.ok && state.message && <span className="text-sm text-emerald-700">{state.message}</span>}
      </div>
    </form>
  );
}
