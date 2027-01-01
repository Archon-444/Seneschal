"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useEffect, useRef } from "react";
import type { ownerSignOffStatus } from "@/server/services/approvals";
import { RecordButton } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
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
  const feedback = useRef<HTMLParagraphElement>(null);
  const [state, action, pending] = useActionState<OwnerApprovalState, FormData>(async (previous, data) => {
    // A second submission would revoke the link just issued, even if the first
    // response never reached the browser. Recheck the record before reissuing.
    if (previous) return previous;
    try {
      return await requestOwnerApprovalAction(null, data);
    } catch (error) {
      unstable_rethrow(error);
      return { ok: false, error: "Couldn’t confirm whether the approval link was created. Check the owner sign-off status before requesting another link." };
    }
  }, null);
  useEffect(() => {
    if (state) feedback.current?.focus();
  }, [state]);
  const status = state ? (state.ok ? "Pending" : "Unconfirmed") : initialStatus;
  return (
    <div className="mb-4 space-y-2 border-l-2 border-rule py-1 pl-3 text-[13px] text-ink-soft">
      <p role="status" className={status === "Rejected" || status === "Out of date" ? "font-medium text-gap" : "font-medium text-ink"}>
        Owner sign-off · v{version} · {pending ? "Creating approval link…" : status}
      </p>
      <p>{required ? "Required before sending terms, accepting a counter or completing this renewal." : "Optional for this renewal."}{" "}
        {status === "Unavailable" ? "Check the owner contact and case status." :
        status === "Pending" && !state ? "A new request will cancel the previous link." :
        status === "Rejected" ? "Review the owner's response before proceeding." :
        "Applies only to this version and its recorded terms."}</p>
      {contactId && !state && status !== "Unavailable" && status !== "Approved" && (
        <form action={action} aria-busy={pending}>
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
          <p ref={feedback} tabIndex={-1} className="text-onfile">Share this link privately with the recorded owner. It is shown once.</p>
          <code className="figure mt-1 block break-all rounded-md border border-sheet-line bg-desk/50 p-2 text-[11px] text-ink">
            {state.url}
          </code>
        </div>
      )}
      {state && !state.ok && (
        <>
          <p ref={feedback} tabIndex={-1} role="alert" className="text-gap [overflow-wrap:anywhere]">{state.error}</p>
          <RecordButton variant="secondary" onClick={() => window.location.reload()}>Refresh Terms</RecordButton>
        </>
      )}
    </div>
  );
}
