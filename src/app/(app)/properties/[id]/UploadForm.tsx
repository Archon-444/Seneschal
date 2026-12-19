"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button, Field, inputClass } from "@/components/ui";
import { RecordButton, RecordField, recordInputClass } from "@/components/record/kit";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/uploadLimits";
import { uploadDocumentWithFeedbackAction } from "../../actions";

const subscribeToHydration = () => () => {};
type UploadState =
  | { status: "idle" | "uploading" | "opening" | "uncertain" }
  | { status: "saved"; documentId: string }
  | { status: "invalid"; message: string };

export const DOCUMENT_KINDS = [
  "TENANCY_CONTRACT",
  "EJARI_CERTIFICATE",
  "CHEQUE_IMAGE",
  "RECEIPT",
  "BANK_CONFIRMATION",
  "INVOICE",
  "QUOTATION",
  "TITLE_DEED",
  "ID_DOCUMENT",
  "NOTICE",
  "OTHER",
];

export function UploadForm({
  scopeType,
  scopeId,
  back,
  uploadedId,
  allowExtract = false,
  extractDefault = false,
  defaultKind,
  extractLimitMb,
}: {
  scopeType: string;
  scopeId: string;
  back: string;
  uploadedId?: string;
  allowExtract?: boolean;
  /** When true, the import-only form unconditionally requests extraction. */
  extractDefault?: boolean;
  defaultKind?: string;
  extractLimitMb?: number;
}) {
  const [state, setState] = useState<UploadState>(uploadedId
    ? { status: "saved", documentId: uploadedId }
    : { status: "idle" });
  const receipt = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!uploadedId || window.location.hash !== "#document-saved") return;
    // The page only supplies an ID from its authorized document list.
    window.history.replaceState(window.history.state, "", back);
    if (document.activeElement === document.body) receipt.current?.focus();
  }, [uploadedId, back]);
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const pending = state.status === "uploading" || state.status === "opening";
  const errorId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const maxBytes = extractLimitMb ? extractLimitMb * 1024 * 1024 : MAX_UPLOAD_BYTES;
  const maxLabel = extractLimitMb ? `${extractLimitMb} MB` : MAX_UPLOAD_LABEL;

  useEffect(() => {
    const input = fileInput.current;
    if (state.status === "invalid" && (document.activeElement === document.body || input?.form?.contains(document.activeElement))) {
      input?.focus();
    }
  }, [state]);

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setState(file && file.size > maxBytes
      ? { status: "invalid", message: `${file.name} is larger than ${maxLabel}. Choose a smaller file.` }
      : { status: "idle" });
  }

  // Native form actions reset file inputs even when the action returns an error.
  // Keep the original selection until we have a confirmed upload.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || pending || state.status === "invalid") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setState({ status: "uploading" });
    try {
      const result = await uploadDocumentWithFeedbackAction({}, data);
      if (result.error) {
        setState({ status: "invalid", message: result.error });
      } else if (result.path) {
        setState({ status: "opening" });
        window.location.assign(result.path);
      } else if (result.documentId) {
        // A streamed refresh can retain the pre-upload list after a lost
        // response. Open a fresh record, keeping the selected tenancy.
        const target = new URL(back, window.location.origin);
        target.searchParams.set("uploaded", result.documentId);
        target.hash = "document-saved";
        setState({ status: "opening" });
        window.location.replace(target);
      } else {
        setState({ status: "uncertain" });
      }
    } catch (error) {
      unstable_rethrow(error);
      setState({ status: "uncertain" });
    }
  }

  const isImport = scopeType === "WORKSPACE" && extractDefault;
  const isProperty = scopeType === "TENANCY" || scopeType === "PROPERTY";
  const record = isImport || isProperty;
  const UploadField = record ? RecordField : Field;
  const Submit = record ? RecordButton : Button;
  return (
    <form method="post" onSubmit={submit} className="flex min-w-0 flex-wrap items-end gap-4 [overflow-wrap:anywhere] [&>label]:min-w-0 [&>label]:max-w-full">
      <input type="hidden" name="scopeType" value={scopeType} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <input type="hidden" name="back" value={back.split("?")[0]} />
      <UploadField label="File" hint={`Up to ${maxLabel} per file.`} className={isProperty ? "w-full sm:w-auto sm:min-w-[16rem]" : undefined}>
        <input ref={fileInput} type="file" name="file" accept={extractLimitMb ? ".pdf,.jpg,.jpeg,.png,.webp" : undefined} required
          disabled={pending} onChange={onFileChange}
          aria-invalid={state.status === "invalid" || undefined}
          aria-describedby={state.status === "invalid" ? errorId : undefined}
          className={`block w-full min-w-0 max-w-full text-sm ${record ? "file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-md file:border file:border-sheet-line file:bg-white file:px-3 file:text-ink sm:file:min-h-9" : ""}`} />
      </UploadField>
      <UploadField label="Kind" className={isProperty ? "w-56" : undefined}>
        <select name="kind" disabled={pending} className={`${record ? recordInputClass : inputClass} max-w-full`} defaultValue={defaultKind ?? DOCUMENT_KINDS[0]}>
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>{(isProperty ? k.toLowerCase() : k).replace(/_/g, " ")}</option>
          ))}
        </select>
      </UploadField>
      {extractDefault ? <input type="hidden" name="extract" value="yes" /> : allowExtract && (
        <label className="flex items-center gap-2 pb-2 text-sm text-navy-700">
          <input type="checkbox" name="extract" value="yes" disabled={pending} />
          Extract fields for review
        </label>
      )}
      <Submit type="submit" variant="secondary" disabled={!ready || state.status === "invalid"} aria-disabled={pending || undefined} aria-busy={pending}>
        {state.status === "opening" ? (isImport ? "Opening review…" : "Opening documents…") : pending ? "Uploading…" : extractDefault ? "Upload for review" : "Upload"}
      </Submit>
      <p role="status" className={state.status === "saved" ? "basis-full text-sm" : "sr-only"}>
        {state.status === "uploading" && "Uploading document…"}
        {state.status === "opening" && (isImport ? "Opening document review…" : "Opening documents…")}
        {state.status === "saved" && (
          <>Document uploaded.{" "}
            <a id="document-saved" ref={receipt} href={`/vault/${state.documentId}`} className="inline-flex min-h-11 scroll-mt-24 items-center font-medium underline underline-offset-4">
              View uploaded document
            </a>
          </>
        )}
      </p>
      {(state.status === "invalid" || state.status === "uncertain") && (
        <div id={errorId} role="alert" className={`basis-full text-sm ${record ? "text-gap" : "text-red-700"}`}>
          {state.status === "invalid" ? state.message : (
            <>
              <p>We couldn’t confirm the upload. Check for the document before trying again.</p>
              <a href={isProperty ? back : isImport ? "/imports" : "/vault"} target="_blank" rel="noopener noreferrer"
                className="inline-flex min-h-11 scroll-mt-24 items-center font-medium underline underline-offset-4">
                {isProperty ? "Check documents" : isImport ? "Check imports" : "Check the document vault"} in a new tab
              </a>
            </>
          )}
        </div>
      )}
    </form>
  );
}
