"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { recordButtonClass, type RecordButtonVariant } from "./kit";

/** The Record-look submit button: reflects its form's pending state, like the
 *  operator kit's SubmitButton, without touching the action. */
export function RecordSubmitButton({
  children,
  pendingLabel,
  variant = "primary",
  disabled = false,
}: {
  children: ReactNode;
  pendingLabel?: string;
  disabled?: boolean;
  variant?: Exclude<RecordButtonVariant, "quiet">;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} aria-busy={pending} className={recordButtonClass(variant)}>
      {pending ? (pendingLabel ?? "Working…") : children}
    </button>
  );
}
