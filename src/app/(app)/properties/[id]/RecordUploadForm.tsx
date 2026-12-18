"use client";

import { useId, useState } from "react";
import { RecordField, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/uploadLimits";
import { uploadDocumentAction } from "../../actions";
import { DOCUMENT_KINDS } from "./UploadForm";

/** The property file's upload form in the Record look. Same action and fields
 *  as UploadForm; the size check runs before the file leaves the browser. */
export function RecordUploadForm({ scopeType, scopeId, back }: { scopeType: string; scopeId: string; back: string }) {
  const errorId = useId();
  const [sizeError, setSizeError] = useState<string | null>(null);

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setSizeError(
      file && file.size > MAX_UPLOAD_BYTES ? `${file.name} is larger than ${MAX_UPLOAD_LABEL}: choose a smaller file.` : null,
    );
  }

  return (
    <form action={uploadDocumentAction} className="flex flex-wrap items-end gap-x-5 gap-y-4">
      <input type="hidden" name="scopeType" value={scopeType} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <input type="hidden" name="back" value={back} />
      <RecordField label="File" hint={`Up to ${MAX_UPLOAD_LABEL} per file.`} className="w-full sm:w-auto sm:min-w-[16rem]">
        <input
          type="file"
          name="file"
          required
          onChange={onFileChange}
          aria-invalid={!!sizeError}
          aria-describedby={sizeError ? errorId : undefined}
          className="block w-full min-w-0 text-[13.5px] text-ink max-sm:file:min-h-11"
        />
      </RecordField>
      <RecordField label="Kind" className="w-56">
        <select name="kind" className={recordInputClass} defaultValue={DOCUMENT_KINDS[0]}>
          {DOCUMENT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kind.replace(/_/g, " ").toLowerCase()}
            </option>
          ))}
        </select>
      </RecordField>
      <RecordSubmitButton variant="secondary" pendingLabel="Uploading…" disabled={!!sizeError}>
        Upload
      </RecordSubmitButton>
      {sizeError && (
        <p id={errorId} role="alert" className="basis-full text-[13px] text-gap [overflow-wrap:anywhere]">
          {sizeError}
        </p>
      )}
    </form>
  );
}
