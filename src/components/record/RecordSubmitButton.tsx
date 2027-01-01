"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { recordButtonClass, type RecordButtonVariant } from "./kit";

// RecordActionForm preserves uncontrolled fields via onSubmit. Other forms
// use the native React action status.
export const RecordSaving = createContext(false);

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
  variant?: RecordButtonVariant;
}) {
  const form = useFormStatus();
  const pending = useContext(RecordSaving) || form.pending;
  return (
    <button type="submit" disabled={pending || disabled} aria-busy={pending} className={recordButtonClass(variant)}>
      {pending ? (pendingLabel ?? "Working…") : children}
    </button>
  );
}
