"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { RecordSaving } from "./RecordSubmitButton";

const subscribeToHydration = () => () => {};
type Outcome = "idle" | "saving" | "opening" | { check: string };

/** Keep the draft until the server confirms where to go. A lost response
 * doesn't tell us whether the write committed, so never replay it. */
export function RecordActionForm({ save, children, className, replace = true, checkHref }: {
  save: (data: FormData) => Promise<string>;
  children: ReactNode;
  className?: string;
  replace?: boolean;
  checkHref?: string;
}) {
  const lock = useRef(false);
  const warning = useRef<HTMLDivElement>(null);
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [outcome, setOutcome] = useState<Outcome>("idle");
  const pending = outcome === "saving";

  // A React form action resets uncontrolled fields on completion, even when
  // handling an error. Keep the original inputs and file handles mounted.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || lock.current) return;
    const data = new FormData(event.currentTarget);
    lock.current = true;
    setOutcome("saving");
    try {
      const path = await save(data);
      setOutcome("opening");
      // Revisiting a receipt on the same page only scrolls to its anchor.
      // Fetch the new record even if the URL already names this receipt.
      const target = new URL(path, window.location.href);
      if (target.hash && target.href.split("#")[0] === window.location.href.split("#")[0]) {
        if (replace) window.history.replaceState(window.history.state, "", target.hash);
        else window.history.pushState(window.history.state, "", target.hash);
        window.location.reload();
      } else if (replace) window.location.replace(path);
      else window.location.assign(path);
    } catch (error) {
      unstable_rethrow(error);
      lock.current = false;
      setOutcome({ check: checkHref ?? window.location.href });
    }
  }

  useEffect(() => {
    if (typeof outcome === "object") warning.current?.focus();
  }, [outcome]);

  if (outcome === "opening") return <p role="status" className="text-sm text-onfile">Opening record…</p>;
  return (
    <form method="post" className="min-w-0" onSubmit={submit}>
      <fieldset disabled={!ready || pending} aria-busy={pending} className={`min-w-0 ${className ?? ""}`}>
        <RecordSaving.Provider value={pending}>{children}</RecordSaving.Provider>
      </fieldset>
      {pending && <p role="status" className="sr-only">Waiting for confirmation…</p>}
      {typeof outcome === "object" && (
        <div ref={warning} tabIndex={-1} role="alert"
          className="mt-3 scroll-mt-24 rounded-md border-l-[3px] border-gap bg-gap-tint px-3 pt-3 text-left text-sm text-gap [overflow-wrap:anywhere]">
          <p className="font-semibold">We couldn’t confirm the save.</p>
          <p className="mt-1 text-ink">Your entries are still here. Check for a saved record before submitting again.</p>
          <a href={outcome.check} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4">
            Check records in a new tab
          </a>
        </div>
      )}
    </form>
  );
}
