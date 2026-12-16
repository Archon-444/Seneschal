"use client";

import { useActionState, useState, useSyncExternalStore, type ReactNode } from "react";
import { SubmitButton } from "@/components/SubmitButton";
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
      setStatus("Preferences were not saved. Your selections are still here; try again.");
    }
    return null;
  }, null);
  return (
    <form action={save} onChange={() => setStatus("Unsaved changes")}>
      <fieldset disabled={!ready || pending}>
        <legend className="sr-only">Notification preferences</legend>
        {children}
        <div className="mt-4">
          <SubmitButton pendingLabel="Saving…">Save preferences</SubmitButton>
        </div>
      </fieldset>
      <p role="status" className="mt-2 text-sm text-navy-700">
        {!ready ? "Loading preferences…" : pending ? "Saving preferences…" : status}
      </p>
    </form>
  );
}
