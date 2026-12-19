"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RecordButton } from "@/components/record/kit";
import { resendFailedOfferAction } from "../../actions";

type ResendResult = Awaited<ReturnType<typeof resendFailedOfferAction>> | null;

export function ResendProposalForm({ offerId, messageId, email, version }: {
  offerId: string; messageId: string; email: string; version: number;
}) {
  const [checked, setChecked] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [result, setResult] = useState<ResendResult>(null);
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checked || submitted.current) return;
    const data = new FormData(event.currentTarget);
    // Every outcome requires a fresh eligibility check before another send.
    submitted.current = true;
    setPending(true);
    try {
      setResult(await resendFailedOfferAction(data));
    } catch (error) {
      unstable_rethrow(error);
      setResult({ error: "Couldn’t confirm whether the replacement was queued. Check Email attempts before trying again." });
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    if (result?.path) window.location.replace(result.path);
    else if (result?.error) feedback.current?.focus();
  }, [result]);

  if (result?.path) return <p role="status">Replacement queued. Opening receipt…</p>;
  return (
    <form method="post" onSubmit={submit} className="space-y-2">
      <input type="hidden" name="offerId" value={offerId} />
      <input type="hidden" name="messageId" value={messageId} />
      <input type="hidden" name="email" value={email} />
      <p>Resend v{version} to <strong className="text-ink [overflow-wrap:anywhere]">{email}</strong> with a new link.
        The previous link will stop working. The terms stay the same.</p>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-ink">
        <input type="checkbox" name="checked" required checked={checked} disabled={pending || !!result}
          onChange={(event) => setChecked(event.target.checked)} className="size-4 shrink-0 accent-ink" />
        I checked the tenant email address
      </label>
      {result?.error ? (
        <>
          <p ref={feedback} tabIndex={-1} role="alert" className="font-medium text-gap">{result.error}</p>
          <RecordButton variant="secondary" onClick={() => window.location.reload()}>Refresh Terms</RecordButton>
        </>
      ) : (
        <RecordButton type="submit" disabled={!checked || pending} aria-busy={pending}>
          {pending ? "Queuing…" : "Resend proposal"}
        </RecordButton>
      )}
      <p role="status" className="sr-only">{pending && "Queuing the replacement proposal…"}</p>
    </form>
  );
}
