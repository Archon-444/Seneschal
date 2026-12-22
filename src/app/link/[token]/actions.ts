"use server";

import { headers } from "next/headers";
import { AuthzError } from "@/server/authz";
import { validateLinkToken, consumeLinkUse } from "@/server/services/secureLinks";
import { consumeRateLimit } from "@/server/services/rateLimit";
import { isQuarantined } from "@/server/config/features";
import { submitProofViaLink } from "@/server/services/proofs";
import { respondToOfferViaLink } from "@/server/services/renewals";
import { decideApprovalViaLink } from "@/server/services/approvals";
import { createEnquiryFromLink } from "@/server/services/enquiries";
import { recordLinkMessagingOptIn } from "@/server/services/consent";
import { dispatchPending } from "@/server/outbox";
import { handlers } from "@/server/outbox/runner";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_LABEL,
  MAX_FILES_PER_REQUEST,
  MAX_UPLOAD_TOTAL_BYTES,
  MAX_UPLOAD_TOTAL_LABEL,
} from "@/lib/uploadLimits";
import { APPROVAL_COMMENT_MAX } from "@/lib/approvalLimits";
import { validCounterRent } from "@/lib/tenantCounterRent";
import { COPY, parseLinkLang } from "@/lib/linkCopy";

// Success states echo back WHAT was submitted so the external party gets a
// concrete receipt, not a generic thank-you. They must never carry the link
// token (or anything derived from it) — only the user's own typed values.
export type SubmitState =
  | { status: "idle" }
  | { status: "done"; fileNames?: string[] }
  | { status: "error"; message: string };

export type OfferResponseState =
  | { status: "idle" }
  | {
      status: "done";
      action: "ACCEPT" | "COUNTER" | "ASK";
      annualRent?: number;
      paymentSchedule?: string;
      note?: string;
      /** Server time the answer was recorded, for the receipt. */
      recordedAt: string;
    }
  | { status: "error"; action?: "ACCEPT" | "COUNTER" | "ASK"; message: string };

export type ApprovalDecisionState =
  | { status: "idle" }
  | { status: "done"; decision: "APPROVED" | "REJECTED"; comment?: string; recordedAt: string }
  | { status: "error"; message: string };

export async function decideApprovalAction(
  _prev: ApprovalDecisionState,
  formData: FormData,
): Promise<ApprovalDecisionState> {
  const token = String(formData.get("token") ?? "");
  const validation = await validateLinkToken(token);
  if (!validation.ok) return { status: "error", message: "This link is no longer available." };
  if (validation.link.purpose !== "APPROVAL") {
    return { status: "error", message: "This link is no longer available." };
  }

  const decision = String(formData.get("decision") ?? "");
  if (decision !== "APPROVED" && decision !== "REJECTED") {
    return { status: "error", message: "Choose approve or reject." };
  }
  const commentRaw = String(formData.get("comment") ?? "").trim();
  const comment = commentRaw ? commentRaw.slice(0, APPROVAL_COMMENT_MAX) : undefined;

  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "unknown").split(",")[0].trim() || "unknown";
  const rl = await consumeRateLimit(`approval:${validation.link.id}:${ip}`, 10, 5 * 60_000);
  if (!rl.ok) {
    return { status: "error", message: "Too many attempts. Please wait a few minutes and try again." };
  }

  try {
    const recorded = await decideApprovalViaLink(token, decision, comment);
    return { status: "done", decision, comment, recordedAt: recorded.recordedAt };
  } catch (e) {
    const status = e instanceof AuthzError ? e.status : 500;
    if (status === 409) return { status: "error", message: "This decision has already been recorded." };
    return { status: "error", message: "This link is no longer available." };
  }
}

export async function respondToOfferAction(
  _prev: OfferResponseState,
  formData: FormData,
): Promise<OfferResponseState> {
  const token = String(formData.get("token") ?? "");
  const validation = await validateLinkToken(token);
  const action = String(formData.get("action") ?? "");
  if (action !== "ACCEPT" && action !== "COUNTER" && action !== "ASK") {
    return { status: "error", message: "Choose accept, counter, or ask." };
  }
  if (!validation.ok || validation.link.purpose !== "TENANT_OFFER") {
    return { status: "error", action, message: "This link is no longer available." };
  }
  const rent = String(formData.get("annualRent") ?? "").trim();
  const paymentSchedule = String(formData.get("paymentSchedule") ?? "").trim() || undefined;
  const note = String(formData.get("note") ?? "").trim() || undefined;
  if (action === "ASK" && !note) {
    return { status: "error", action, message: COPY.questionRequired.en };
  }
  if (action === "COUNTER" && !validCounterRent(rent)) {
    return { status: "error", action, message: COPY.counterRentInvalid.en };
  }
  if (action === "COUNTER" && !paymentSchedule) {
    return { status: "error", action, message: COPY.scheduleRequired.en };
  }
  try {
    await respondToOfferViaLink(validation.link, {
      action,
      annualRent: rent ? Number(rent) : undefined,
      paymentSchedule,
      paymentMethod: String(formData.get("paymentMethod") ?? "").trim() || undefined,
      note,
    });
  } catch (e) {
    // Public forms must not echo backend or database exception text.
    return {
      status: "error", action,
      message: e instanceof AuthzError
        ? e.status === 409 ? COPY.offerClosed.en : "This link is no longer available."
        : "Could not record your response.",
    };
  }
  if (String(formData.get("optIn") ?? "") === "on") {
    try {
      // Record the opt-in against the wording the tenant was shown.
      await recordLinkMessagingOptIn(validation.link, parseLinkLang(formData.get("lang")));
    } catch {
      /* opt-in is best-effort; never fail the response on it */
    }
  }
  return {
    status: "done",
    action,
    annualRent: rent ? Number(rent) : undefined,
    paymentSchedule,
    note,
    recordedAt: new Date().toISOString(),
  };
}

