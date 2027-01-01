"use client";

import { useActionState } from "react";
import { SheetNote } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { updateRenewalPolicyAction } from "./actions";

export function RenewalPolicy({ required }: { required: boolean }) {
  const [saved, submit, pending] = useActionState(updateRenewalPolicyAction, null);
  const current = saved ?? required;
  return (
    <form action={submit} className="space-y-3 text-sm">
      <fieldset disabled={pending} className="min-w-0">
        <legend className="mb-1 font-semibold">Owner sign-off</legend>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 border-b border-rule">
          <input className="size-4 accent-ink" type="radio" name="approval" value="optional" defaultChecked={!current} required />
          Optional
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input className="size-4 accent-ink" type="radio" name="approval" value="required" defaultChecked={current} />
          Required for every renewal
        </label>
      </fieldset>
      <SheetNote>
        Changes apply immediately to open and future cases. When required, the owner must approve the current
        terms before staff send an offer, accept a counter or complete the renewal. Staff can still draft terms.
      </SheetNote>
      <RecordSubmitButton pendingLabel="Saving…">Save renewal policy</RecordSubmitButton>
      <p role="status" className="text-[13px] text-ink-soft">
        {saved !== null && "Saved. "}Owner sign-off is {current ? "required" : "optional"}.
      </p>
    </form>
  );
}
