"use client";

import { useActionState, useEffect, type ReactNode } from "react";

/** Finish the mutation before requesting the next view. A redirect inside the
 * streamed action response can leave the previous form mounted and pending. */
export function RecordActionForm({ save, children, className, replace = true }: {
  save: (data: FormData) => Promise<string>;
  children: ReactNode;
  className?: string;
  replace?: boolean;
}) {
  const [saved, submit] = useActionState(
    (previous: string | null, data: FormData) => previous ?? save(data),
    null,
  );
  // Navigate directly to the saved record. The app router can reuse a stale
  // streamed segment even when the server returned the new receipt.
  useEffect(() => {
    if (!saved) return;
    if (replace) window.location.replace(saved);
    else window.location.assign(saved);
  }, [saved, replace]);

  if (saved) return <p role="status" className="text-sm text-onfile">Opening record…</p>;
  return <form action={submit} className={className}>{children}</form>;
}
