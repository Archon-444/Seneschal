"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ContactKind, DocumentKind, PaymentStatus, ScopeType, ServiceMethod } from "@prisma/client";
import { requireCtx } from "@/server/auth/request";
import { AuthzError, require_ } from "@/server/authz";
import { extractionModeForWorkspace } from "@/server/config/extractionAvailability";
import { isAllowedExternalDocument } from "@/server/extraction/validate";
import { assertNotQuarantined } from "@/server/config/features";
import * as clients from "@/server/services/clients";
import * as contacts from "@/server/services/contacts";
import * as properties from "@/server/services/properties";
import * as landlords from "@/server/services/landlords";
import * as enquiries from "@/server/services/enquiries";
import * as viewings from "@/server/services/viewings";
import * as moveIn from "@/server/services/moveIn";
import * as tenancies from "@/server/services/tenancies";
import * as deadlines from "@/server/services/deadlines";
import * as renewals from "@/server/services/renewals";
import { confirmNoticeService, serveRenewalNotice } from "@/server/services/notice";
import * as consent from "@/server/services/consent";
import * as payments from "@/server/services/payments";
import * as documents from "@/server/services/documents";
import * as proofs from "@/server/services/proofs";
import * as secureLinks from "@/server/services/secureLinks";
import * as imports from "@/server/services/imports";
import * as extraction from "@/server/services/extraction";
import * as risk from "@/server/services/risk";
import * as reports from "@/server/services/reports";
import { globalSearch, type SearchHit } from "@/server/services/search";
import { onboardTenancy, type PartyInput } from "@/server/services/onboarding";
import { dispatchPending } from "@/server/outbox";
import { handlers } from "@/server/outbox/runner";

// Server actions: thin glue from forms to the service layer. No Prisma here.

function s(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}
function opt(formData: FormData, key: string): string | undefined {
  const v = s(formData, key);
  return v || undefined;
}
function num(formData: FormData, key: string): number | undefined {
  const v = s(formData, key);
  return v ? Number(v) : undefined;
}

export async function createClientAction(formData: FormData) {
  const ctx = await requireCtx();
  await clients.createClient(ctx, { displayName: s(formData, "displayName"), notes: opt(formData, "notes") });
  revalidatePath("/clients");
}

export async function archiveClientAction(formData: FormData) {
  const ctx = await requireCtx();
  await clients.archiveClient(ctx, s(formData, "id"));
  revalidatePath("/clients");
}

export async function createContactAction(formData: FormData) {
  const ctx = await requireCtx();
  await contacts.createContact(ctx, {
    kind: s(formData, "kind") as ContactKind,
    name: s(formData, "name"),
    email: opt(formData, "email"),
    phone: opt(formData, "phone"),
    company: opt(formData, "company"),
  });
  revalidatePath("/contacts");
}

export async function createPropertyAction(formData: FormData) {
  const ctx = await requireCtx();
  const property = await properties.createProperty(ctx, {
    clientPrincipalId: opt(formData, "clientPrincipalId") ?? null,
    community: s(formData, "community"),
    building: opt(formData, "building"),
    unitNo: opt(formData, "unitNo"),
    propertyType: opt(formData, "propertyType"),
    bedrooms: num(formData, "bedrooms"),
    sizeSqft: num(formData, "sizeSqft"),
  });
  redirect(`/properties/${property.id}`);
}

export async function archivePropertyAction(formData: FormData) {
  const ctx = await requireCtx();
  await properties.archiveProperty(ctx, s(formData, "id"));
  redirect("/properties");
}

export async function verifyLandlordAction(formData: FormData) {
  const ctx = await requireCtx();
  const contactId = s(formData, "contactId");
  await landlords.verifyLandlord(ctx, contactId, opt(formData, "note"));
  revalidatePath(`/contacts/${contactId}`);
}

export async function revokeLandlordVerificationAction(formData: FormData) {
  const ctx = await requireCtx();
  const contactId = s(formData, "contactId");
  await landlords.revokeLandlordVerification(ctx, contactId, opt(formData, "note"));
  revalidatePath(`/contacts/${contactId}`);
}

