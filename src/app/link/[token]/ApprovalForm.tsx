"use client";

import { useActionState, useEffect, useRef, useSyncExternalStore } from "react";
import { APPROVAL_COMMENT_MAX } from "@/lib/approvalLimits";
import { COPY, errorPair, localesFor, type LinkLang, type Pair } from "@/lib/linkCopy";
import { formatAed } from "@/lib/money";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { decideApprovalAction, type ApprovalDecisionState } from "./actions";
import {
  Bi,
  ButtonLabel,
  FieldLabel,
  LinkError,
  linkInputClass,
  primaryButtonClass,
  secondaryButtonClass,
  valueLocale,
} from "./parts";

type ApprovalSummary = { unit: string; requester: string; version: number; annualRent: number };

// A native pre-hydration form POST has Origin: null under no-referrer,
// which Next correctly rejects. Enable decisions only once React can send
// the same-origin action request; never relax the bearer page's headers.
const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function ApprovalForm({ token, lang, summary }: { token: string; lang: LinkLang; summary: ApprovalSummary }) {
  const [state, formAction, pending] = useActionState(
    decideApprovalAction,
    { status: "idle" } as ApprovalDecisionState,
  );
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  const ready = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
  useEffect(() => {
    if (state.status === "done") receiptHeading.current?.focus();
  }, [state.status]);

  if (state.status === "done") {
    const decision = state.decision === "APPROVED" ? COPY.approvalDecisionApproved : COPY.approvalDecisionRejected;
    const success = state.decision === "APPROVED" ? COPY.approvedTitle : COPY.rejectedTitle;
    const recorded = new Date(state.recordedAt);
    const shared = (value: string): Pair => ({ en: value, ar: value });
    const details: { label: Pair; value: Pair; localised?: boolean }[] = [
      { label: COPY.approvalReceiptUnit, value: shared(summary.unit) },
      { label: COPY.approvalRequester, value: shared(summary.requester) },
      { label: COPY.version, value: shared(`v${summary.version}`) },
      { label: COPY.proposedRent, value: { en: formatAed(summary.annualRent, "en"), ar: formatAed(summary.annualRent, "ar") } },
      { label: COPY.approvalReceiptDecision, value: decision, localised: true },
      { label: COPY.receiptRecorded, value: { en: formatDubaiDateTime(recorded, "en"), ar: formatDubaiDateTime(recorded, "ar") } },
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
        <h3 ref={receiptHeading} tabIndex={-1} className="text-base font-semibold text-onfile">
          <Bi pair={success} lang={lang} />
        </h3>
        <dl className="grid gap-2">
          {details.map(({ label, value, localised }) => (
            <div key={label.en} className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
              <dt className="text-ink-muted"><Bi pair={label} lang={lang} /></dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words">
                {localised ? <Bi pair={value} lang={lang} /> : <bdi>{value[valueLocale(lang)]}</bdi>}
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

  return (
    <form action={formAction} className="space-y-4" aria-describedby="approval-decision-help" aria-busy={!ready || pending}>
      <input type="hidden" name="token" value={token} />
      <noscript><Bi pair={COPY.approvalEnableJavaScript} lang={lang} /></noscript>
      <p id="approval-decision-help" className="text-sm leading-relaxed text-ink-soft">
        <Bi pair={COPY.approvalDecisionHelp} lang={lang} arClassName="mt-1" />
      </p>
      <div>
        <FieldLabel pair={COPY.noteOptional} lang={lang} htmlFor="approval-comment" />
        <textarea id="approval-comment" name="comment" rows={3} maxLength={APPROVAL_COMMENT_MAX} className={linkInputClass} dir="auto" />
      </div>
      {state.status === "error" && <LinkError pair={errorPair(state.message)} lang={lang} />}
      <div className="space-y-2.5">
        <button type="submit" name="decision" value="APPROVED" disabled={!ready || pending} className={primaryButtonClass}>
          <ButtonLabel pair={pending ? COPY.recording : COPY.approve} lang={lang} />
        </button>
        <button type="submit" name="decision" value="REJECTED" disabled={!ready || pending} className={secondaryButtonClass}>
          <ButtonLabel pair={COPY.reject} lang={lang} />
        </button>
      </div>
    </form>
  );
}
