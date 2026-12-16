import { checkProviderResponse } from "./provider";
import type { ProviderAdapter } from "./index";

// Email provider adapter. EMAIL_PROVIDER=console logs (dev/test);
// EMAIL_PROVIDER=resend sends via Resend's HTTP API.

export function emailAdapter(): ProviderAdapter {
  return process.env.EMAIL_PROVIDER === "resend" ? resendAdapter() : consoleAdapter();
}

function consoleAdapter(): ProviderAdapter {
  return {
    async send({ to, subject, body }) {
      // Dev/preview: the body is logged ONLY outside production. Secure-link tokens and
      // password-reset URLs are bearer credentials — redact them so a live /link/<token>,
      // /login/reset/<token>, or proof+<token>@ intake address never lands in logs even in
      // dev. In production the console adapter is not selected (resend is), and even if it
      // were, the body is withheld.
      const detail =
        process.env.NODE_ENV !== "production" ? ` body=${JSON.stringify(redactLinkTokens(body))}` : "";
      console.log(`[email:console] to=${to} subject=${subject ?? "(none)"}${detail}`);
      return { providerRef: `console-${Date.now()}` };
    },
  };
}

/** Strip bearer tokens from a body before it is logged — reset URLs and public-link
 *  tokens must not reach a log sink. */
export function redactLinkTokens(body: string): string {
  return body
    .replace(/\/login\/reset\/[A-Za-z0-9_-]+/g, "/login/reset/[redacted]")
    .replace(/\/link\/[A-Za-z0-9_-]+/g, "/link/[redacted]")
    .replace(/\/invite\/[A-Za-z0-9_-]+/g, "/invite/[redacted]")
    .replace(/([?&]invite=)[A-Za-z0-9_-]+/g, "$1[redacted]")
    .replace(/proof\+[A-Za-z0-9_-]+@/g, "proof+[redacted]@");
}

function resendAdapter(): ProviderAdapter {
  return {
    async send({ to, subject, body, idempotencyKey }) {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      };
      // H1: Resend treats Idempotency-Key as a deduper across retries within
      // 24h. A worker that crashed after Resend accepted will hit the same
      // key on retry and Resend returns the original id instead of resending.
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers,
        body: JSON.stringify({
          from: process.env.EMAIL_FROM ?? "Seneschal <noreply@example.com>",
          to: [to],
          subject: subject ?? "Seneschal notification",
          text: body,
        }),
      });
      checkProviderResponse("Resend", res);
      const data = (await res.json()) as { id?: string };
      return { providerRef: data.id ?? null };
    },
  };
}