export async function setEnquiryStatusAction(formData: FormData) {
  assertNotQuarantined("listings"); // marketplace loop is quarantined out of the pilot
  const ctx = await requireCtx();
  await enquiries.setEnquiryStatus(
    ctx,
    s(formData, "id"),
    s(formData, "status") as "NEW" | "CONTACTED" | "CLOSED",
  );
  revalidatePath("/enquiries");
}

export async function createViewingAction(formData: FormData) {
  assertNotQuarantined("listings"); // marketplace loop is quarantined out of the pilot
  const ctx = await requireCtx();
  await viewings.createViewing(ctx, {
    propertyId: s(formData, "propertyId"),
    listingId: opt(formData, "listingId"),
    enquiryId: opt(formData, "enquiryId"),
    prospectName: opt(formData, "prospectName"),
    scheduledAt: new Date(s(formData, "scheduledAt")),
    notes: opt(formData, "notes"),
  });
  revalidatePath("/viewings");
}

export async function setViewingStatusAction(formData: FormData) {
  assertNotQuarantined("listings"); // marketplace loop is quarantined out of the pilot
  const ctx = await requireCtx();
  await viewings.setViewingStatus(
    ctx,
    s(formData, "id"),
    s(formData, "status") as "REQUESTED" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "NO_SHOW",
  );
  revalidatePath("/viewings");
}

export async function createMoveInAction(formData: FormData) {
  const ctx = await requireCtx();
  await moveIn.createMoveIn(ctx, s(formData, "tenancyId"), opt(formData, "notes"));
  revalidatePath(`/properties/${s(formData, "propertyId")}`);
}

export async function acknowledgeMoveInOperatorAction(formData: FormData) {
  const ctx = await requireCtx();
  await moveIn.acknowledgeMoveIn(ctx, s(formData, "id"), s(formData, "party") as "LANDLORD" | "TENANT");
  revalidatePath(`/properties/${s(formData, "propertyId")}`);
}

export async function addMoveInPhotoAction(formData: FormData) {
  const ctx = await requireCtx();
  const file = formData.get("file") as File | null;
  if (file && file.size > 0) {
    await moveIn.addMoveInPhoto(ctx, s(formData, "id"), {
      fileName: file.name,
      mime: file.type || "application/octet-stream",
      data: Buffer.from(await file.arrayBuffer()),
    });
  }
  revalidatePath(`/properties/${s(formData, "propertyId")}`);
}

export async function addCalendarEntryAction(formData: FormData) {
  const ctx = await requireCtx();
  await deadlines.createManualDeadline(ctx, {
    title: s(formData, "title"),
    dueAt: new Date(s(formData, "dueAt")),
    kind: (opt(formData, "kind") as never) ?? undefined,
    propertyId: opt(formData, "propertyId"),
    note: opt(formData, "note"),
  });
  revalidatePath("/calendar");
}

export async function completeDeadlineAction(formData: FormData) {
  const ctx = await requireCtx();
  await deadlines.setDeadlineStatus(ctx, s(formData, "id"), s(formData, "status") as "DONE" | "CANCELLED");
  revalidatePath("/calendar");
}

// A change of URL after a write makes the next task come from a fresh server render.
// The page resolves the receipt from the authorized record, never from URL text.
function renewalReceiptPath(tenancyId: string, view: "case" | "terms", task: import("@/server/services/renewalWorkspace").RenewalTaskCode): string {
  const record = `/renewals/${encodeURIComponent(tenancyId)}`;
  return `${record}?view=${view}&receipt=${task}#saved-step`;
}

export async function openRenewalCaseAction(formData: FormData) {
  const ctx = await requireCtx();
  const tenancyId = s(formData, "tenancyId");
  await renewals.openRenewalCase(ctx, tenancyId);
  return renewalReceiptPath(tenancyId, "case", "OPEN_CASE");
}

