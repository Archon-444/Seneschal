"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { RecordButton } from "@/components/record/kit";
import { updateNotificationPrefsAction } from "./actions";

const subscribeToHydration = () => () => {};
const messages = {
  idle: "",
  dirty: "Unsaved changes",
  saving: "Saving preferences…",
  saved: "Notification preferences saved.",
  failed: "Couldn’t confirm the save. Check your selections and try again.",
};

export function PreferencesForm({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [status, setStatus] = useState<keyof typeof messages>("idle");
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const pending = status === "saving";

  // Keep the current selections in the form, including after an interrupted save.
  // Capture the values before disabling the fieldset.
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || pending) return;
    const data = new FormData(event.currentTarget);
    setStatus("saving");
    try {
      await updateNotificationPrefsAction(data);
      setStatus("saved");
      // Refresh the history entry separately so Back shows the saved choices.
      router.refresh();
    } catch (error) {
      unstable_rethrow(error);
      setStatus("failed");
    }
  }

  return (
    <form onSubmit={save} onChange={() => setStatus("dirty")}>
      <fieldset className="min-w-0" disabled={!ready || pending}>
        <legend className="sr-only">Notification preferences</legend>
        {children}
      </fieldset>
      <div className="mt-4">
        <RecordButton type="submit" disabled={!ready} aria-disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : "Save preferences"}
        </RecordButton>
      </div>
      <p role="status" className={`mt-2 min-h-5 text-[13px] ${status === "failed" ? "text-gap" : "text-ink-soft"}`}>
        {!ready ? "Loading preferences…" : messages[status]}
      </p>
    </form>
  );
}
