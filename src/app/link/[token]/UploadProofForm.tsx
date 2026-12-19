"use client";

import { startTransition, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { COPY, errorPair, type LinkLang, type Pair } from "@/lib/linkCopy";
import { MAX_FILES_PER_REQUEST, MAX_UPLOAD_TOTAL_BYTES, MAX_UPLOAD_TOTAL_LABEL } from "@/lib/uploadLimits";
import { submitProofAction, type SubmitState } from "./actions";
import { useDecision } from "./useDecision";
import { Bi, ButtonLabel, FieldLabel, LinkError, ReceiptBox, linkInputClass, primaryButtonClass } from "./parts";

const subscribeToHydration = () => () => {};

export function UploadProofForm({ token, lang }: { token: string; lang: LinkLang }) {
  const [state, formAction, pending] = useDecision(submitProofAction, { status: "idle" } as SubmitState);
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [fileIssue, setFileIssue] = useState<Pair | null>(null);
  const receipt = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status === "done") receipt.current?.focus();
    else if (state.status !== "idle") form.current?.querySelector<HTMLElement>("#proof-error")?.focus();
  }, [state]);

  function onFilesChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    setFileIssue(files.length && !total ? errorPair("Choose at least one file.")
      : files.length > MAX_FILES_PER_REQUEST ? errorPair(`Please upload at most ${MAX_FILES_PER_REQUEST} files at a time.`)
      : total > MAX_UPLOAD_TOTAL_BYTES ? COPY.tooLarge(MAX_UPLOAD_TOTAL_LABEL)
      : null);
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || fileIssue || pending) return;
    // React resets uncontrolled inputs after a form action resolves, even
    // when it returns a validation error. Keep the native file selection.
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  if (state.status === "done") {
    const names = state.fileNames ?? [];
    return (
      <ReceiptBox>
        <h2 ref={receipt} tabIndex={-1} className="scroll-mt-4 font-semibold text-onfile">
          <Bi pair={COPY.filesReceived(Math.max(names.length, 1))} lang={lang} />
        </h2>
        {names.length > 0 && (
          <ul className="list-inside list-disc" dir="ltr">
            {names.slice(0, 5).map((n, i) => (
              <li key={i} className="truncate">
                {n}
              </li>
            ))}
            {names.length > 5 && (
              <li>
                <Bi pair={COPY.andMore(names.length - 5)} lang={lang} />
              </li>
            )}
          </ul>
        )}
        <p>
          <Bi pair={COPY.canClose} lang={lang} />
        </p>
      </ReceiptBox>
    );
  }

  const hint = COPY.uploadHint(MAX_FILES_PER_REQUEST, MAX_UPLOAD_TOTAL_LABEL);
  const error = state.status === "unconfirmed" ? COPY.uploadUnconfirmed
    : state.status === "error" ? errorPair(state.message)
    : null;
  return (
    <form ref={form} onSubmit={upload} method="post" encType="multipart/form-data" className="space-y-4">
      <noscript><Bi pair={COPY.uploadEnableJavaScript} lang={lang} /></noscript>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="lang" value={lang} />
      <div>
        <FieldLabel pair={COPY.photoOrDocument} lang={lang} htmlFor="proof-files" />
        <input
          id="proof-files"
          type="file"
          name="files"
          multiple
          required
          accept="image/*,application/pdf"
          onChange={onFilesChange}
          disabled={!ready || pending}
          aria-invalid={!!fileIssue || undefined}
          aria-describedby={fileIssue ? "proof-files-hint proof-files-error" : "proof-files-hint"}
          className="block w-full text-sm text-ink-soft file:me-3 file:min-h-11 file:rounded-md file:border-0 file:bg-ink file:px-4 file:text-sm file:text-white"
        />
        <p id="proof-files-hint" className="mt-1 text-xs text-ink-muted">
          <Bi pair={hint} lang={lang} />
        </p>
        {fileIssue && <LinkError id="proof-files-error" pair={fileIssue} lang={lang} />}
      </div>
      <div>
        <FieldLabel pair={COPY.noteOptional} lang={lang} htmlFor="proof-note" />
        <textarea id="proof-note" name="note" rows={3} dir="auto" readOnly={!ready || pending} className={linkInputClass} />
      </div>
      {!pending && error && <LinkError id="proof-error" pair={error} lang={lang} />}
      <p role="status" className="text-sm leading-relaxed text-ink-soft empty:sr-only">
        {pending && <Bi pair={COPY.uploadWaiting} lang={lang} arClassName="mt-1" />}
      </p>
      <button type="submit" aria-busy={pending} aria-describedby={!pending && error ? "proof-error" : undefined}
        disabled={!ready || pending || !!fileIssue} className={primaryButtonClass}>
        <ButtonLabel pair={pending ? COPY.uploading : COPY.submitProof} lang={lang} />
      </button>
    </form>
  );
}
