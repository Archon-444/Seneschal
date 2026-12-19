"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { RecordButton, RecordField, recordInputClass } from "@/components/record/kit";
import { MAX_UPLOAD_TOTAL_BYTES, MAX_UPLOAD_TOTAL_LABEL } from "@/lib/uploadLimits";
import { respondToOfferAction, uploadTenancyDocumentAction, type PortalResult } from "./actions";

const subscribeToHydration = () => () => {};
type Submission = PortalResult | "pending" | { error: string; interrupted: true };

// Native submit handling keeps the selected file and typed terms intact when
// the outcome is unknown. A disconnected client cannot infer a failed write.
function usePortalForm(save: typeof respondToOfferAction, unconfirmed: string) {
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [state, setState] = useState<Submission>(null);
  const pending = state === "pending";
  const result = pending ? null : state;
  const saved = !!result && "saved" in result;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || pending || saved) return;
    const data = new FormData(event.currentTarget);
    setState("pending");
    try {
      const response = await save(null, data);
      setState(response ?? { error: unconfirmed, interrupted: true });
    } catch (error) {
      unstable_rethrow(error);
      setState({ error: unconfirmed, interrupted: true });
    }
  }

  return {
    submit, ready, pending, result, saved,
    interrupted: !!result && "interrupted" in result,
    clear: () => setState(null),
  };
}

function CheckRecord({ tenancyId, section }: { tenancyId: string; section: "documents" | "renewal" }) {
  return (
    <a href={`/portal/tenancies/${encodeURIComponent(tenancyId)}#${section}`} target="_blank" rel="noreferrer"
      className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
      {section === "documents" ? "Check documents" : "Check proposal"} in a new tab
    </a>
  );
}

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
  const { ready, submit, pending, result, saved, interrupted, clear } = usePortalForm(uploadTenancyDocumentAction,
    "We couldn’t confirm the upload. Check the document list before uploading again.");
  const [issue, setIssue] = useState("");
  const hint = useId();
  const message = useId();
  useSavedRecord(result, "#documents");
  return (
    <form onSubmit={submit} className="mt-4 space-y-3 border-t border-rule pt-4">
      <input type="hidden" name="tenancyId" value={tenancyId} />
      <RecordField label="Add a document">
        <input type="file" name="file" required disabled={!ready || pending || saved} aria-invalid={!!issue}
          aria-describedby={issue || result ? `${hint} ${message}` : hint}
          className="min-h-11 w-full min-w-0 py-1 text-sm file:me-2 file:min-h-11 file:rounded file:border file:border-sheet-line file:p-2"
          onChange={(event) => {
            clear();
            const file = event.target.files?.[0];
            setIssue(file && (!file.size || file.size > MAX_UPLOAD_TOTAL_BYTES) ? `Choose a non-empty file up to ${MAX_UPLOAD_TOTAL_LABEL}.` : "");
          }} />
      </RecordField>
      <p className="text-[13px] text-ink-soft" id={hint}>Up to {MAX_UPLOAD_TOTAL_LABEL}. The parties on this tenancy can view the file.</p>
      <Feedback id={message} result={issue ? { error: issue } : result} focus={!issue && !!result && "error" in result} />
      {interrupted && <div><CheckRecord tenancyId={tenancyId} section="documents" /></div>}
      <RecordButton type="submit" variant="secondary" className="sm:min-h-11" disabled={!ready || pending || !!issue || saved} aria-busy={pending}>
        {pending ? "Uploading document…" : saved ? "Opening documents…" : "Upload document"}
      </RecordButton>
      {pending && <p role="status" className="sr-only">Uploading document…</p>}
    </form>
  );
}

const choices = { ACCEPT: "Accept offer", COUNTER: "Propose other terms", ASK: "Ask a question" };
const send = { ACCEPT: "Confirm acceptance", COUNTER: "Send counteroffer", ASK: "Send question" };
const sending = { ACCEPT: "Recording acceptance…", COUNTER: "Sending counteroffer…", ASK: "Sending question…" };
type Action = keyof typeof choices;

export function OfferResponse({ tenancyId, offerId, terms }: { tenancyId: string; offerId: string; terms: string }) {
  const [action, choose] = useState<Action | null>(null);
  const { ready, submit, pending, result, saved: sent, interrupted, clear } = usePortalForm(respondToOfferAction,
    action === "ASK" ? "We couldn’t confirm your question. Check with management before sending it again."
      : "We couldn’t confirm your response. Check the current proposal before responding again.");
  const [rent, setRent] = useState("");
  const [schedule, setSchedule] = useState("");
  const [question, setQuestion] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  useSavedRecord(result, action === "ASK" ? null : "#renewal");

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
            disabled={!ready || pending || (sent && action !== "ASK")} onClick={(event) => {
              previous.current = event.currentTarget;
              clear();
              if (sent) setQuestion("");
              choose(key);
            }}>{choices[key]}</RecordButton>
        ))}
      </div>
      {action && !sent && (
        <form onSubmit={submit} className="space-y-3"
          onChange={() => { if (result && !interrupted) clear(); }}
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
          <Feedback result={result} focus />
          {interrupted && action !== "ASK" && <CheckRecord tenancyId={tenancyId} section="renewal" />}
          {action === "ACCEPT" && <p className="text-sm">Confirming records your acceptance of {terms}. You cannot change this response here.</p>}
          {action === "COUNTER" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <RecordField label="Annual rent (AED)">
                <input type="number" inputMode="decimal" name="annualRent" min="0.01" max="9999999999.99" step="0.01" required value={rent} disabled={pending}
                  onChange={(e) => setRent(e.target.value)} className={`${recordInputClass} min-h-11`} />
              </RecordField>
              <RecordField label="Payment schedule">
                <input name="paymentSchedule" placeholder="4 cheques" required value={schedule} disabled={pending}
                  onChange={(e) => setSchedule(e.target.value)} className={`${recordInputClass} min-h-11`} />
              </RecordField>
            </div>
          )}
          {action === "ASK" && (
            <RecordField label="Your question" hint="Asking a question keeps the proposal open.">
              <textarea name="note" required value={question} disabled={pending} onChange={(e) => setQuestion(e.target.value)}
                className={`${recordInputClass} min-h-20 py-2`} />
            </RecordField>
          )}
          <div className="flex flex-wrap gap-2">
            <RecordButton type="submit" disabled={pending} aria-busy={pending} className="sm:min-h-11">{pending ? sending[action] : send[action]}</RecordButton>
            <RecordButton variant="secondary" className="sm:min-h-11" disabled={pending} onClick={() => choose(null)}>Cancel</RecordButton>
          </div>
          {pending && <p role="status" className="sr-only">{sending[action]}</p>}
        </form>
      )}
    </div>
  );
}
