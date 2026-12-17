"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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

function Feedback({ result }: { result: PortalResult }) {
  if (!result) return null;
  return "error" in result
    ? <p role="alert" className="text-sm font-medium text-gap">{result.error}</p>
    : <p role="status" className="text-sm font-medium text-onfile">{result.saved}</p>;
}

export function AddDocument({ tenancyId }: { tenancyId: string }) {
  const [result, save, pending] = useActionState(uploadTenancyDocumentAction, null);
  const [issue, setIssue] = useState("");
  useSavedRecord(result, "#documents");
  return (
    <form action={save} className="mt-4 space-y-3 border-t border-rule pt-4">
      <input type="hidden" name="tenancyId" value={tenancyId} />
      <RecordField label="Add a document" hint={`Up to ${MAX_UPLOAD_TOTAL_LABEL}. The parties on this tenancy can view the file.`}>
        <input type="file" name="file" required className="min-h-11 w-full min-w-0 py-1 text-sm file:me-2 file:rounded file:border file:border-sheet-line file:p-2"
          onChange={(event) => {
            const file = event.target.files?.[0];
            setIssue(file && (!file.size || file.size > MAX_UPLOAD_TOTAL_BYTES) ? `Choose a non-empty file up to ${MAX_UPLOAD_TOTAL_LABEL}.` : "");
          }} />
      </RecordField>
      <Feedback result={issue ? { error: issue } : result} />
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

  useEffect(() => {
    if (action) heading.current?.focus();
    else previous.current?.focus();
  }, [action]);

  const [dismissed, dismiss] = useState<PortalResult>(null);
  const feedback = dismissed === result ? null : result;
  const sent = feedback && "saved" in feedback;
  useSavedRecord(feedback, action === "ASK" ? null : "#renewal");
  return (
    <div className="mt-4 space-y-3 border-t border-rule pt-4">
      <div className="flex flex-wrap gap-2" hidden={!!action && !sent}>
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
      {sent && <Feedback result={result} />}
      {action && !sent && (
        <form action={submit} className="space-y-3">
          <input type="hidden" name="tenancyId" value={tenancyId} />
          <input type="hidden" name="offerId" value={offerId} />
          <input type="hidden" name="action" value={action} />
          <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{choices[action]}</h3>
          {action === "ACCEPT" && <p className="text-sm">Confirming records your acceptance of {terms}. You cannot change this response here.</p>}
          {action === "COUNTER" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <RecordField label="Annual rent (AED)">
                <input type="number" name="annualRent" min="0.01" max="9999999999.99" step="0.01" required value={rent}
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
          {!pending && <Feedback result={feedback} />}
          <div className="flex flex-wrap gap-2">
            <RecordButton type="submit" disabled={pending} className="sm:min-h-11">{pending ? "Saving…" : send[action]}</RecordButton>
            <RecordButton variant="secondary" className="sm:min-h-11" disabled={pending} onClick={() => choose(null)}>Cancel</RecordButton>
          </div>
        </form>
      )}
    </div>
  );
}
