"use client";

import { useActionState, useState, type ReactNode } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { updateNotificationPrefsAction } from "./actions";

export function PreferencesForm({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState("");
  const [, save, pending] = useActionState(async (_prev: null, data: FormData) => {
    await updateNotificationPrefsAction(data);
    setStatus("Notification preferences saved.");
    return null;
  }, null);
  return (
    <form action={save} onChange={() => setStatus("Unsaved changes")}>
      <fieldset disabled={pending}>
        <legend className="sr-only">Notification preferences</legend>
        {children}
      </fieldset>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel="Saving…">Save preferences</SubmitButton>
        <p role="status" className="text-sm text-navy-700">{pending ? "Saving preferences…" : status}</p>
      </div>
    </form>
  );
}
