"use client";

import { useActionState } from "react";
import { requestOwnerApprovalAction, type OwnerApprovalState } from "./actions";

export function RequestOwnerApprovalForm({
  offerId,
  tenancyId,
  contactId,
}: {
  offerId: string;
  tenancyId: string;
  contactId: string;
}) {
  const [state, action, pending] = useActionState<OwnerApprovalState, FormData>(
    requestOwnerApprovalAction,
    null,
  );
  return (
    <div className="space-y-1">
      <form action={action}>
        <input type="hidden" name="offerId" value={offerId} />
        <input type="hidden" name="tenancyId" value={tenancyId} />
        <input type="hidden" name="contactId" value={contactId} />
        <button
          type="submit"
          disabled={pending}
          className="text-[12.5px] text-ink-soft underline underline-offset-2 hover:text-ink disabled:opacity-50"
        >
          {pending ? "Requesting…" : "Request owner sign-off"}
        </button>
      </form>
      {state?.ok && (
        <div className="max-w-xs text-xs">
          <p className="text-onfile">Share this one-time link. It is shown once:</p>
          <code className="figure mt-1 block break-all rounded-md border border-sheet-line bg-desk/50 p-2 text-[11px] text-ink">
            {state.url}
          </code>
        </div>
      )}
      {state && !state.ok && <p className="text-[12px] text-gap">{state.error}</p>}
    </div>
  );
}
