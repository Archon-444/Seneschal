"use client";

import { useActionState } from "react";
import Link from "next/link";
import { acceptInviteAction, enrollInviteAction, type AcceptState } from "./actions";
import { FormStatus } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";

export function AcceptForm({ token, email, signedIn }: { token: string; email: string; signedIn: boolean }) {
  const [state, action] = useActionState<AcceptState, FormData>(
    signedIn ? acceptInviteAction : enrollInviteAction,
    null,
  );
  return (
    <div className="space-y-4">
      <p className="text-sm">Invitation for {email}</p>
      {signedIn ? (
        <form action={action} className="space-y-4">
          <input type="hidden" name="token" value={token} />
          <FormStatus error={state?.error} />
          <SubmitButton pendingLabel="Joining…">Join workspace</SubmitButton>
        </form>
      ) : (
        <>
          <p className="text-sm">
            <Link href={`/login?invite=${encodeURIComponent(token)}`} className="underline">
              Sign in with this email
            </Link>{" "}if you already have a Seneschal account.
          </p>
          <form action={action} className="space-y-4">
            <input type="hidden" name="token" value={token} />
            <FormStatus error={state?.error} />
            {state?.sent && (
              <p role="status" className="text-sm">
                If this account needs setup, we’ve emailed a separate setup link to the invited address.
              </p>
            )}
            <SubmitButton pendingLabel="Sending…">Email me a setup link</SubmitButton>
          </form>
        </>
      )}
    </div>
  );
}
