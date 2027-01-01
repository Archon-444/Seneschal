"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { RecordButton, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { commitReviewedExtractionAction, rejectExtractionFormAction } from "./actions";

const subscribe = () => () => {};

export function ExtractionReviewForm({ jobId, children, sample }: {
  jobId: string;
  children: ReactNode;
  sample?: boolean;
}) {
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [pending, setPending] = useState<"reject" | "commit" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const warning = useRef<HTMLDivElement>(null);
  const locked = useRef(false);

  useEffect(() => {
    if (error) warning.current?.focus();
  }, [error]);

  // Submit explicitly so React never resets the reviewer's corrections on a conflict.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || locked.current) return;
    const reject = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "reject";
    const data = reject ? new FormData() : new FormData(event.currentTarget);
    data.set("jobId", jobId);
    locked.current = true;
    setError(null);
    setPending(reject ? "reject" : "commit");
    try {
      if (reject) await rejectExtractionFormAction(data);
      else {
        const state = await commitReviewedExtractionAction(null, data);
        if (state?.error) setError(state.error);
      }
    } catch (reason) {
      unstable_rethrow(reason);
      setError("We couldn’t confirm the result. Check the import history before trying again.");
    } finally {
      locked.current = false;
      setPending(null);
    }
  }

  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={!ready || pending !== null} className="min-w-0 space-y-4" aria-busy={pending !== null}>
        {children}
        <Sheet label="Confirm review">
          <SheetHeading>Confirm review</SheetHeading>
          <SheetNote>
            {sample && "This sample will create real workspace records. "}
            Confirm to save the parties, property, tenancy, payments and deadlines together. You can roll back the import from the batch.
          </SheetNote>
          <div className="mt-4 flex flex-wrap gap-3">
            <RecordButton type="submit" value="commit">
              {pending === "commit" ? "Writing records…" : "Confirm & create tenancy"}
            </RecordButton>
            <RecordButton type="submit" value="reject" formNoValidate variant="danger">
              {pending === "reject" ? "Rejecting…" : "Reject extraction"}
            </RecordButton>
          </div>
        </Sheet>
      </fieldset>
      {pending && <p role="status" className="sr-only">{pending === "commit" ? "Writing records…" : "Rejecting…"}</p>}
      {error && (
        <div role="alert" tabIndex={-1} ref={warning}
          className="mt-3 scroll-mt-24 rounded-md border-l-[3px] border-gap bg-gap-tint px-4 pt-3 text-sm text-gap [overflow-wrap:anywhere]">
          <p className="font-semibold">{error}</p>
          <a href="/imports" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-ink underline underline-offset-4">
            Check imports in a new tab
          </a>
        </div>
      )}
    </form>
  );
}
