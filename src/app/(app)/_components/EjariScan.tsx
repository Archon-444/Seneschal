"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { RecordButton, SheetNote, recordButtonClass } from "@/components/record/kit";
import { scanEjariAction } from "../actions";

const subscribeToHydration = () => () => {};

export function EjariScan({ workspaceId, documentId }: { workspaceId: string; documentId?: string }) {
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || lock.current) return;
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    if (file instanceof File && file.size > 4 * 1024 * 1024) {
      setError("Choose a smaller scan, up to 4 MB.");
      return;
    }
    setError("");
    setPending(true);
    lock.current = true;
    try {
      const result = await scanEjariAction(data);
      if ("path" in result) {
        window.location.assign(result.path);
        return;
      }
      setError(result.error);
    } catch (reason) {
      unstable_rethrow(reason);
      setError("We couldn’t confirm the scan. Check Import tenancies before trying again.");
    }
    lock.current = false;
    setPending(false);
  }

  const form = (
    <form method="post" onSubmit={submit} aria-label="Ejari scan" className="min-w-0 [overflow-wrap:anywhere]">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <SheetNote>
        {documentId ? "Review suggestions for a new tenancy. " : "The certificate will be stored in your workspace vault. "}
        Use a clear, upright scan. Seneschal reads English fields on its own server. Review the suggestions before creating a tenancy.
      </SheetNote>
      <fieldset disabled={pending} className="mt-3 flex min-w-0 flex-wrap items-end gap-3">
        {documentId ? <input type="hidden" name="documentId" value={documentId} /> : (
          <label className="min-w-0 flex-[1_1_16rem] text-[13px] font-medium">
            Ejari certificate <span className="font-normal text-ink-soft">· PDF, JPEG, PNG or WebP · 1–2 pages · up to 4 MB</span>
            <input className="mt-2 block min-h-11 w-full min-w-0 text-sm font-normal file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-md file:border file:border-sheet-line file:bg-white file:px-3 file:text-ink"
              name="file" type="file" required accept="application/pdf,image/png,image/jpeg,image/webp"
              onChange={() => setError("")} />
          </label>
        )}
        <RecordButton type="submit" disabled={!ready} aria-busy={pending} className="max-sm:w-full sm:!min-h-11">
          {pending ? "Reading certificate…" : "Scan Ejari"}
        </RecordButton>
      </fieldset>
      <p role="status" className="sr-only">{pending && "Reading certificate. Please wait."}</p>
      {error && <p role="alert" className="mt-3 text-sm text-gap">{error}{" "}
        <a href="/imports" target="_blank" rel="noopener noreferrer" className={recordButtonClass("quiet")}>Check imports in a new tab</a>
      </p>}
    </form>
  );

  if (documentId) return form;
  return (
    <details className="mb-4 rounded-md border border-sheet-line bg-white px-5 sm:px-6">
      <summary className="min-h-11 cursor-pointer py-3 font-slab text-lg font-semibold">Scan an Ejari certificate</summary>
      <div className="pb-5">{form}</div>
    </details>
  );
}
