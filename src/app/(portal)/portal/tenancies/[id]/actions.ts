"use server";

import { redirect } from "next/navigation";
import { validCounterRent } from "@/lib/tenantCounterRent";
import { MAX_UPLOAD_TOTAL_BYTES, MAX_UPLOAD_TOTAL_LABEL } from "@/lib/uploadLimits";
import { requireCtx } from "@/server/auth/request";
import { AuthzError } from "@/server/authz";
import { uploadTenancyDocument } from "@/server/services/tenancies";
import { respondToOfferAsTenant } from "@/server/services/renewals";
import { viewPaymentReceipt } from "@/server/services/payments";

function s(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

export type PortalResult = { error: string } | { saved: string } | null;

export async function uploadTenancyDocumentAction(_: PortalResult, formData: FormData): Promise<PortalResult> {
  const ctx = await requireCtx();
  const tenancyId = s(formData, "tenancyId");
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size || file.size > MAX_UPLOAD_TOTAL_BYTES) {
    return { error: `Choose a non-empty file up to ${MAX_UPLOAD_TOTAL_LABEL}.` };
  }
  try {
    await uploadTenancyDocument(ctx, tenancyId, {
      fileName: file.name,
      mime: file.type || "application/octet-stream",
      data: Buffer.from(await file.arrayBuffer()),
    });
  } catch {
    return { error: "Upload could not be confirmed. Check the document list before trying again." };
  }
  return { saved: `${file.name} added to this tenancy.` };
}

// Record DEPOSIT_RECEIPT_VIEWED before opening the short-lived signed URL.
export async function viewReceiptAction(formData: FormData) {
  const ctx = await requireCtx();
  const { url } = await viewPaymentReceipt(ctx, s(formData, "documentId"));
  redirect(url);
}

export async function respondToOfferAction(_: PortalResult, formData: FormData): Promise<PortalResult> {
  const ctx = await requireCtx();
  const action = s(formData, "action");
  const rent = s(formData, "annualRent");
  const paymentSchedule = s(formData, "paymentSchedule");
  const note = s(formData, "note");
  if (action !== "ACCEPT" && action !== "COUNTER" && action !== "ASK") return { error: "Choose a response." };
  if (action === "COUNTER" && (!validCounterRent(rent) || !paymentSchedule)) {
    return { error: "Enter a positive annual rent with up to two decimal places and a payment schedule." };
  }
  if (action === "ASK" && !note) return { error: "Write your question before sending." };
  try {
    await respondToOfferAsTenant(ctx, s(formData, "offerId"), {
      action,
      ...(action === "COUNTER" && { annualRent: Number(rent), paymentSchedule }),
      ...(action === "ASK" && { note }),
    });
  } catch (e) {
    return { error: e instanceof AuthzError
      ? "This proposal is no longer available. Reopen the tenancy to check the latest terms."
      : "We could not confirm your response. Check the tenancy before trying again." };
  }
  return { saved: action === "ASK" ? "Question recorded. The proposal remains open."
    : action === "ACCEPT" ? "Acceptance recorded." : "Counteroffer recorded." };
}
