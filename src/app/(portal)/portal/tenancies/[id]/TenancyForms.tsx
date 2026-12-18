"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { RecordButton, RecordField, recordInputClass } from "@/components/record/kit";
import { MAX_UPLOAD_TOTAL_BYTES, MAX_UPLOAD_TOTAL_LABEL } from "@/lib/uploadLimits";
import { respondToOfferAction, uploadTenancyDocumentAction, type PortalResult } from "./actions";

// The portal reads live, contact-scoped data on every request. Finish the
// mutation before loading the saved record, so a streamed route refresh
// cannot leave a committed response stuck in a pending form.
function useSavedRecord(result: PortalResult, anchor: string | null) {
  useEffect(() => {
    if (!anchor || !result || !("saved" in result)) return;
    window.history.replaceState(window.history.state, "", anchor);
    window.location.reload();
  }, [anchor, result]);
}

function Feedback({ result, focus = false, id }: { result: PortalResult; focus?: boolean; id?: string }) {
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focus) message.current?.focus();
  }, [focus, result]);
  if (!result) return null;
  const error = "error" in result;
  return (
    <p id={id} ref={message} role={error ? "alert" : "status"} tabIndex={-1}
      className={`text-sm font-medium ${error ? "text-gap" : "text-onfile"}`}>
      {error ? result.error : result.saved}
    </p>
  );
}

export function AddDocument({ tenancyId }: { tenancyId: string }) {
  const [result, save, pending] = useActionState(uploadTenancyDocumentAction, null);
  const [issue, setIssue] = useState("");
  const [dismissed, dismiss] = useState<PortalResult>(null);
  const feedback = dismissed === result || pending ? null : result;
  const hint = useId();
  const message = useId();
  useSavedRecord(result, "#documents");
  return (
    <form action={save} aria-busy={pending} className="mt-4 space-y-3 border-t border-rule pt-4">
      <input type="hidden" name="tenancyId" value={tenancyId} />
      <RecordField label="Add a document">
        <input type="file" name="file" required disabled={pending} aria-invalid={!!issue}
          aria-describedby={issue || feedback ? `${hint} ${message}` : hint}
          className="min-h-11 w-full min-w-0 py-1 text-sm file:me-2 file:min-h-11 file:rounded file:border file:border-sheet-line file:p-2"
          onChange={(event) => {
            dismiss(result);
            const file = event.target.files?.[0];
            setIssue(file && (!file.size || file.size > MAX_UPLOAD_TOTAL_BYTES) ? `Choose a non-empty file up to ${MAX_UPLOAD_TOTAL_LABEL}.` : "");
          }} />
      </RecordField>
      <p className="text-[13px] text-ink-soft" id={hint}>Up to {MAX_UPLOAD_TOTAL_LABEL}. The parties on this tenancy can view the file.</p>
      <Feedback id={message} result={issue ? { error: issue } : feedback} focus={!issue && !!feedback && "error" in feedback} />
      <RecordButton type="submit" variant="secondary" className="sm:min-h-11" disabled={pending || !!issue || !!(result && "saved" in result)}>{pending ? "Uploading…" : "Upload document"}</RecordButton>
    </form>
  );
}

const choices = { ACCEPT: "Accept offer", COUNTER: "Propose other terms", ASK: "Ask a question" };
const send = { ACCEPT: "Confirm acceptance", COUNTER: "Send counteroffer", ASK: "Send question" };
type Action = keyof typeof choices;

export function OfferResponse({ tenancyId, offerId, terms }: { tenancyId: string; offerId: string; terms: string }) {
  const [action, choose] = useState<Action | null>(null);
  const [result, submit, pending] = useActionState(respondToOfferAction, null);
  const [rent, setRent] = useState("");
  const [schedule, setSchedule] = useState("");
  const [question, setQuestion] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const [dismissed, dismiss] = useState<PortalResult>(null);
  const feedback = dismissed === result ? null : result;
  const sent = !!feedback && "saved" in feedback;
  useSavedRecord(feedback, action === "ASK" ? null : "#renewal");

  useEffect(() => {
    if (sent) return;
    if (action) heading.current?.focus();
    else previous.current?.focus();
  }, [action, sent]);

  return (
    <div className="mt-4 space-y-3 border-t border-rule pt-4">
      {sent && <Feedback result={result} focus={action === "ASK"} />}
      <div className={action && !sent ? "hidden" : "flex flex-wrap gap-2"}>
        {(Object.keys(choices) as Action[]).map((key) => (
          <RecordButton key={key} variant={key === "ACCEPT" ? "primary" : "secondary"} className="sm:min-h-11"
            disabled={pending || !!(sent && action !== "ASK")} onClick={(event) => {
              previous.current = event.currentTarget;
              dismiss(result);
              if (sent) setQuestion("");
              choose(key);
            }}>{choices[key]}</RecordButton>
        ))}
      </div>
      {action && !sent && (
        <form action={submit} className="space-y-3" aria-busy={pending}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending && !event.nativeEvent.isComposing) {
              event.preventDefault();
              choose(null);
            }
          }}>
          <input type="hidden" name="tenancyId" value={tenancyId} />
          <input type="hidden" name="offerId" value={offerId} />
          <input type="hidden" name="action" value={action} />
          <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{choices[action]}</h3>
          {!pending && <Feedback result={feedback} focus />}
          {action === "ACCEPT" && <p className="text-sm">Confirming records your acceptance of {terms}. You cannot change this response here.</p>}
          {action === "COUNTER" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <RecordField label="Annual rent (AED)">
                <input type="number" inputMode="decimal" name="annualRent" min="0.01" max="9999999999.99" step="0.01" required value={rent}
                  onChange={(e) => setRent(e.target.value)} className={`${recordInputClass} min-h-11`} />
              </RecordField>
              <RecordField label="Payment schedule">
                <input name="paymentSchedule" placeholder="4 cheques" required value={schedule}
                  onChange={(e) => setSchedule(e.target.value)} className={`${recordInputClass} min-h-11`} />
              </RecordField>
            </div>
          )}
          {action === "ASK" && (
            <RecordField label="Your question" hint="Asking a question keeps the proposal open.">
              <textarea name="note" required value={question} onChange={(e) => setQuestion(e.target.value)}
                className={`${recordInputClass} min-h-20 py-2`} />
            </RecordField>
          )}
          <div className="flex flex-wrap gap-2">
            <RecordButton type="submit" disabled={pending} className="sm:min-h-11">{pending ? "Saving…" : send[action]}</RecordButton>
            <RecordButton variant="secondary" className="sm:min-h-11" disabled={pending} onClick={() => choose(null)}>Cancel</RecordButton>
          </div>
        </form>
      )}
    </div>
  );
}