export async function captureIndexAction(formData: FormData) {
  const ctx = await requireCtx();
  const tenancyId = s(formData, "tenancyId");
  const capturedAt = opt(formData, "capturedAt");
  const sourceRefText = opt(formData, "sourceRef");
  const comparableText = opt(formData, "comparableBasis");
  await renewals.captureRentIndex(ctx, {
    tenancyId,
    marketRentAvg: num(formData, "marketRentAvg") ?? 0,
    capturedAt: capturedAt ? new Date(capturedAt) : undefined,
    indexSource: opt(formData, "indexSource") as
      | "SMART_RENTAL_INDEX_2025"
      | "RERA_INDEX_LEGACY"
      | "MANUAL_CONCIERGE"
      | undefined,
    sourceRef: sourceRefText ? { reference: sourceRefText } : undefined,
    comparableBasis: comparableText ? { note: comparableText } : undefined,
    source: opt(formData, "source"),
    note: opt(formData, "note"),
  });
  return renewalReceiptPath(tenancyId, "case", "ASSESS_SOURCE");
}

export async function proposeOfferAction(formData: FormData) {
  const ctx = await requireCtx();
  const tenancyId = s(formData, "tenancyId");
  await renewals.proposeOffer(ctx, {
    renewalCaseId: s(formData, "renewalCaseId"),
    party: s(formData, "party") as "LANDLORD" | "TENANT",
    annualRent: num(formData, "annualRent") ?? 0,
    paymentSchedule: s(formData, "paymentSchedule"),
    paymentMethod: opt(formData, "paymentMethod"),
    termMonths: num(formData, "termMonths"),
    note: opt(formData, "note"),
  });
  return renewalReceiptPath(tenancyId, "terms", s(formData, "party") === "TENANT" ? "RECORD_RESPONSE" : "PROPOSE_TERMS");
}

export async function acceptOfferAction(formData: FormData) {
  const ctx = await requireCtx();
  await renewals.acceptOffer(ctx, s(formData, "offerId"));
  return renewalReceiptPath(s(formData, "tenancyId"), "terms", "RECORD_RESPONSE");
}

/** Complete an AGREED renewal: mint the successor tenancy. Thin pass-through —
 *  the service gates on renewals.decide and rejects a non-AGREED case (422). */
export async function mintRenewedTenancyAction(formData: FormData) {
  const ctx = await requireCtx();
  const successor = await renewals.mintRenewedTenancy(ctx, {
    renewalCaseId: s(formData, "renewalCaseId"),
    startDate: new Date(s(formData, "startDate")),
    endDate: new Date(s(formData, "endDate")),
    acceptedOfferId: s(formData, "acceptedOfferId"),
    chequeCount: num(formData, "chequeCount"),
  });
  return `/renewals/${successor.renewsFromTenancyId}?view=evidence`;
}

/** Upload an optional proof-of-service document scoped to the renewal case and
 *  return its id, so the notice flow can attach real evidence. */
async function uploadNoticeProof(
  ctx: Awaited<ReturnType<typeof requireCtx>>,
  formData: FormData,
  renewalCaseId: string,
): Promise<string | undefined> {
  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) return undefined;
  const doc = await documents.uploadDocument(ctx, {
    scopeType: "RENEWAL_CASE",
    scopeId: renewalCaseId,
    kind: "NOTICE",
    fileName: file.name,
    mime: file.type || "application/octet-stream",
    data: Buffer.from(await file.arrayBuffer()),
  });
  return doc.id;
}

export async function serveNoticeAction(formData: FormData) {
  const ctx = await requireCtx();
  const renewalCaseId = s(formData, "renewalCaseId");
  const docId = await uploadNoticeProof(ctx, formData, renewalCaseId);
  const attestedBy = opt(formData, "attestedBy");
  const attestation =
    s(formData, "attest") === "yes"
      ? `Manually attested as served by ${attestedBy ?? "operator"}`
      : undefined;
  // No proof (no reference, no document, no attestation) → the service lands at
  // SERVICE_RECORDED_PENDING_EVIDENCE rather than SERVED (enforced server-side).
  await serveRenewalNotice(ctx, {
    renewalCaseId,
    serviceMethod: s(formData, "serviceMethod") as ServiceMethod,
    serviceRef: opt(formData, "serviceRef"),
    docId,
    attestation,
  });
  return renewalReceiptPath(s(formData, "tenancyId"), "case", "PROVE_SERVICE");
}

