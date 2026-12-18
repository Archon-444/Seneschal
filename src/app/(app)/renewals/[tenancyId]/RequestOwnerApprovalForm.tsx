"use client";

import type { ownerSignOffStatus } from "@/server/services/approvals";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { useActionState } from "react";
import { requestOwnerApprovalAction, type OwnerApprovalState } from "./actions";

export function RequestOwnerApprovalForm({
  offerId,
  version,
  initialStatus,
  required,
  contactId,
}: {
  offerId: string;
  version: number;
  required: boolean;
  initialStatus: Awaited<ReturnType<typeof ownerSignOffStatus>>;
  contactId: string | null;
}) {
  const [state, action] = useActionState<OwnerApprovalState, FormData>(
    requestOwnerApprovalAction,
    null,
  );
  // Keep the one-time URL and receipt together until the operator leaves.
  const status = state?.ok ? "Pending" : initialStatus;
  return (
    <div className="mb-4 space-y-2 border-l-2 border-rule py-1 pl-3 text-[13px] text-ink-soft">
      <p role="status" className={status === "Rejected" || status === "Out of date" ? "font-medium text-gap" : "font-medium text-ink"}>
        Owner sign-off · v{version} · {status}
      </p>
      <p>{required ? "Required before sending terms, accepting a counter or completing this renewal." : "Optional for this renewal."}{" "}
        {status === "Unavailable" ? "Check the owner contact and case status." :
        status === "Pending" ? "A new request will cancel the previous link." :
        status === "Rejected" ? "Review the owner's response before proceeding." :
        "Applies only to this version and its recorded terms."}</p>
      {contactId && !state?.ok && status !== "Unavailable" && status !== "Approved" && (
        <form action={action}>
          <input type="hidden" name="offerId" value={offerId} />
          <input type="hidden" name="contactId" value={contactId} />
          {status === "Pending" ? (
            <details>
              <summary className="min-h-11 w-fit cursor-pointer py-3 font-medium text-ink underline underline-offset-2">Replace approval link</summary>
              <p className="mb-2">The owner will need the new link to respond to version {version}.</p>
              <RecordSubmitButton variant="secondary" pendingLabel="Replacing…">Cancel old link and replace</RecordSubmitButton>
            </details>
          ) : (
            <RecordSubmitButton variant="secondary" pendingLabel="Requesting…">Request owner sign-off</RecordSubmitButton>
          )}
        </form>
      )}
      {state?.ok && (
        <div className="max-w-xs text-xs">
          <p className="text-onfile">Share this link privately with the recorded owner. It is shown once.</p>
          <code className="figure mt-1 block break-all rounded-md border border-sheet-line bg-desk/50 p-2 text-[11px] text-ink">
            {state.url}
          </code>
        </div>
      )}
      {state && !state.ok && <p role="alert" className="text-[12px] text-gap">{state.error}</p>}
    </div>
  );
}
