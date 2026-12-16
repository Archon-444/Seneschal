import type { Approval, ApprovalDecision, Offer, Prisma, Property, SecureLink, Tenancy } from "@prisma/client";
import { prisma } from "../db";
import { type AuthzContext, AuthzError, assertSameWorkspace, hasCapability, require_, scope } from "../authz";
import { recordAudit } from "../audit";
import { recordEvidence } from "../evidence";
import { sha256Hex } from "../crypto";
import { APPROVAL_COMMENT_MAX } from "@/lib/approvalLimits";
import { createSecureLink, consumeLinkUse, validateLinkToken } from "./secureLinks";
import { renewalApprovalRequired } from "./workspace";
import { getTenancy } from "./tenancies";
import { evaluateRenewalRisk } from "./risk";

// Owner sign-off is optional unless the workspace requires it for commitments.
// The owner's attestation is the evidence (actor on the record is the link-party,
// not the agent). Zero enum churn: LinkPurpose.APPROVAL, the Approval model, and
// APPROVAL_REQUESTED/GRANTED/REJECTED were reserved in schema v1.

export interface OfferApprovalSnapshot {
  offerId: string;
  version: number;
  party: string;
  annualRent: number;
  paymentSchedule: string;
  paymentMethod: string | null;
  termMonths: number | null;
  startDate?: string;
  endDate?: string;
  tenancyId: string | null;
  propertyId: string | null;
  community: string | null;
  building: string | null;
  unitNo: string | null;
}

/** Canonical snapshot hashed onto Approval.payloadHash ("exactly what was approved"). */
export function offerApprovalSnapshot(
  offer: Pick<Offer, "id" | "version" | "party" | "annualRent" | "paymentSchedule" | "paymentMethod" | "termMonths" | "tenancyId"> &
    Partial<Pick<Offer, "startDate" | "proposedStartDate" | "proposedEndDate">>,
  property?: { id: string; community: string; building: string | null; unitNo: string | null } | null,
): OfferApprovalSnapshot {
  const start = offer.proposedStartDate ?? offer.startDate;
  return {
    offerId: offer.id,
    version: offer.version,
    party: offer.party,
    annualRent: Number(offer.annualRent),
    paymentSchedule: offer.paymentSchedule,
    paymentMethod: offer.paymentMethod,
    termMonths: offer.termMonths,
    // Preserve existing hashes for offers without explicit dates.
    ...(start ? { startDate: start.toISOString() } : {}),
    ...(offer.proposedEndDate ? { endDate: offer.proposedEndDate.toISOString() } : {}),
    tenancyId: offer.tenancyId,
    propertyId: property?.id ?? null,
    community: property?.community ?? null,
    building: property?.building ?? null,
    unitNo: property?.unitNo ?? null,
  };
}

const SIGNABLE: ReadonlySet<string> = new Set(["SENT", "COUNTERED", "ACCEPTED"]);

/** Open pending = not yet decided and not superseded by a later request. */
const OPEN_PENDING = { decision: null, decidedAt: null } as const;

function clampApprovalComment(comment?: string): string | undefined {
  const trimmed = comment?.trim();
  if (!trimmed) return undefined;
  return trimmed.length > APPROVAL_COMMENT_MAX ? trimmed.slice(0, APPROVAL_COMMENT_MAX) : trimmed;
}

// Reissues and decisions acquire locks in the same order, before touching a
// link or pending approval. This also serialises against changes of terms.
async function lockOffer(tx: Prisma.TransactionClient, workspaceId: string, id: string) {
  // scope-audit: exact offer and workspace from the scoped request or validated approval token.
  await tx.$queryRaw`SELECT o.id FROM "Offer" o
    JOIN "Tenancy" t ON t.id = o."tenancyId" AND t."workspaceId" = o."workspaceId"
    JOIN "Property" p ON p.id = t."propertyId" AND p."workspaceId" = o."workspaceId"
    WHERE o.id = ${id} AND o."workspaceId" = ${workspaceId}
    FOR UPDATE OF o FOR SHARE OF t, p`;
}