export async function confirmNoticeServiceAction(formData: FormData) {
  const ctx = await requireCtx();
  const renewalCaseId = s(formData, "renewalCaseId");
  const docId = await uploadNoticeProof(ctx, formData, renewalCaseId);
  const attestedBy = opt(formData, "attestedBy");
  const attestation =
    s(formData, "attest") === "yes"
      ? `Manually attested as served by ${attestedBy ?? "operator"}`
      : undefined;
  await confirmNoticeService(ctx, {
    noticeId: s(formData, "noticeId"),
    serviceMethod: opt(formData, "serviceMethod") as ServiceMethod | undefined,
    serviceRef: opt(formData, "serviceRef"),
    docId,
    attestation,
  });
  return renewalReceiptPath(s(formData, "tenancyId"), "case", "PROVE_SERVICE");
}

export async function sendOfferToTenantAction(formData: FormData) {
  const ctx = await requireCtx();
  await renewals.sendOfferToTenant(ctx, s(formData, "offerId"));
  return renewalReceiptPath(s(formData, "tenancyId"), "terms", "SEND_TERMS");
}

export async function resendFailedOfferAction(formData: FormData) {
  const ctx = await requireCtx();
  if (s(formData, "checked") !== "on") return { error: "Check the tenant email address first." };
  try {
    const tenancyId = await renewals.resendFailedOffer(ctx, s(formData, "offerId"), {
      messageId: s(formData, "messageId"), email: s(formData, "email"),
    });
    return { path: renewalReceiptPath(tenancyId, "terms", "SEND_TERMS") };
  } catch (error) {
    return { error: error instanceof AuthzError && error.status === 409
      ? error.message : "Could not confirm the replacement. Review the latest email status before trying again." };
  }
}

export async function captureBenchmarkAction(formData: FormData) {
  const ctx = await requireCtx();
  await renewals.captureBenchmark(ctx, {
    community: s(formData, "community"),
    building: opt(formData, "building"),
    marketRentAvg: num(formData, "marketRentAvg") ?? 0,
    source: opt(formData, "source"),
    note: opt(formData, "note"),
  });
  revalidatePath("/renewals");
}

export async function grantMessagingConsentAction(formData: FormData) {
  const ctx = await requireCtx();
  const contactId = s(formData, "contactId");
  await consent.grantMessagingConsent(ctx, { contactId });
  revalidatePath(`/contacts/${contactId}`);
}

export async function revokeMessagingConsentAction(formData: FormData) {
  const ctx = await requireCtx();
  const contactId = s(formData, "contactId");
  await consent.revokeMessagingConsent(ctx, { contactId });
  revalidatePath(`/contacts/${contactId}`);
}

