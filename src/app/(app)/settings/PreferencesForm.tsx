"use client";

import { useActionState, useState, useSyncExternalStore, type ReactNode } from "react";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { updateNotificationPrefsAction } from "./actions";

const subscribeToHydration = () => () => {};

export function PreferencesForm({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState("");
  const ready = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [, save, pending] = useActionState(async (_prev: null, data: FormData) => {
    try {
      await updateNotificationPrefsAction(data);
      setStatus("Notification preferences saved.");
    } catch {
      setStatus("Couldn’t save all preferences. Check your selections and try again.");
    }
    return null;
  }, null);
  return (
    <form action={save} onChange={() => setStatus("Unsaved changes")}>
      <fieldset className="min-w-0" disabled={!ready || pending}>
        <legend className="sr-only">Notification preferences</legend>
        {children}
        <div className="mt-4">
          <RecordSubmitButton pendingLabel="Saving…">Save preferences</RecordSubmitButton>
        </div>
      </fieldset>
      <p role="status" className="mt-2 min-h-5 text-[13px] text-ink-soft">
        {!ready ? "Loading preferences…" : pending ? "Saving preferences…" : status}
      </p>
    </form>
  );
}