async function signableTerms(db: Prisma.TransactionClient, workspaceId: string, id: string) {
  // scope-audit: scoped internal request or validated APPROVAL link, always within its workspace.
  const offer = await db.offer.findFirst({ where: { workspaceId, id } });
  if (!offer?.tenancyId || !SIGNABLE.has(offer.status)) return null;
  const tenancy = await db.tenancy.findFirst({
    where: { workspaceId, id: offer.tenancyId, archivedAt: null, property: { workspaceId, archivedAt: null } },
    include: { property: true },
  });
  if (!tenancy) return null;
  let currentAnnualRent: number | null = null;
  if (offer.renewalCaseId) {
    const current = await db.renewalCase.findFirst({
      where: {
        id: offer.renewalCaseId, workspaceId, tenancyId: tenancy.id, propertyId: tenancy.propertyId,
        currentOfferId: offer.id, archivedAt: null, status: { notIn: ["RENEWED", "DECLINED", "LAPSED"] },
      },
      select: { currentRentSnapshot: true },
    });
    if (!current) return null;
    currentAnnualRent = Number(current.currentRentSnapshot);
  }
  const ownerId = tenancy.landlordContactId ?? tenancy.property.ownerContactId;
  if (!ownerId || !await db.contact.findFirst({
    where: { id: ownerId, workspaceId, kind: "OWNER", archivedAt: null }, select: { id: true },
  })) return null;
  const payloadHash = sha256Hex(JSON.stringify(offerApprovalSnapshot(offer, tenancy.property)));
  return { offer, tenancy, ownerId, payloadHash, currentAnnualRent };
}