/** Combined Ejari onboarding: landlord + tenant + asset + tenancy in one submit. */
export async function onboardTenancyAction(formData: FormData) {
  const ctx = await requireCtx();
  // A new client and property have no existing IDs to detect a workspace switch.
  if (s(formData, "workspaceId") !== ctx.workspaceId) {
    return { error: "Your active workspace changed. Nothing was saved. Switch back to the original workspace before trying again." };
  }

  const party = (prefix: string): PartyInput | undefined => {
    const name = opt(formData, `${prefix}_name`);
    if (!name) return undefined;
    return {
      name,
      emiratesId: opt(formData, `${prefix}_emiratesId`),
      email: opt(formData, `${prefix}_email`),
      phone: opt(formData, `${prefix}_phone`),
      nationality: opt(formData, `${prefix}_nationality`),
      company: opt(formData, `${prefix}_company`),
      licenseNo: opt(formData, `${prefix}_licenseNo`),
      licensingAuthority: opt(formData, `${prefix}_licensingAuthority`),
    };
  };

  const propertyId = opt(formData, "propertyId");
  const newProperty = propertyId
    ? undefined
    : {
        clientPrincipalId: opt(formData, "pr_clientPrincipalId"),
        newClientName: opt(formData, "newClientName"),
        community: s(formData, "pr_community"),
        building: opt(formData, "pr_building"),
        unitNo: opt(formData, "pr_unitNo"),
        propertyType: opt(formData, "pr_propertyType"),
        bedrooms: num(formData, "pr_bedrooms"),
        usage: opt(formData, "pr_usage"),
        plotNo: opt(formData, "pr_plotNo"),
        makaniNo: opt(formData, "pr_makaniNo"),
        dewaPremiseNo: opt(formData, "pr_dewaPremiseNo"),
        sizeSqm: num(formData, "pr_sizeSqm"),
      };

  let result;
  try {
    result = await onboardTenancy(ctx, {
      landlordContactId: opt(formData, "landlordContactId"),
      newLandlord: party("ll"),
      tenantContactId: opt(formData, "tenantContactId"),
      newTenant: party("tn"),
      propertyId,
      newProperty,
      ejariNo: opt(formData, "ejariNo"),
      startDate: new Date(s(formData, "startDate")),
      endDate: new Date(s(formData, "endDate")),
      annualRent: num(formData, "annualRent") ?? 0,
      depositAmount: num(formData, "depositAmount"),
      noticePeriodDays: num(formData, "noticePeriodDays"),
      paymentTermsNote: opt(formData, "paymentTermsNote"),
      chequeCount: num(formData, "chequeCount"),
    });
  } catch (error) {
    if (!(error instanceof AuthzError)) throw error;
    if (error.status === 409 || error.status === 422) return { error: error.message };
    return { error: "A selected record is no longer available or your access has changed. Check your selections." };
  }
  return { path: `/properties/${result.propertyId}` };
}

export async function createTenancyAction(formData: FormData) {
  const ctx = await requireCtx();
  const propertyId = s(formData, "propertyId");
  await tenancies.createTenancy(ctx, {
    propertyId,
    tenantContactId: opt(formData, "tenantContactId"),
    landlordContactId: opt(formData, "landlordContactId"),
    ejariNo: opt(formData, "ejariNo"),
    startDate: new Date(s(formData, "startDate")),
    endDate: new Date(s(formData, "endDate")),
    annualRent: num(formData, "annualRent") ?? 0,
    depositAmount: num(formData, "depositAmount"),
    noticePeriodDays: num(formData, "noticePeriodDays"),
  });
  redirect(`/properties/${propertyId}`);
}

export async function setScheduleAction(formData: FormData) {
  const ctx = await requireCtx();
  const tenancyId = s(formData, "tenancyId");
  const propertyId = s(formData, "propertyId");
  const items = JSON.parse(s(formData, "items")) as {
    seq: number; dueDate: string; amount: number; chequeNo?: string; bank?: string;
  }[];
  await payments.setPaymentSchedule(
    ctx,
    tenancyId,
    items.map((i) => ({ ...i, dueDate: new Date(i.dueDate) })),
  );
  revalidatePath(`/properties/${propertyId}`);
}

export async function transitionPaymentAction(formData: FormData) {
  const ctx = await requireCtx();
  await payments.transitionPayment(ctx, s(formData, "paymentItemId"), s(formData, "to") as PaymentStatus);
  revalidatePath(`/properties/${s(formData, "propertyId")}`);
  revalidatePath("/payments");
}

