"use client";

import { useActionState, useEffect, useState } from "react";
import { Button, Card, Field, inputClass } from "@/components/ui";
import { RecordButton, RecordField, recordInputClass } from "@/components/record/kit";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/uploadLimits";
import { uploadDocumentWithFeedbackAction } from "../../actions";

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
  allowExtract = false,
  extractDefault = false,
  defaultKind,
  extractLimitMb,
}: {
  scopeType: string;
  scopeId: string;
  back: string;
  allowExtract?: boolean;
  /** When true, the import-only form unconditionally requests extraction. */
  extractDefault?: boolean;
  defaultKind?: string;
  extractLimitMb?: number;
}) {
  const [state, action, pending] = useActionState(uploadDocumentWithFeedbackAction, {});
  useEffect(() => {
    if (state.path) window.location.assign(state.path);
  }, [state.path]);
  const maxBytes = extractLimitMb ? extractLimitMb * 1024 * 1024 : MAX_UPLOAD_BYTES;
  const maxLabel = extractLimitMb ? `${extractLimitMb} MB` : MAX_UPLOAD_LABEL;
  const [sizeError, setSizeError] = useState<string | null>(null);

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setSizeError(
      file && file.size > maxBytes
        ? `${file.name} is larger than ${maxLabel}. Choose a smaller file.`
        : null,
    );
  }

  if (state.path) return <p role="status">Opening document review…</p>;
  const isImport = scopeType === "WORKSPACE" && extractDefault;
  const UploadField = isImport ? RecordField : Field;
  const Submit = isImport ? RecordButton : Button;
  const form = (
    <form action={action} className="flex min-w-0 flex-wrap items-end gap-4 [overflow-wrap:anywhere] [&>label]:min-w-0 [&>label]:max-w-full">
      <input type="hidden" name="scopeType" value={scopeType} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <input type="hidden" name="back" value={back} />
      <UploadField label="File" hint={`Up to ${maxLabel} per file.`}>
        <input type="file" name="file" accept={extractLimitMb ? ".pdf,.jpg,.jpeg,.png,.webp" : undefined} required onChange={onFileChange} className={`block w-full min-w-0 max-w-full text-sm ${isImport ? "file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-md file:border file:border-sheet-line file:bg-white file:px-3 file:text-ink sm:file:min-h-9" : ""}`} />
      </UploadField>
      <UploadField label="Kind">
        <select name="kind" className={`${isImport ? recordInputClass : inputClass} max-w-full`} defaultValue={defaultKind ?? DOCUMENT_KINDS[0]}>
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>{k.replace(/_/g, " ")}</option>
          ))}
        </select>
      </UploadField>
      {extractDefault ? <input type="hidden" name="extract" value="yes" /> : allowExtract && (
        <label className="flex items-center gap-2 pb-2 text-sm text-navy-700">
          <input type="checkbox" name="extract" value="yes" />
          Extract fields for review
        </label>
      )}
      {(sizeError || state.error) && (
        <p role="alert" className={`basis-full text-sm ${isImport ? "text-gap" : "text-red-700"}`}>{sizeError || state.error}</p>
      )}
      <Submit type="submit" variant="secondary" disabled={!!sizeError || pending}>{pending ? "Uploading…" : extractDefault ? "Upload for review" : "Upload"}</Submit>
    </form>
  );
  return scopeType === "WORKSPACE" ? form : <Card className="min-w-0">{form}</Card>;
}