// H5 upload caps — the numbers live in src/lib/uploadLimits so the hint text
// shown to the user can't drift from what's enforced here. The total request
// body is already hard-capped by Next's serverActions.bodySizeLimit; these
// guard the count and the per-(link, IP) submission rate that the body limit
// doesn't.
const MAX_FILE_BYTES = MAX_UPLOAD_BYTES;
const PROOF_RATE_LIMIT = 10; // submissions per window per (linkId, ip)
const PROOF_RATE_WINDOW_MS = 5 * 60_000;

export async function submitProofAction(_prev: SubmitState, formData: FormData): Promise<SubmitState> {
  const token = String(formData.get("token") ?? "");
  const validation = await validateLinkToken(token);
  if (!validation.ok) {
    return { status: "error", message: "This link is no longer available." };
  }

  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { status: "error", message: "Choose at least one file." };
  if (files.length > MAX_FILES_PER_REQUEST) {
    return { status: "error", message: `Please upload at most ${MAX_FILES_PER_REQUEST} files at a time.` };
  }
  let totalBytes = 0;
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      return { status: "error", message: `${f.name} is larger than ${MAX_UPLOAD_LABEL}.` };
    }
    totalBytes += f.size;
  }
  // The aggregate cap sits BELOW serverActions.bodySizeLimit, so a request
  // between the two reaches this action with the framework's body guard
  // satisfied. The client-side sum in UploadProofForm is a courtesy for a real
  // browser; this is the one a direct POST has to get past.
  if (totalBytes > MAX_UPLOAD_TOTAL_BYTES) {
    return {
      status: "error",
      message: `Those files total more than ${MAX_UPLOAD_TOTAL_LABEL}. Please upload them in smaller batches.`,
    };
  }

  const h = await headers();
  // H5: durable per-(link, IP) rate limit BEFORE consuming or ingesting — rejects
  // an abusive burst cheaply, and survives serverless cold starts (Postgres-backed).
  const ip = (h.get("x-forwarded-for") ?? "unknown").split(",")[0].trim() || "unknown";
  const rl = await consumeRateLimit(`proof:${validation.link.id}:${ip}`, PROOF_RATE_LIMIT, PROOF_RATE_WINDOW_MS);
  if (!rl.ok) {
    return { status: "error", message: "Too many attempts. Please wait a few minutes and try again." };
  }

  // H4: consume the use atomically BEFORE the side effect. Under concurrent
  // requests to a capped link exactly one consume wins; the loser short-circuits
  // here and never runs submitProofViaLink, so a maxUses=1 link can't
  // double-submit. Trade-off: a subsequent storage failure burns the use (the
  // tenant gets a re-issued link) — strictly safer than today's consume-after,
  // which let two concurrent uploads both land before either consumed.
  const { consumed } = await consumeLinkUse(validation.link.id);
  if (!consumed) return { status: "error", message: "This link is no longer available." };

  await submitProofViaLink(
    validation.link,
    await Promise.all(
      files.map(async (f) => ({
        fileName: f.name,
        mime: f.type || "application/octet-stream",
        data: Buffer.from(await f.arrayBuffer()),
      })),
    ),
    String(formData.get("note") ?? "") || undefined,
    {
      ip: h.get("x-forwarded-for") ?? undefined,
      device: h.get("user-agent") ?? undefined,
      // The privacy notice consented to is the one in the language shown.
      noticeLang: parseLinkLang(formData.get("lang")),
    },
  );
  return { status: "done", fileNames: files.map((f) => f.name) };
}

export async function submitEnquiryAction(_prev: SubmitState, formData: FormData): Promise<SubmitState> {
  // Enquiry is the public response to a LISTING_VIEW link — quarantined with
  // listings, and POST-able even though the listing page no longer renders.
  if (isQuarantined("listings")) return { status: "error", message: "This link is no longer available." };
  const token = String(formData.get("token") ?? "");
  const validation = await validateLinkToken(token);
  if (!validation.ok) return { status: "error", message: "This link is no longer available." };

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { status: "error", message: "Please enter your name." };
  try {
    await createEnquiryFromLink(validation.link, {
      name,
      email: String(formData.get("email") ?? "").trim() || undefined,
      phone: String(formData.get("phone") ?? "").trim() || undefined,
      message: String(formData.get("message") ?? "").trim() || undefined,
    });
    await dispatchPending(handlers);
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Could not send your enquiry." };
  }
  return { status: "done" };
}