export async function scanEjariAction(form: FormData): Promise<{ error: string } | { path: string }> {
  const ctx = await requireCtx();
  require_(ctx, "imports.manage");
  require_(ctx, "documents.write");
  require_(ctx, "documents.read");
  if (s(form, "workspaceId") !== ctx.workspaceId) return { error: "Workspace changed. Reload before scanning." };

  let documentId = opt(form, "documentId");
  if (!documentId) {
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > 4 * 1024 * 1024) {
      return { error: "Choose an Ejari certificate up to 4 MB." };
    }
    const data = Buffer.from(await file.arrayBuffer());
    if (!isAllowedExternalDocument(file.type, data)) return { error: "Choose a PDF, JPEG, PNG or WebP file." };
    const doc = await documents.uploadDocument(ctx, {
      scopeType: "WORKSPACE", scopeId: ctx.workspaceId, kind: "EJARI_CERTIFICATE",
      fileName: file.name, mime: file.type, data,
    });
    documentId = doc.id;
  }
  const id = await extraction.scanEjari(ctx, documentId);
  revalidatePath("/imports");
  revalidatePath("/vault");
  return { path: `/imports/review/${id}` };
}

export async function uploadDocumentWithFeedbackAction(_previous: { error?: string }, formData: FormData): Promise<{ error?: string; path?: string; documentId?: string }> {
  const ctx = await requireCtx();
  require_(ctx, "documents.write");
  const extract = s(formData, "extract") === "yes";
  const mode = extract ? extractionModeForWorkspace(ctx.workspaceId) : "disabled";
  if (extract) {
    require_(ctx, "imports.manage");
    if (mode === "disabled") return { error: "Document extraction isn’t available here. Enter the tenancy manually or import a CSV instead." };
  }
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a file to upload." };
  const mime = file.type || "application/octet-stream";
  const data = Buffer.from(await file.arrayBuffer());
  if (extract && mode === "mock") {
    const { matchesDemoDocument } = await import("@/server/extraction/mock");
    if (!await matchesDemoDocument(file.name, data)) return { error: "Sample mode accepts only the supplied demo PDFs. Use Scan an Ejari certificate, manual entry or CSV import for real tenancies." };
  }
  if (extract && mode !== "mock" && !isAllowedExternalDocument(mime, data)) {
    return { error: "Choose a PDF, JPEG, PNG or WebP file up to 10 MB for document extraction." };
  }
  const doc = await documents.uploadDocument(ctx, {
    scopeType: s(formData, "scopeType") as ScopeType,
    scopeId: opt(formData, "scopeId"),
    kind: s(formData, "kind") as DocumentKind,
    fileName: file.name,
    mime,
    data,
  });
  if (extract) {
    const job = await extraction.createExtractionJob(ctx, doc.id);
    await extraction.runExtraction(job.id);
    return { path: `/imports/review/${job.id}` };
  }
  const back = opt(formData, "back");
  revalidatePath(back && (back === "/imports" || /^\/properties\/[a-zA-Z0-9-]+$/.test(back)) ? back : "/vault");
  return { documentId: doc.id };
}

export async function uploadDocumentAction(formData: FormData) {
  const result = await uploadDocumentWithFeedbackAction({}, formData);
  if (result.error) throw new Error(result.error);
  if (result.path) redirect(result.path);
}

export async function archiveDocumentAction(formData: FormData) {
  const ctx = await requireCtx();
  await documents.archiveDocument(ctx, s(formData, "id"));
  revalidatePath("/vault");
}

export async function createProofRequestAction(formData: FormData) {
  const ctx = await requireCtx();
  // the form posts a combined "TYPE:id" scope; explicit fields win if present
  const combined = opt(formData, "scope");
  const [scopeTypeFromCombined, scopeIdFromCombined] = combined?.split(":") ?? [];
  const scopeType =
    (opt(formData, "scopeType") as ScopeType | undefined) ??
    (scopeTypeFromCombined as ScopeType | undefined);
  const scopeId = opt(formData, "scopeId") ?? scopeIdFromCombined;
  if (!scopeType || !scopeId) {
    throw new Error("Proof requests must be related to a client, property or tenancy");
  }
  const request = await proofs.createProofRequest(ctx, {
    scopeType,
    scopeId,
    title: s(formData, "title"),
    requiredEvidence: s(formData, "requiredEvidence"),
    assignedContactId: s(formData, "assignedContactId"),
    dueAt: opt(formData, "dueAt") ? new Date(s(formData, "dueAt")) : undefined,
  });
  await proofs.sendProofRequest(ctx, request.id);
  // serverless: flush so the secure-link email leaves now; cron is the backstop
  await dispatchPending(handlers);
  redirect(`/proofs/${request.id}`);
}

