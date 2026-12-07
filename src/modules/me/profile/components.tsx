"use client";

import { useEffect, useState } from "react";
import { Button, FormError } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { useFormAction } from "@/lib/use-form-action";
import { SignaturePad } from "@/modules/signatures/components/signature-pad";

/** Draw or type a signature and save it to the person's own HR record. */
export function MySignatureForm({ action, hasSignature }: { action: (prev: ActionState, formData: FormData) => Promise<ActionState>; hasSignature: boolean }) {
  const [open, setOpen] = useState(!hasSignature);
  const [signed, setSigned] = useState(false);
  const [state, formAction, pending] = useFormAction(action, {});
  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);

  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        {hasSignature ? "Change signature" : "Add signature"}
      </Button>
    );
  }
  return (
    <form onSubmit={formAction} className="space-y-3">
      <FormError message={state.error} />
      <SignaturePad onChange={setSigned} disabled={pending} />
      {state.fieldErrors?.signature && <p className="text-xs text-red-700">{state.fieldErrors.signature}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending || !signed}>
          {pending ? "Saving…" : "Save signature"}
        </Button>
        {hasSignature && (
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
