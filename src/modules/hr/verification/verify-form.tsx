"use client";

import { useActionState } from "react";
import { Badge, Button, Field, FormError, Input } from "@/components/ui";
import { verifyStaff } from "./actions";
import type { VerifyResult } from "./types";

function Result({ result }: { result: VerifyResult }) {
  if (result.outcome === "found") {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-5" role="status">
        <div className="flex items-center gap-2">
          <Badge tone="green">Verified</Badge>
          <span className="text-sm font-medium text-emerald-900">This person works for Silverkuun.</span>
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-zinc-500">Name</dt>
          <dd className="font-medium text-ink">{result.fullName}</dd>
          <dt className="text-zinc-500">Job title</dt>
          <dd>{result.jobTitle}</dd>
          <dt className="text-zinc-500">Department</dt>
          <dd>{result.department}</dd>
          <dt className="text-zinc-500">Branch</dt>
          <dd>{result.branch}</dd>
          {result.maskedEmail && (
            <>
              <dt className="text-zinc-500">Work email</dt>
              <dd className="font-mono text-xs">{result.maskedEmail}</dd>
            </>
          )}
          {result.maskedPhone && (
            <>
              <dt className="text-zinc-500">Phone</dt>
              <dd className="font-mono text-xs">{result.maskedPhone}</dd>
            </>
          )}
        </dl>
      </div>
    );
  }
  if (result.outcome === "former") {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50/60 p-5" role="status">
        <Badge tone="red">Not current staff</Badge>
        <p className="mt-2 text-sm text-zinc-800">
          {result.fullName} used to work for Silverkuun but no longer does. Don&apos;t deal with them on our behalf.
        </p>
      </div>
    );
  }
  if (result.outcome === "ambiguous") {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-5" role="status">
        <Badge tone="amber">More than one match</Badge>
        <p className="mt-2 text-sm text-zinc-800">
          We found a match, but more than one person has that name. Search again with their work email address or phone number.
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-5" role="status">
      <Badge>No match</Badge>
      <p className="mt-2 text-sm text-zinc-800">
        We couldn&apos;t find anyone with exactly those details. Check the spelling, or try their work email or phone number. If you
        still can&apos;t find them, be careful: they may not work for Silverkuun.
      </p>
    </div>
  );
}

export function VerifyForm() {
  const [state, formAction, pending] = useActionState(verifyStaff, {});
  return (
    <div className="space-y-5">
      <form action={formAction} className="space-y-4">
        <Field label="Work email, phone number or full name" hint="Exact details only: part of a name or email won't match.">
          <Input
            name="query"
            required
            maxLength={200}
            defaultValue={state.query}
            placeholder="e.g. jane.doe@silverkuun.com"
            autoComplete="off"
          />
        </Field>
        <FormError message={state.error} />
        <Button type="submit" disabled={pending}>
          {pending ? "Checking…" : "Check"}
        </Button>
      </form>
      {state.result && <Result result={state.result} />}
    </div>
  );
}
