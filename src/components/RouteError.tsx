"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { RecordButton } from "./record/kit";
import { recordFontVariables } from "@/lib/recordFonts";

export function RouteError({ error, reset }: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // A login redirect or a missing / out-of-scope record belongs to Next.
  if (error.digest?.startsWith("NEXT_NOT_FOUND")) throw error;
  unstable_rethrow(error);
  return <LoadFailure reset={reset} />;
}

function LoadFailure({ reset }: { reset: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  return (
    <section className={`${recordFontVariables} record mx-auto my-8 max-w-lg rounded-md border border-sheet-line bg-white p-5 text-ink sm:p-7`}>
      <h1 ref={heading} tabIndex={-1} className="font-slab text-2xl font-semibold">This page couldn’t load</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        Check your connection and reload the page. If you just submitted a change, check the record before submitting again.
      </p>
      <RecordButton className="mt-5" disabled={pending} aria-busy={pending} onClick={() => start(() => {
        router.refresh();
        reset();
      })}>
        {pending ? "Reloading…" : "Reload page"}
      </RecordButton>
    </section>
  );
}
