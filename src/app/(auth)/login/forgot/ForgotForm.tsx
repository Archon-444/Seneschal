"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { inputClass } from "@/components/ui";
import { requestResetAction, type ResetRequestState } from "../actions";

export function ForgotForm() {
  const [email, setEmail] = useState("");
  // A dropped response can mean the server already queued the message.
  // Keep the address for a deliberate retry instead of resubmitting automatically.
  const [state, formAction, pending] = useActionState<ResetRequestState, FormData>(
    async (previous, formData) => {
      try {
        return await requestResetAction(previous, formData);
      } catch {
        return {
          error: "We couldn’t confirm your request. Check your inbox and spam folder. If no email arrives after a minute, reload this page and try again.",
        };
      }
    },
    null,
  );

  return (
    <form action={formAction} className="rounded border border-ivory-300 bg-white p-6">
      <p className="mb-3 text-sm text-navy-700">
        Enter the email on your account. If it matches, we will send a one-time reset link.
      </p>
      <label htmlFor="reset-email" className="mb-1 block text-[12px] font-medium text-navy-700">
        Email address
      </label>
      <input
        id="reset-email"
        name="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        type="email"
        required
        autoFocus
        autoComplete="username"
        aria-invalid={state?.error ? true : undefined}
        aria-describedby={state?.error ? "reset-request-error" : state?.ok ? "reset-request-status" : undefined}
        className={inputClass}
      />
      {state?.error && (
        <p id="reset-request-error" className="mt-2 text-sm text-claret-500" role="alert">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p id="reset-request-status" className="mt-2 text-sm text-verde-700" role="status">
          If that email has an account, a reset link is on its way.
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="mt-4 w-full rounded bg-navy-800 py-2 text-sm font-medium text-ivory-50 hover:bg-navy-700 disabled:opacity-50"
      >
        {pending ? "…" : "Send reset link"}
      </button>
      <p className="mt-3 text-center text-xs text-muted">
        <Link href="/login" className="text-navy-700 underline-offset-2 hover:underline">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
