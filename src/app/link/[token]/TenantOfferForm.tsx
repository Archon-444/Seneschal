"use client";

import { startTransition, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { COPY, errorPair, type LinkLang } from "@/lib/linkCopy";
import { useDecision } from "./useDecision";
import { formatAed } from "@/lib/money";
import { counterRentInput, validCounterRent } from "@/lib/tenantCounterRent";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { respondToOfferAction, type OfferResponseState } from "./actions";
import {
  Bi, ButtonLabel, ConfirmTerms, FieldLabel, LinkError, ReceiptBox, ReceiptRow,
  linkInputClass, primaryButtonClass, secondaryButtonClass, valueLocale, type DecisionSummary,
} from "./parts";

type Answer = "ACCEPT" | "COUNTER" | "ASK";
const labels = { ACCEPT: COPY.accept, COUNTER: COPY.counter, ASK: COPY.ask };
const help = { ACCEPT: COPY.accepting, COUNTER: COPY.countering, ASK: COPY.asking };
const submit = { ACCEPT: COPY.confirmAccept, COUNTER: COPY.sendCounter, ASK: COPY.sendQuestion };
const subscribeToHydration = () => () => {};

export function TenantOfferForm({ token, lang, summary }: { token: string; lang: LinkLang; summary: DecisionSummary }) {
  const [state, formAction, pending] = useDecision(respondToOfferAction, { status: "idle" } as OfferResponseState);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [rent, setRent] = useState("");
  const [schedule, setSchedule] = useState("");
  const [question, setQuestion] = useState("");
  const [counterNote, setCounterNote] = useState("");
  const [optIn, setOptIn] = useState(false);
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const lastChoice = useRef<Answer | null>(null);
  const choices = useRef<HTMLDivElement>(null);
  const loc = valueLocale(lang);

  useEffect(() => {
    // Return to the field that needs correction. For link-level failures
    // the message itself is the useful destination.
    const issue = form.current?.querySelector<HTMLElement>('[aria-invalid="true"], #offer-error');
    if (issue) issue.focus();
    else if (answer) heading.current?.focus();
    else if (lastChoice.current) choices.current?.querySelector<HTMLButtonElement>(`[value="${lastChoice.current}"]`)?.focus();
  }, [answer, state]);

  if (state.status === "done") {
    const title =
      state.action === "ACCEPT" ? COPY.acceptedTitle : state.action === "COUNTER" ? COPY.counteredTitle : COPY.askedTitle;
    const recordedAnswer =
      state.action === "ACCEPT" ? COPY.answerAccepted : state.action === "COUNTER" ? COPY.answerCountered : COPY.answerAsked;
    return (
      <ReceiptBox>
        <h3 ref={heading} tabIndex={-1} className="text-base font-semibold text-onfile">
          <Bi pair={title} lang={lang} />
        </h3>
        <div className="space-y-2">
          <ReceiptRow label={COPY.approvalReceiptUnit} lang={lang}><bdi>{summary.unit}</bdi></ReceiptRow>
          <ReceiptRow label={COPY.receiptAnswer} lang={lang}><Bi pair={recordedAnswer} lang={lang} /></ReceiptRow>
          <ReceiptRow label={COPY.receiptOffer} lang={lang}><bdi className="figure">v{summary.version}</bdi></ReceiptRow>
          <ReceiptRow label={COPY.receiptRecorded} lang={lang}>
            <bdi className="figure">{formatDubaiDateTime(new Date(state.recordedAt), loc)}</bdi>
          </ReceiptRow>
          {state.action === "ACCEPT" && (
            <ReceiptRow label={COPY.proposedRent} lang={lang}><bdi className="figure">{formatAed(summary.annualRent, loc)}</bdi></ReceiptRow>
          )}
          {state.action === "COUNTER" && state.annualRent != null && (
            <ReceiptRow label={COPY.receiptProposed} lang={lang}>
              <bdi className="figure">{formatAed(state.annualRent, loc)}</bdi>
              {state.paymentSchedule && <> · <bdi>{state.paymentSchedule}</bdi></>}
            </ReceiptRow>
          )}
          {state.note && (
            <ReceiptRow label={state.action === "ASK" ? COPY.yourQuestion : COPY.receiptNote} lang={lang}>
              <bdi className="whitespace-pre-wrap">{state.note}</bdi>
            </ReceiptRow>
          )}
        </div>
        <p><Bi pair={state.action === "ACCEPT" ? COPY.afterAccept : COPY.afterOther} lang={lang} /></p>
        <p className="text-ink-muted"><Bi pair={COPY.receiptKeep} lang={lang} /></p>
      </ReceiptBox>
    );
  }

  if (!answer) {
    return (
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-ink-soft">
          <Bi pair={COPY.offerIntro(summary.unit)} lang={lang} arClassName="mt-1" />
        </p>
        <p className="text-sm leading-relaxed"><Bi pair={COPY.checkTerms} lang={lang} arClassName="mt-1" /></p>
        <noscript><Bi pair={COPY.enableReply} lang={lang} /></noscript>
        <div ref={choices} className="space-y-2.5">
          {(["ACCEPT", "COUNTER", "ASK"] as const).map((value) => (
            <button key={value} type="button" value={value} disabled={!ready} className={secondaryButtonClass}
              onClick={() => { lastChoice.current = value; setAnswer(value); }}>
              <ButtonLabel pair={labels[value]} lang={lang} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  function respond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !ready) return;
    // Keep the optional consent box in sync with the draft after an interruption.
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  const responseError = !pending && state.status === "error" && state.action === answer ? state.message : null;
  const needsQuestion = responseError === COPY.questionRequired.en && !question.trim();
  const needsRent = responseError === COPY.counterRentInvalid.en && !validCounterRent(rent);
  const formError = responseError === COPY.questionRequired.en || responseError === COPY.counterRentInvalid.en ? null : responseError;
  return (
    <form ref={form} method="post" onSubmit={respond} className="space-y-4"
      aria-labelledby="offer-choice" aria-describedby="offer-help">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="lang" value={lang} />
      <input type="hidden" name="action" value={answer} />
      <h3 id="offer-choice" ref={heading} tabIndex={-1} className="scroll-mt-4 font-semibold"><Bi pair={labels[answer]} lang={lang} /></h3>
      {answer === "ACCEPT" && <ConfirmTerms summary={summary} lang={lang} />}
      <p id="offer-help" className="text-sm leading-relaxed text-ink-soft"><Bi pair={help[answer]} lang={lang} arClassName="mt-1" /></p>
      {answer === "COUNTER" && (
        <>
          <div>
            <FieldLabel pair={COPY.counterRent} lang={lang} htmlFor="offer-rent" />
            <input id="offer-rent" name="annualRent" {...counterRentInput}
              aria-invalid={needsRent || undefined} aria-describedby={needsRent ? "offer-error" : undefined}
              value={rent} onChange={(event) => setRent(event.target.value)} readOnly={pending} className={`${linkInputClass} figure`} />
            {needsRent && <LinkError id="offer-error" pair={COPY.counterRentInvalid} lang={lang} />}
          </div>
          <div>
            <FieldLabel pair={COPY.paymentSchedule} lang={lang} htmlFor="offer-schedule" />
            <input id="offer-schedule" name="paymentSchedule" required dir="auto" pattern=".*\S.*"
              value={schedule} onChange={(event) => setSchedule(event.target.value)} readOnly={pending}
              placeholder={lang === "ar" ? COPY.paymentPlaceholder.ar : COPY.paymentPlaceholder.en}
              className={linkInputClass} />
          </div>
        </>
      )}
      {answer !== "ACCEPT" && (
        <div>
          <FieldLabel pair={answer === "ASK" ? COPY.yourQuestion : COPY.noteOptional} lang={lang} htmlFor="offer-note" />
          <textarea id="offer-note" name="note" rows={3} required={answer === "ASK"} dir="auto" className={linkInputClass}
            aria-invalid={needsQuestion || undefined} aria-describedby={needsQuestion ? "offer-error" : undefined}
            value={answer === "ASK" ? question : counterNote} readOnly={pending}
            onChange={(event) => (answer === "ASK" ? setQuestion : setCounterNote)(event.target.value)} />
          {needsQuestion && <LinkError id="offer-error" pair={COPY.questionRequired} lang={lang} />}
        </div>
      )}
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-ink-soft">
        <input type="checkbox" name="optIn" className="mt-0.5 size-5 shrink-0 accent-ink" disabled={pending}
          checked={optIn} onChange={(event) => setOptIn(event.target.checked)} />
        <span><Bi pair={COPY.whatsappOptIn} lang={lang} /></span>
      </label>
      {!pending && state.status === "unconfirmed" && <LinkError id="offer-error" pair={COPY.decisionUnconfirmed} lang={lang} />}
      {formError && <LinkError id="offer-error" pair={errorPair(formError)} lang={lang} />}
      <div className="space-y-2.5">
        <p role="status" className="text-sm leading-relaxed text-ink-soft empty:sr-only">
          {pending && <Bi pair={COPY.waitingForDecision} lang={lang} arClassName="mt-1" />}
        </p>
        <button type="submit" aria-busy={pending} aria-describedby={state.status === "unconfirmed" && !pending ? "offer-error" : undefined}
          disabled={pending} className={primaryButtonClass}>
          <ButtonLabel pair={pending ? COPY.sending : submit[answer]} lang={lang} />
        </button>
        <button type="button" onClick={() => setAnswer(null)} disabled={pending} className={secondaryButtonClass}>
          <ButtonLabel pair={COPY.back} lang={lang} />
        </button>
      </div>
    </form>
  );
}