export async function requestOwnerApproval(
  ctx: AuthzContext,
  input: { offerId: string; contactId: string },
) {
  require_(ctx, "renewals.decide");
  const original = await prisma.offer.findUnique({ where: { id: input.offerId } });
  assertSameWorkspace(ctx, original);
  if (!original?.tenancyId) throw new AuthzError("Not a renewal offer", 422);
  await getTenancy(ctx, original.tenancyId);
  return prisma.$transaction(async (tx) => {
    await lockOffer(tx, ctx.workspaceId, input.offerId);
    const terms = await signableTerms(tx, ctx.workspaceId, input.offerId);
    if (!terms || terms.offer.tenancyId !== original.tenancyId || input.contactId !== terms.ownerId) {
      throw new AuthzError("Check the current offer and recorded owner before requesting sign-off.", 422);
    }
    const { offer, tenancy, payloadHash } = terms;
    // Re-request: close prior open pending rows (decidedAt set, decision left
    // null — not a reject) and revoke unused APPROVAL links so decide cannot
    // claim a stale row. The new APPROVAL_REQUESTED supersedes the previous.
    const priorRequested = await tx.evidenceEvent.findFirst({
      where: {
        workspaceId: ctx.workspaceId,
        type: "APPROVAL_REQUESTED",
        scopeType: "OFFER",
        scopeId: offer.id,
      },
      orderBy: { createdAt: "desc" },
    });
    await tx.approval.updateMany({
      where: {
        workspaceId: ctx.workspaceId,
        subjectType: "offer",
        subjectId: offer.id,
        ...OPEN_PENDING,
      },
      data: { decidedAt: new Date() },
    });
    await tx.secureLink.updateMany({
      where: {
        workspaceId: ctx.workspaceId,
        purpose: "APPROVAL",
        scopeType: "OFFER",
        scopeId: offer.id,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    const approval = await tx.approval.create({
      data: {
        workspaceId: ctx.workspaceId,
        subjectType: "offer",
        subjectId: offer.id,
        requestedOfContactId: input.contactId,
        payloadHash,
        createdAt: new Date(),
        decision: null,
        decidedAt: null,
      },
    });
    const link = await createSecureLink(ctx, {
      purpose: "APPROVAL",
      scopeType: "OFFER",
      scopeId: offer.id,
      contactId: input.contactId,
      maxUses: 1,
      requiredCapability: "renewals.decide",
    }, tx);
    await recordEvidence({
      workspaceId: ctx.workspaceId,
      type: "APPROVAL_REQUESTED",
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      scopeType: "OFFER",
      scopeId: offer.id,
      tenancyId: offer.tenancyId,
      propertyId: tenancy.propertyId,
      payload: { approvalId: approval.id, linkId: link.linkId, version: offer.version },
      supersedesId: priorRequested?.id ?? null,
    }, tx);
    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "approval.request",
      objectType: "Approval",
      objectId: approval.id,
    }, tx);
    return { approvalId: approval.id, url: link.url };
  });
}

async function pendingTerms(db: Prisma.TransactionClient, link: SecureLink) {
  if (link.purpose !== "APPROVAL" || link.scopeType !== "OFFER" || !link.contactId) return null;
  const { workspaceId, scopeId } = link;
  const terms = await signableTerms(db, workspaceId, scopeId);
  if (!terms || terms.ownerId !== link.contactId) return null;
  const approval = await db.approval.findFirst({
    where: {
      workspaceId, subjectType: "offer", subjectId: scopeId, ...OPEN_PENDING,
      requestedOfContactId: terms.ownerId, payloadHash: terms.payloadHash,
    },
  });
  if (!approval) return null;
  const request = await db.evidenceEvent.findFirst({
    where: {
      workspaceId, type: "APPROVAL_REQUESTED", scopeType: "OFFER", scopeId,
      payload: { path: ["approvalId"], equals: approval.id },
    },
    select: { payload: true },
  });
  // Older requests predate the explicit link reference. Their live link must
  // still match the contact, scope, version and payload above.
  const binding = (request?.payload as { linkId?: string } | null)?.linkId;
  if (binding && binding !== link.id) return null;
  return { ...terms, approval };
}

function matchesRequest(request: Pick<Approval, "requestedOfContactId" | "payloadHash">, ownerId: string, hash: string) {
  return request.requestedOfContactId === ownerId && request.payloadHash === hash;
}

type ApprovalCandidate = {
  offer: Offer;
  tenancy: Pick<Tenancy, "landlordContactId"> & { property: Property };
  currentOfferId: string | null;
};

/** Presentation only. Inputs come from the scoped renewal queries. Look up
 * decisions in batches so a large Desk does not issue a query per offer.
 * The transaction still verifies the current terms independently. */
export async function offersNeedingApproval(ctx: AuthzContext, candidates: ApprovalCandidate[]) {
  const blocked = new Set<string>();
  if (!candidates.length || !hasCapability(ctx, "renewals.decide") || !await renewalApprovalRequired(ctx)) return blocked;
  const { workspaceId } = scope(ctx);
  const ownerOf = ({ tenancy }: ApprovalCandidate) => tenancy.landlordContactId ?? tenancy.property.ownerContactId;
  const [requests, owners] = await Promise.all([
    prisma.approval.findMany({
      where: { workspaceId, subjectType: "offer", subjectId: { in: candidates.map(({ offer }) => offer.id) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      distinct: ["subjectId"],
      select: { subjectId: true, requestedOfContactId: true, payloadHash: true, decision: true },
    }),
    prisma.contact.findMany({
      where: { workspaceId, id: { in: candidates.flatMap((c) => ownerOf(c) ?? []) }, kind: "OWNER", archivedAt: null },
      select: { id: true },
    }),
  ]);
  const active = new Set(owners.map((owner) => owner.id));
  const latest = new Map(requests.map((request) => [request.subjectId, request]));
  for (const candidate of candidates) {
    const { offer, tenancy, currentOfferId } = candidate;
    const ownerId = ownerOf(candidate);
    const request = latest.get(offer.id);
    if (offer.id !== currentOfferId || !SIGNABLE.has(offer.status) || tenancy.property.archivedAt ||
        !ownerId || !active.has(ownerId) || request?.decision !== "APPROVED" ||
        !matchesRequest(request, ownerId, sha256Hex(JSON.stringify(offerApprovalSnapshot(offer, tenancy.property))))) {
      blocked.add(offer.id);
    }
  }
  return blocked;
}

/** Only for the current offer selected by the scoped renewal workspace. */
export async function ownerSignOffStatus(ctx: AuthzContext, offerId: string) {
  require_(ctx, "renewals.decide");
  const { workspaceId } = scope(ctx);
  return approvalStatus(prisma, workspaceId, offerId);
}

/** Reads and commitments share the same definition of current sign-off. */
async function approvalStatus(db: Prisma.TransactionClient, workspaceId: string, offerId: string) {
  // scope-audit: workspace scoped by ownerSignOffStatus or the authorised renewal transaction.
  const terms = await signableTerms(db, workspaceId, offerId);
  if (!terms) return "Unavailable";
  const latest = await db.approval.findFirst({
    where: { workspaceId, subjectType: "offer", subjectId: offerId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!latest) return "Not requested";
  if (!matchesRequest(latest, terms.ownerId, terms.payloadHash)) return "Out of date";
  if (latest.decision) return latest.decision === "APPROVED" ? "Approved" : "Rejected";
  const live = await db.secureLink.findFirst({
    where: {
      workspaceId, purpose: "APPROVAL", scopeType: "OFFER", scopeId: offerId,
      contactId: terms.ownerId, revokedAt: null, expiresAt: { gt: new Date() }, useCount: 0,
    },
    select: { id: true },
  });
  return live && !latest.decidedAt ? "Pending" : "Link inactive";
}

/** Linearise policy changes with commitments. Hold the offer and owner records
 * until commit so a replacement request or decision cannot race this check. */
export async function enforceOwnerApproval(tx: Prisma.TransactionClient, workspaceId: string, offerId: string) {
  // scope-audit: called inside scoped renewal writes, never from a public link.
  const [policy] = await tx.$queryRaw<{ required: boolean }[]>`
    SELECT "requireRenewalOwnerApproval" AS required FROM "Workspace" WHERE id = ${workspaceId} FOR SHARE
  `;
  if (!policy) throw new AuthzError("Workspace unavailable", 404);
  if (!policy.required) return;
  await lockOffer(tx, workspaceId, offerId);
  if (await approvalStatus(tx, workspaceId, offerId) !== "Approved") {
    throw new AuthzError("Owner sign-off is required for the current renewal terms. Review the Terms tab.", 409);
  }
}

export async function getApprovalForLink(link: SecureLink) {
  // scope-audit: reload the validated token's live row to catch reissue after validation.
  if (link.purpose !== "APPROVAL" || link.scopeType !== "OFFER" || link.revokedAt) return null;
  const live = await prisma.secureLink.findFirst({
    where: { id: link.id, workspaceId: link.workspaceId, revokedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!live || live.scopeId !== link.scopeId || live.contactId !== link.contactId || (live.maxUses != null && live.useCount >= live.maxUses)) return null;
  const terms = await pendingTerms(prisma, live);
  if (!terms) return null;
  const { offer, tenancy, approval, currentAnnualRent } = terms;
  const workspace = await prisma.workspace.findFirst({
    where: { id: live.workspaceId, suspendedAt: null, archivedAt: null },
    select: { name: true },
  });
  if (!workspace) return null;
  const p = tenancy.property;
  return {
    approvalId: approval.id, offerId: offer.id, version: offer.version, party: offer.party,
    annualRent: Number(offer.annualRent), currentAnnualRent, requester: workspace.name,
    paymentSchedule: offer.paymentSchedule,
    paymentMethod: offer.paymentMethod, termMonths: offer.termMonths,
    startDate: offer.proposedStartDate ?? offer.startDate, endDate: offer.proposedEndDate,
    unit: [p.community, p.building, p.unitNo].filter(Boolean).join(" · "),
  };
}

export async function decideApprovalViaLink(token: string, decision: ApprovalDecision, comment?: string) {
  const validation = await validateLinkToken(token);
  const unavailable = () => new AuthzError("This link is no longer available.", 400);
  if (!validation.ok || validation.link.purpose !== "APPROVAL" || validation.link.scopeType !== "OFFER") throw unavailable();
  const link = validation.link;
  const result = await prisma.$transaction(async (tx) => {
    await lockOffer(tx, link.workspaceId, link.scopeId);
    const terms = await pendingTerms(tx, link);
    if (!terms || !(await consumeLinkUse(link.id, tx)).consumed) throw unavailable();
    const { offer, approval, tenancy } = terms;
    const decidedAt = new Date();
    const claim = await tx.approval.updateMany({
      where: { id: approval.id, workspaceId: link.workspaceId, ...OPEN_PENDING },
      data: { decision, decidedAt },
    });
    if (claim.count !== 1) throw new AuthzError("Already decided", 409);
    const note = clampApprovalComment(comment);
    await recordEvidence({
      workspaceId: link.workspaceId,
      type: decision === "APPROVED" ? "APPROVAL_GRANTED" : "APPROVAL_REJECTED",
      actorType: "TENANT_LINK",
      actorId: null,
      scopeType: "OFFER",
      scopeId: offer.id,
      tenancyId: offer.tenancyId,
      propertyId: tenancy.propertyId,
      payload: {
        viaLink: true, decision, approvalId: approval.id, offerVersion: offer.version,
        offerStatus: offer.status, ...(note ? { comment: note } : {}),
      },
    }, tx);
    return { approvalId: approval.id, renewalCaseId: offer.renewalCaseId, decidedAt };
  });
  if (result.renewalCaseId) {
    // Risk refresh is downstream of the durable record. A failure must not
    // hide the receipt for a decision whose one-time link was already used.
    try {
      await evaluateRenewalRisk(result.renewalCaseId);
    } catch {
      console.warn("[owner-approval] risk refresh failed after decision commit", { approvalId: result.approvalId });
    }
  }
  return { approvalId: result.approvalId, decision, recordedAt: result.decidedAt.toISOString() };
}
