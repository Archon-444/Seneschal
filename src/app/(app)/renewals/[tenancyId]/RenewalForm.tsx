"use client";

import { useActionState, useEffect, type ReactNode } from "react";

/** Finish the mutation before requesting the next view. A redirect inside the
 * streamed action response can leave the previous form mounted and pending. */
export function RenewalForm({ save, children, className }: {
  save: (data: FormData) => Promise<string>;
  children: ReactNode;
  className?: string;
}) {
  const [saved, submit] = useActionState(
    (previous: string | null, data: FormData) => previous ?? save(data),
    null,
  );
  // Navigate directly to the saved record. The app router can reuse a stale
  // streamed segment even when the server returned the new receipt.
  useEffect(() => {
    if (saved) window.location.replace(saved);
  }, [saved]);

  if (saved) return <p role="status" className="text-sm text-onfile">Saved. Opening receipt…</p>;
  return <form action={submit} className={className}>{children}</form>;
}
