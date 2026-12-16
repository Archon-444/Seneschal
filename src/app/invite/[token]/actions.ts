"use server";

import { cookies, headers } from "next/headers";
import { acceptInvite, requestInviteEnrollment } from "@/server/services/members";
import { landSignedIn, SESSION_COOKIE, WORKSPACE_COOKIE } from "@/server/auth/request";
import { AuthzError } from "@/server/authz";
import { consumeRateLimit } from "@/server/services/rateLimit";
import { dispatchPending } from "@/server/outbox";
import { handlers } from "@/server/outbox/runner";

export type AcceptState = { error?: string; sent?: true } | null;

export async function acceptInviteAction(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const jar = await cookies();
  try {
    const { workspaceId } = await acceptInvite(String(formData.get("token") ?? ""), jar.get(SESSION_COOKIE)?.value);
    jar.set(WORKSPACE_COOKIE, workspaceId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
  } catch (e) {
    return { error: e instanceof AuthzError ? e.message : "Could not accept this invitation." };
  }
  return landSignedIn();
}

export async function enrollInviteAction(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "unknown").split(",")[0].trim() || "unknown";
  const limiter = await consumeRateLimit(`invite-enroll-ip:${ip}`, 10, 10 * 60_000);
  if (!limiter.ok) return { error: "Too many attempts. Please wait a few minutes and try again." };
  await requestInviteEnrollment(String(formData.get("token") ?? ""), h.get("origin"));
  await dispatchPending(handlers);
  return { sent: true };
}
