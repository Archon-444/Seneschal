"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { APPROVAL_COMMENT_MAX } from "@/lib/approvalLimits";
import { COPY, errorPair, localesFor, type LinkLang, type Pair } from "@/lib/linkCopy";
import { useDecision } from "./useDecision";
import { formatAed } from "@/lib/money";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { decideApprovalAction, type ApprovalDecisionState } from "./actions";
import {
  Bi,
  ButtonLabel,
  ConfirmTerms,
  type DecisionSummary,
  FieldLabel,
  LinkError,
  linkInputClass,
  primaryButtonClass,
  secondaryButtonClass,
  valueLocale,
} from "./parts";

type ApprovalSummary = DecisionSummary & { requester: string };
type Choice = "APPROVED" | "REJECTED";

// A native pre-hydration form POST has Origin: null under no-referrer,
// which Next correctly rejects. Enable decisions only once React can send
// the same-origin action request; never relax the bearer page's headers.
const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function ApprovalForm({ token, lang, summary }: { token: string; lang: LinkLang; summary: ApprovalSummary }) {
  const [state, formAction, pending] = useDecision(
    decideApprovalAction,
    { status: "idle" } as ApprovalDecisionState,
  );
  const [choice, setChoice] = useState<Choice | null>(null);
  const [comments, setComments] = useState({ APPROVED: "", REJECTED: "" });
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const lastChoice = useRef<Choice | null>(null);
  const ready = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
  useEffect(() => {
    if ((state.status === "error" || state.status === "unconfirmed") && choice) form.current?.querySelector<HTMLElement>("#approval-error")?.focus();
    else if (choice) heading.current?.focus();
    else if (lastChoice.current) choices.current?.querySelector<HTMLButtonElement>(`[value="${lastChoice.current}"]`)?.focus();
  }, [choice, state]);

  if (state.status === "done") {
    const decision = state.decision === "APPROVED" ? COPY.approvalDecisionApproved : COPY.approvalDecisionRejected;
    const success = state.decision === "APPROVED" ? COPY.approvedTitle : COPY.rejectedTitle;
    const recorded = new Date(state.recordedAt);
    const shared = (value: string): Pair => ({ en: value, ar: value });
    const details: { label: Pair; value: Pair; localised?: boolean; figure?: boolean }[] = [
      { label: COPY.approvalReceiptUnit, value: shared(summary.unit) },
      { label: COPY.approvalRequester, value: shared(summary.requester) },
      { label: COPY.version, value: shared(`v${summary.version}`) },
      { label: COPY.proposedRent, figure: true, value: { en: formatAed(summary.annualRent, "en"), ar: formatAed(summary.annualRent, "ar") } },
      { label: COPY.approvalReceiptDecision, value: decision, localised: true },
      { label: COPY.receiptRecorded, figure: true, value: { en: formatDubaiDateTime(recorded, "en"), ar: formatDubaiDateTime(recorded, "ar") } },
      ...(state.comment ? [{ label: COPY.receiptNote, value: shared(state.comment) }] : []),
    ];

    function saveReceipt() {
      // Build a plain-text copy in this browser only. No URL, bearer token,
      // contact details or new server request is needed to retain the receipt.
      const body = localesFor(lang).map((locale) => [
        COPY.brand[locale],
        COPY.approvalReceiptTitle[locale],
        ...details.map(({ label, value }) => `${label[locale]}: ${value[locale]}`),
      ].join("\r\n")).join("\r\n\r\n");
      const url = URL.createObjectURL(new Blob(["\uFEFF", body], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `seneschal-owner-sign-off-v${summary.version}.txt`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    return (
      <div className="space-y-4 rounded-md border-[1.5px] border-dashed border-onfile bg-onfile-tint/40 p-4 text-sm">
        <h3 ref={heading} tabIndex={-1} className="text-base font-semibold text-onfile">
          <Bi pair={success} lang={lang} />
        </h3>
        <dl className="grid gap-2">
          {details.map(({ label, value, localised, figure }) => (
            <div key={label.en} className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
              <dt className="text-ink-muted"><Bi pair={label} lang={lang} /></dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words">
                {localised ? <Bi pair={value} lang={lang} /> : <bdi className={figure ? "figure" : undefined}>{value[valueLocale(lang)]}</bdi>}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-ink-soft"><Bi pair={COPY.approvalReceiptKeep} lang={lang} /></p>
        <button type="button" onClick={saveReceipt} className={secondaryButtonClass}>
          <ButtonLabel pair={COPY.approvalSaveReceipt} lang={lang} />
        </button>
      </div>
    );
  }

  if (!choice) {
    return (
      <div className="space-y-4">
        <noscript><Bi pair={COPY.approvalEnableJavaScript} lang={lang} /></noscript>
        <p className="text-sm leading-relaxed text-ink-soft">
          <Bi pair={COPY.approvalDecisionHelp} lang={lang} arClassName="mt-1" />
        </p>
        <div ref={choices} className="space-y-2.5">
          {(["APPROVED", "REJECTED"] as const).map((value) => (
            <button key={value} type="button" value={value} disabled={!ready} className={secondaryButtonClass}
              onClick={() => { lastChoice.current = value; setChoice(value); }}>
              <ButtonLabel pair={value === "APPROVED" ? COPY.approve : COPY.reject} lang={lang} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  const approving = choice === "APPROVED";
  return (
    <form ref={form} action={formAction} className="space-y-4" aria-labelledby="approval-choice" aria-describedby="approval-decision-help">
      <input type="hidden" name="token" value={token} />
      <h3 id="approval-choice" ref={heading} tabIndex={-1} className="scroll-mt-4 font-semibold">
        <Bi pair={approving ? COPY.approve : COPY.reject} lang={lang} />
      </h3>
      <ConfirmTerms summary={summary} lang={lang} />
      <p id="approval-decision-help" className="text-sm leading-relaxed text-ink-soft">
        <Bi pair={COPY.ownerFinal} lang={lang} arClassName="mt-1" />
      </p>
      <div>
        <FieldLabel pair={COPY.noteOptional} lang={lang} htmlFor="approval-comment" />
        <textarea id="approval-comment" name="comment" rows={3} maxLength={APPROVAL_COMMENT_MAX} className={linkInputClass}
          dir="auto" value={comments[choice]} onChange={(event) => setComments({ ...comments, [choice]: event.target.value })} readOnly={pending} />
      </div>
      {!pending && state.status === "unconfirmed" && <LinkError id="approval-error" pair={COPY.decisionUnconfirmed} lang={lang} />}
      {!pending && state.status === "error" && <LinkError id="approval-error" pair={errorPair(state.message)} lang={lang} />}
      <div className="space-y-2.5">
        <p role="status" className="text-sm leading-relaxed text-ink-soft empty:sr-only">
          {pending && <Bi pair={COPY.waitingForDecision} lang={lang} arClassName="mt-1" />}
        </p>
        <button type="submit" aria-busy={pending} aria-describedby={state.status === "unconfirmed" && !pending ? "approval-error" : undefined}
          name="decision" value={choice} disabled={pending} className={primaryButtonClass}>
          <ButtonLabel pair={pending ? COPY.recording : approving ? COPY.confirmApprove : COPY.confirmReject} lang={lang} />
        </button>
        <button type="button" onClick={() => setChoice(null)} disabled={pending} className={secondaryButtonClass}>
          <ButtonLabel pair={COPY.back} lang={lang} />
        </button>
      </div>
    </form>
  );
}
