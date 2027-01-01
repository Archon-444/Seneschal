"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./ui";
import { SubmitButton } from "./SubmitButton";
import { recordButtonClass } from "./record/kit";
import { RecordSubmitButton } from "./record/RecordSubmitButton";
import { useToast } from "./Toast";

/**
 * Confirmation gate for irreversible one-click actions. Wraps an EXISTING
 * server action — the dialog only interposes a confirm step before the same
 * form submit; it never introduces a new mutation path, so evidence/audit
 * writes inside the action are untouched.
 *
 * Built on native <dialog>: showModal() gives us the focus trap, Escape to
 * close, and focus return to the trigger for free. The confirm button reflects
 * the form's pending state via SubmitButton.
 *
 * `look="record"` draws the same dialog in the Record look, for screens that
 * have moved (CLAUDE.md: one register per screen).
 */
export function ConfirmDialog({
  trigger,
  triggerClassName = "",
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "default",
  action,
  hiddenFields,
  successMessage,
  look = "kit",
}: {
  /** Content of the button that opens the dialog. */
  trigger: ReactNode;
  triggerClassName?: string;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  /** The existing server action — submitted unchanged on confirm. */
  action: (formData: FormData) => void | Promise<void>;
  /** Fields the action expects, rendered as hidden inputs. */
  hiddenFields?: Record<string, string>;
  /** Toasted once the action resolves; omit for silent success. */
  successMessage?: string;
  /** The register of the screen the dialog opens on. */
  look?: "kit" | "record";
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();
  const { show } = useToast();
  const record = look === "record";

  const submitting = useRef(false);
  const issue = useRef<HTMLParagraphElement>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  useEffect(() => {
    if (unconfirmed && dialogRef.current?.open) issue.current?.focus();
  }, [unconfirmed]);

  async function confirmAndClose(formData: FormData) {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await action(formData);
    } catch (error) {
      unstable_rethrow(error);
      // The action may have committed. Reopening this dialog must not replay it.
      setUnconfirmed(true);
      if (!dialogRef.current?.open) show({ tone: "error", message: "Couldn’t confirm the change. Reload the page to check the record." });
      return;
    }
    submitting.current = false;
    if (successMessage) show({ tone: "success", message: successMessage });
    dialogRef.current?.close();
  }

  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        onClick={() => dialogRef.current?.showModal()}
      >
        {trigger}
      </button>
      <dialog
        ref={dialogRef}
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        className={
          record
            ? "seneschal-dialog m-auto w-full max-w-sm rounded-md border border-sheet-line bg-white p-6 text-ink shadow-lg"
            : "seneschal-dialog m-auto w-full max-w-sm rounded border border-line bg-white p-6 shadow-lg"
        }
      >
        <h2 id={titleId} className={record ? "font-slab text-[18px] font-semibold text-ink" : "text-[15px] font-semibold text-navy-900"}>
          {title}
        </h2>
        <div id={messageId} className={record ? "mt-2 text-[13.5px] leading-relaxed text-ink-soft" : "mt-2 text-sm text-muted"}>
          {message}
        </div>
        {unconfirmed ? (
          <div className="mt-4">
            <p role="alert" ref={issue} tabIndex={-1} className="text-sm font-medium text-gap">
              We couldn’t confirm the change. Reload the page to check the record before trying again.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" className={recordButtonClass("secondary")} onClick={() => dialogRef.current?.close()}>Close</button>
              <button type="button" className={recordButtonClass()} onClick={() => window.location.reload()}>Reload page</button>
            </div>
          </div>
        ) : (
          <form action={confirmAndClose} className="mt-5 flex flex-wrap justify-end gap-2">
            {hiddenFields && Object.entries(hiddenFields).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <Dismiss record={record} label={cancelLabel} close={() => dialogRef.current?.close()} />
            {record ? (
              <RecordSubmitButton variant={tone === "danger" ? "danger" : "primary"}>{confirmLabel}</RecordSubmitButton>
            ) : (
              <SubmitButton variant={tone === "danger" ? "danger" : "primary"}>{confirmLabel}</SubmitButton>
            )}
          </form>
        )}
      </dialog>
    </>
  );
}

// Dismissing a dialog after submission cannot cancel a request in progress.
function Dismiss({ record, label, close }: { record: boolean; label: string; close: () => void }) {
  const { pending } = useFormStatus();
  if (pending) return <span role="status" className="self-center text-sm text-ink-soft">Waiting for confirmation…</span>;
  return record ? (
    <button type="button" className={recordButtonClass("secondary")} onClick={close}>{label}</button>
  ) : (
    <Button type="button" variant="secondary" onClick={close}>{label}</Button>
  );
}