export async function decideProofAction(formData: FormData) {
  const ctx = await requireCtx();
  const id = s(formData, "id");
  await proofs.decideProofRequest(
    ctx,
    id,
    s(formData, "decision") as "APPROVED" | "REJECTED",
    opt(formData, "note"),
  );
  revalidatePath(`/proofs/${id}`);
}

export async function resendProofAction(formData: FormData) {
  const ctx = await requireCtx();
  const id = s(formData, "id");
  await proofs.sendProofRequest(ctx, id);
  await dispatchPending(handlers);
  revalidatePath(`/proofs/${id}`);
}

export async function revokeLinkAction(formData: FormData) {
  const ctx = await requireCtx();
  await secureLinks.revokeSecureLink(ctx, s(formData, "linkId"));
  revalidatePath(`/proofs/${s(formData, "proofId")}`);
}

export async function importCsvAction(formData: FormData) {
  const ctx = await requireCtx();
  require_(ctx, "imports.manage");
  const file = formData.get("file");
  if (!file || typeof file === "string") return "/imports?issue=empty";
  const parsed = imports.parseCsvRows(await file.text());
  if (!parsed.length) return "/imports?issue=empty";
  const batch = await imports.createImportBatch(ctx, "EXCEL");
  await imports.addImportRows(ctx, batch.id, parsed);
  return `/imports/${batch.id}`;
}

export async function commitBatchAction(formData: FormData) {
  const ctx = await requireCtx();
  const id = s(formData, "id");
  try {
    await imports.commitImportBatch(ctx, id, s(formData, "reviewKey"));
  } catch (error) {
    if (!(error instanceof AuthzError) || ![409, 422].includes(error.status)) throw error;
    return `/imports/${encodeURIComponent(id)}?issue=changed`;
  }
  return `/imports/${id}`;
}

export async function rollbackBatchAction(formData: FormData) {
  const ctx = await requireCtx();
  const id = s(formData, "id");
  try {
    await imports.rollbackImportBatch(ctx, id, s(formData, "reviewKey"));
  } catch (error) {
    if (!(error instanceof AuthzError) || ![409, 422].includes(error.status)) throw error;
    return `/imports/${encodeURIComponent(id)}?review=rollback&issue=changed`;
  }
  return `/imports/${id}`;
}

export async function commitExtractionAction(formData: FormData) {
  const ctx = await requireCtx();
  const jobId = s(formData, "jobId");
  const reviewed = JSON.parse(s(formData, "reviewed"));
  const corrections = JSON.parse(s(formData, "corrections") || "{}");
  await extraction.reviewAndCommit(ctx, jobId, reviewed, corrections);
  redirect("/imports");
}

export async function rejectExtractionAction(formData: FormData) {
  const ctx = await requireCtx();
  await extraction.rejectExtraction(ctx, s(formData, "jobId"));
  redirect("/imports");
}

export async function ackFlagAction(formData: FormData) {
  const ctx = await requireCtx();
  await risk.acknowledgeFlag(ctx, s(formData, "id"));
  revalidatePath("/risk");
}

export async function generateReportAction(formData: FormData) {
  const ctx = await requireCtx();
  const clientId = s(formData, "clientPrincipalId");
  const { report } = await reports.generateClientReport(ctx, clientId);
  return `/reports/${report.id}`;
}

/** ⌘K palette lookup — read-only; scoping lives in globalSearch's services. */
export async function globalSearchAction(q: string): Promise<SearchHit[]> {
  const ctx = await requireCtx();
  return globalSearch(ctx, q);
}
