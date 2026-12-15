"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { updateRenewalPolicyAction } from "./actions";

export function RenewalPolicy({ required }: { required: boolean }) {
  const [saved, submit, pending] = useActionState(updateRenewalPolicyAction, null);
  const current = saved ?? required;
  return (
    <form action={submit} className="space-y-3 text-sm text-navy-900">
      <fieldset disabled={pending} className="space-y-2">
        <legend className="mb-2 font-semibold">Owner sign-off</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="approval" value="optional" defaultChecked={!current} required />
          Optional
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="approval" value="required" defaultChecked={current} />
          Required for every renewal
        </label>
      </fieldset>
      <p className="text-navy-700">
        Applies immediately to all open and future cases in this workspace. When required, the owner must approve
        the current terms before staff send an offer, accept a counter or complete the renewal. Drafting remains available.
      </p>
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save renewal policy"}</Button>
      <p role="status">{saved !== null && "Saved. "}Owner sign-off is {current ? "required" : "optional"}.</p>
    </form>
  );
}
