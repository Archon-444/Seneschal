"use client";

import { useActionState, useEffect, useState } from "react";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { resendFailedOfferAction } from "../../actions";

export function ResendProposalForm({ offerId, messageId, email, version }: {
  offerId: string; messageId: string; email: string; version: number;
}) {
  const [checked, setChecked] = useState(false);
  const [result, submit, pending] = useActionState(
    (_previous: Awaited<ReturnType<typeof resendFailedOfferAction>> | null, data: FormData) =>
      resendFailedOfferAction(data),
    null,
  );
  useEffect(() => {
    if (result?.path) window.location.replace(result.path);
  }, [result]);

  if (result?.path) return <p role="status">Replacement queued. Opening receipt…</p>;
  return (
    <form action={submit} className="space-y-2">
      <input type="hidden" name="offerId" value={offerId} />
      <input type="hidden" name="messageId" value={messageId} />
      <input type="hidden" name="email" value={email} />
      <p>Resend v{version} to <strong className="text-ink [overflow-wrap:anywhere]">{email}</strong> with a new link.
        The previous link will stop working. The terms stay the same.</p>
      {result?.error ? (
        <p role="alert">{result.error}{" "}
          <button type="button" className="min-h-11 font-semibold underline" onClick={() => window.location.reload()}>Refresh Terms</button>
        </p>
      ) : (
        <>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-ink">
            <input type="checkbox" name="checked" required checked={checked} disabled={pending}
              onChange={(event) => setChecked(event.target.checked)} className="size-4 shrink-0 accent-ink" />
            I checked the tenant email address
          </label>
          <RecordSubmitButton disabled={!checked} pendingLabel="Queuing…">Resend proposal</RecordSubmitButton>
        </>
      )}
    </form>
  );
}
