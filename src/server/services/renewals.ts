import { Prisma, type NoticeStatus, type OfferParty, type OfferStatus, type RenewalStatus, type SecureLink, type ServiceMethod, type TenancyStatus } from "@prisma/client";
import { z } from "zod";
import { sha256Hex } from "../crypto";
import { assertReadable } from "./contactScope";
import { prisma } from "../db";
import { type AuthzContext, AuthzError, assertSameWorkspace, hasCapability, isDelegateRole, require_, scope } from "../authz";
import { recordAudit } from "../audit";
import { recordEvidence } from "../evidence";
import { deliveryStatus, type DeliveryStatus } from "../notify/delivery";
import { notify } from "../notify";
import { evaluateRenewalRisk, evaluateRiskForTenancy } from "./risk";
import { evenChequeSchedule } from "./payments";
import { agreedChequeCount, successorDates } from "./renewalTerms";
import { regenerateDeadlinesForTenancy, settleRenewalDeadlines } from "./deadlines";
import { inIds, resolveClientScopeIds } from "./clientScope";
import { resolveDelegateScopeIds } from "./delegateScope";
import { createSecureLink, consumeLinkUse } from "./secureLinks";
import { enforceOwnerApproval, offersNeedingApproval } from "./approvals";
import { getTenancy, lockTenancyWrites, setTenancyStatus, validateTenancyWrite } from "./tenancies";
import { deriveRenewalNextAction, withOwnerApproval, type RenewalNextAction } from "./renewalNextAction";
import { DECREE_43_CALCULATOR_VERSION, decree43, type RentPositionResult } from "../calculators/rent";
import {
  contractExpiry,
  daysBetween,
  noticeGate,
  renewalDate,
  toUtcDateOnly,
  todayInDubai,
} from "../calculators/dates";

// Renewal Risk Desk (decision support). A renewal is driven by two facts: how
// close the notice gate is, and where the rent sits against the Decree 43 ceiling estimate
// ceiling. RenewalCase tracks the workflow; RentIndexCapture is the captured DLD
// reference. Every figure here is an estimate for review — not legal advice.

const TERMINAL: RenewalStatus[] = ["RENEWED", "DECLINED", "LAPSED"];

function addDaysUtc(d: Date, days: number): Date {
  const r = toUtcDateOnly(d);
  r.setUTCDate(r.getUTCDate() + days);
  return r;
}

/** Open (or return the existing) renewal case for a tenancy. */
export async function openRenewalCase(ctx: AuthzContext, tenancyId: string) {
  require_(ctx, "renewals.write");
  const tenancy = await getTenancy(ctx, tenancyId); // enforces workspace + client scope

  const existing = await prisma.renewalCase.findFirst({
    where: { workspaceId: ctx.workspaceId, tenancyId, status: { notIn: TERMINAL } },
  });
  if (existing) return existing;

  const gate = noticeGate(tenancy!.endDate, tenancy!.noticePeriodDays);
  const renewal = renewalDate(tenancy!.endDate);
  let created: Awaited<ReturnType<typeof prisma.renewalCase.create>>;
  try {
    created = await prisma.renewalCase.create({
      data: {
        workspaceId: ctx.workspaceId,
        tenancyId,
        propertyId: tenancy!.propertyId,
        status: "ASSESSING",
        currentRentSnapshot: tenancy!.annualRent,
        noticeGateAt: gate.date,
        expiresAt: contractExpiry(tenancy!.endDate).date,
        renewalDate: renewal.date,
        createdById: ctx.userId,
      },
    });
  } catch (e) {
    // A concurrent open won the race; the RenewalCase_active_unique partial index
    // rejected this duplicate. Return the winner's case so the "open or return
    // existing" contract holds under concurrency, without emitting a second
    // RENEWAL_ASSESSMENT_CREATED.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const winner = await prisma.renewalCase.findFirst({
        where: { workspaceId: ctx.workspaceId, tenancyId, status: { notIn: TERMINAL } },
      });
      if (winner) return winner;
    }
    throw e;
  }
  await recordEvidence({
    workspaceId: ctx.workspaceId,
    type: "RENEWAL_ASSESSMENT_CREATED",
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    scopeType: "RENEWAL_CASE",
    scopeId: created.id,
    tenancyId,
    propertyId: tenancy!.propertyId,
    payload: { currentRent: Number(tenancy!.annualRent) },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    verb: "renewal.open",
    objectType: "RenewalCase",
    objectId: created.id,
  });
  return created;
}

export interface CaptureIndexInput {
  tenancyId: string;
  marketRentAvg: number;
  capturedAt?: Date;
  source?: string;
  /** PR6: the index family this figure came from (DLD's 2025 Smart Rental Index,
   *  the legacy RERA tool, or a manual concierge capture). Defaults to the live
   *  index for new captures. */
  indexSource?: "SMART_RENTAL_INDEX_2025" | "RERA_INDEX_LEGACY" | "MANUAL_CONCIERGE";
  /** PR6: optional comparable basis (community/building/size/bedrooms used to
   *  read the index), persisted verbatim so the capture is reproducible. */
  comparableBasis?: Record<string, unknown>;
  /** PR6: optional pointer to the source artefact (URL/screenshot id/reference). */
  sourceRef?: Record<string, unknown>;
  note?: string;
}

/**
 * Record a manually-captured market-rent index figure against a tenancy.
 *
 * PR6: the capture now persists its decree-43 derivation IN THE SAME ROW, stamped
 * with the live calculator version — so a renewal report can cite the figure AND
 * the math that yielded permittedNewRentMax without re-running anything. The
 * computed fields go ONLY into contemporaneous captures; older rows (pre-PR6)
 * keep their backfill NULLs and are rendered distinctly.
 *
 * The evidence row is stamped at the capture moment (createdAt defaults to now),
 * not batched against a later renewal-pipeline step — emit-at-the-real-moment is
 * the whole point of an append-only timeline.
 */
export async function captureRentIndex(ctx: AuthzContext, input: CaptureIndexInput) {
  require_(ctx, "renewals.write");
  if (!(input.marketRentAvg > 0)) {
    throw new AuthzError("Market rent must be a positive amount", 422);
  }
  const tenancy = await getTenancy(ctx, input.tenancyId); // enforces workspace + client scope

  // PR-pilot provenance gate: an OFFICIAL index capture (DLD Smart Rental Index /
  // legacy RERA) must cite a source artefact (sourceRef) — the URL, screenshot id,
  // or reference that backs the figure. Without an official source + artefact this
  // is a concierge estimate: force MANUAL_CONCIERGE and a visibly provisional
  // label, never silently presenting it as DLD-sourced.
  const officialSources = new Set(["SMART_RENTAL_INDEX_2025", "RERA_INDEX_LEGACY"]);
  const claimedOfficial = input.indexSource != null && officialSources.has(input.indexSource);
  const hasArtefact = !!input.sourceRef && Object.keys(input.sourceRef).length > 0;
  if (claimedOfficial && !hasArtefact) {
    throw new AuthzError(
      "An official index capture must cite a source artefact (sourceRef) — e.g. the index URL, screenshot id, or reference",
      422,
    );
  }
  const isOfficial = claimedOfficial && hasArtefact;
  const indexSource = isOfficial ? input.indexSource! : "MANUAL_CONCIERGE";
  const source = isOfficial
    ? input.source?.trim() || "DLD Smart Rental Index"
    : "Manual concierge estimate (awaiting verification)";

  // PR6 provenance: compute permittedNewRentMax at capture time, against the
  // tenancy's annualRent AS IT STANDS NOW. This figure is the snapshot — it must
  // not be recomputed later from a changed rent, or the row would lie about what
  // was known at capture moment.
  const position = decree43(Number(tenancy!.annualRent), input.marketRentAvg);

  const capture = await prisma.rentIndexCapture.create({
    data: {
      workspaceId: ctx.workspaceId,
      tenancyId: input.tenancyId,
      propertyId: tenancy!.propertyId,
      marketRentAvg: new Prisma.Decimal(input.marketRentAvg),
      source,
      capturedAt: input.capturedAt ?? new Date(),
      capturedById: ctx.userId,
      note: input.note ?? null,
      // PR6 fields
      indexSource,
      gapPct: new Prisma.Decimal(position.gapPct),
      permittedPct: position.bandPct,
      permittedNewRentMax: new Prisma.Decimal(position.ceiling),
      calculatorVersion: DECREE_43_CALCULATOR_VERSION,
      comparableBasis: (input.comparableBasis as Prisma.InputJsonValue | undefined) ?? undefined,
      sourceRef: (input.sourceRef as Prisma.InputJsonValue | undefined) ?? undefined,
      // backfilledAt stays NULL — this is a contemporaneous capture.
    },
  });
  await recordEvidence({
    workspaceId: ctx.workspaceId,
    type: "INDEX_CAPTURED",
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    scopeType: "TENANCY",
    scopeId: input.tenancyId,
    tenancyId: input.tenancyId,
    propertyId: tenancy!.propertyId,
    payload: {
      marketRentAvg: input.marketRentAvg,
      source: capture.source,
      indexSource: capture.indexSource,
      permittedPct: position.bandPct,
      permittedNewRentMax: position.ceiling,
      calculatorVersion: DECREE_43_CALCULATOR_VERSION,
    },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    verb: "renewal.capture_index",
    objectType: "RentIndexCapture",
    objectId: capture.id,
  });
  return capture;
}

export interface OfferView {
  id: string;
  version: number;
  party: OfferParty;
  annualRent: number;
  paymentSchedule: string;
  paymentMethod: string | null;
  termMonths: number | null;
  proposedStartDate: Date | null;
  proposedEndDate: Date | null;
  status: OfferStatus;
  note: string | null;
  createdAt: Date;
  sentToTenant: boolean;
  sentToTenantAt: Date | null;
  emailStatus: DeliveryStatus | null;
  emailAttempts: { at: Date; status: DeliveryStatus }[];
  permittedMaxSnapshot: number | null;
  indexCitation: {
    source: string | null;
    capturedAt: string | null;
    calculatorVersion: string | null;
    provisional: boolean;
  } | null;
}

function normalizedOfferCitation(value: Prisma.JsonValue | null): OfferView["indexCitation"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const citation = value as Record<string, Prisma.JsonValue>;
  return {
    source: typeof citation.source === "string" ? citation.source : null,
    capturedAt: typeof citation.capturedAt === "string" ? citation.capturedAt : null,
    calculatorVersion: typeof citation.calculatorVersion === "string" ? citation.calculatorVersion : null,
    provisional: citation.provisional === true,
  };
}

export interface RenewalRisk {
  tenancy: NonNullable<Awaited<ReturnType<typeof getTenancy>>>;
  noticeGateAt: Date;
  expiresAt: Date;
  renewalDate: Date;
  daysToGate: number;
  gatePassed: boolean;
  latestIndex: { marketRentAvg: number; capturedAt: Date; source: string; isBenchmark: boolean; provisional: boolean } | null;
  position: RentPositionResult | null;
  renewalCase: {
    id: string;
    status: RenewalStatus;
    decidedOfferId: string | null;
    renewedTenancyId: string | null;
    createdAt: Date;
  } | null;
  /** The most recent notice on the case — drives the serve/confirm UI. A
   *  SERVICE_RECORDED_PENDING_EVIDENCE status means service was logged without
   *  proof and the case did NOT advance. */
  currentNotice: {
    id: string;
    status: NoticeStatus;
    serviceMethod: ServiceMethod | null;
    generatedAt: Date;
    approvedAt: Date | null;
    servedAt: Date | null;
    docId: string | null;
    serviceRef: string | null;
    attestedAt: Date | null;
  } | null;
  offers: OfferView[];
  deliveryReview: DeliveryReview | null;
  nextAction: RenewalNextAction;
}

export interface EffectiveIndex {
  marketRentAvg: number;
  capturedAt: Date;
  source: string;
  isBenchmark: boolean;
  /** A manual concierge estimate awaiting verification (not an official source). */
  provisional: boolean;
}

/** Benchmark fallback precedence — the single source of truth for both the
 *  per-tenancy resolver and the pipeline's batch pick: a building-specific
 *  capture wins over the community-wide (building null) one; among equals the
 *  latest wins. `candidates` must be ordered capturedAt desc. */
function pickBenchmark<T extends { community: string; building: string | null }>(
  candidates: T[],
  community: string,
  building: string | null,
): T | null {
  if (building) {
    const b = candidates.find((x) => x.community === community && x.building === building);
    if (b) return b;
  }
  return candidates.find((x) => x.community === community && x.building === null) ?? null;
}

/** Latest benchmark for a community(+building), applying {@link pickBenchmark}. */
async function resolveBenchmark(workspaceId: string, community: string, building: string | null) {
  const candidates = await prisma.rentIndexBenchmark.findMany({
    where: { workspaceId, community, OR: [{ building }, { building: null }] },
    orderBy: { capturedAt: "desc" },
  });
  return pickBenchmark(candidates, community, building);
}

/** Resolve the index figure that applies to a tenancy — the single source of
 *  truth for every surface (report, pipeline, property/client pages) and the
 *  notice-gate alert. Precedence: tenancy-specific RentIndexCapture →
 *  building benchmark → community benchmark → none. */
export async function resolveEffectiveIndex(
  workspaceId: string,
  tenancyId: string,
  property?: { community: string; building: string | null } | null,
): Promise<EffectiveIndex | null> {
  const capture = await prisma.rentIndexCapture.findFirst({
    where: { workspaceId, tenancyId },
    orderBy: { capturedAt: "desc" },
  });
  if (capture) {
    return {
      marketRentAvg: Number(capture.marketRentAvg),
      capturedAt: capture.capturedAt,
      source: capture.source,
      isBenchmark: false,
      provisional: capture.indexSource === "MANUAL_CONCIERGE",
    };
  }
  if (property?.community) {
    const benchmark = await resolveBenchmark(workspaceId, property.community, property.building ?? null);
    if (benchmark) {
      return {
        marketRentAvg: Number(benchmark.marketRentAvg),
        capturedAt: benchmark.capturedAt,
        source: benchmark.source,
        isBenchmark: true,
        provisional: false,
      };
    }
  }
  return null;
}

export interface BenchmarkInput {
  community: string;
  building?: string;
  marketRentAvg: number;
  capturedAt?: Date;
  source?: string;
  note?: string;
}

/** Capture a community/building index benchmark reusable across units. */
export async function captureBenchmark(ctx: AuthzContext, input: BenchmarkInput) {
  require_(ctx, "renewals.write");
  if (!(input.marketRentAvg > 0)) throw new AuthzError("Market rent must be a positive amount", 422);
  if (!input.community.trim()) throw new AuthzError("Community is required", 422);

  const benchmark = await prisma.rentIndexBenchmark.create({
    data: {
      workspaceId: ctx.workspaceId,
      community: input.community.trim(),
      building: input.building?.trim() || null,
      marketRentAvg: new Prisma.Decimal(input.marketRentAvg),
      source: input.source?.trim() || "DLD Smart Rental Index",
      capturedAt: input.capturedAt ?? new Date(),
      capturedById: ctx.userId,
      note: input.note ?? null,
    },
  });
  await recordEvidence({
    workspaceId: ctx.workspaceId,
    type: "INDEX_CAPTURED",
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    scopeType: "WORKSPACE",
    scopeId: ctx.workspaceId,
    payload: { benchmark: true, community: benchmark.community, building: benchmark.building, marketRentAvg: input.marketRentAvg },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    verb: "renewal.capture_benchmark",
    objectType: "RentIndexBenchmark",
    objectId: benchmark.id,
  });
  return benchmark;
}

/** List captured benchmarks for the workspace (newest first). */
export async function listBenchmarks(ctx: AuthzContext) {
  require_(ctx, "renewals.read");
  return prisma.rentIndexBenchmark.findMany({
    where: { workspaceId: ctx.workspaceId },
    orderBy: { capturedAt: "desc" },
  });
}

/** Secure links record issuance. Only the matching outbound message can establish email status. */
async function offerEmailHistory(ctx: AuthzContext, offerIds: string[]) {
  const statuses = new Map<string, OfferView["emailAttempts"]>();
  if (!offerIds.length) return statuses;
  // scope-audit: only offers already resolved through getTenancy or the scoped pipeline.
  const rows = await prisma.notificationMessage.findMany({
    where: {
      workspaceId: ctx.workspaceId, relatedType: "OFFER", relatedId: { in: offerIds },
      direction: "OUTBOUND", channel: "EMAIL", templateCode: "renewal_offer_v1",
    },
    select: { relatedId: true, status: true, providerRef: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const row of rows) {
    if (!row.relatedId) continue;
    const attempts = statuses.get(row.relatedId) ?? [];
    attempts.push({ at: row.createdAt, status: deliveryStatus(row) });
    statuses.set(row.relatedId, attempts);
  }
  return statuses;
}

/** Assemble the renewal risk report for one tenancy. */
export async function getRenewalRisk(ctx: AuthzContext, tenancyId: string): Promise<RenewalRisk> {
  require_(ctx, "renewals.read");
  const tenancy = await getTenancy(ctx, tenancyId); // enforces workspace + client scope

  const [eff, renewalCase] = await Promise.all([
    resolveEffectiveIndex(ctx.workspaceId, tenancyId, tenancy!.property),
    prisma.renewalCase.findFirst({
      where: { workspaceId: ctx.workspaceId, tenancyId },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const offers = renewalCase
    ? await prisma.offer.findMany({
        where: { renewalCaseId: renewalCase.id },
        orderBy: { version: "asc" },
      })
    : [];
  const tenantLinks = offers.length
    ? await prisma.secureLink.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          purpose: "TENANT_OFFER",
          scopeType: "OFFER",
          scopeId: { in: offers.map((offer) => offer.id) },
        },
        select: { scopeId: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const sentOfferIds = new Set(tenantLinks.map((link) => link.scopeId));
  const emailStatuses = await offerEmailHistory(ctx, [...sentOfferIds]);
  const sentOfferAt = new Map(tenantLinks.map((link) => [link.scopeId, link.createdAt]));

  const currentNotice = renewalCase
    ? await prisma.notice.findFirst({
        where: { renewalCaseId: renewalCase.id },
        orderBy: { createdAt: "desc" },
      })
    : null;

  const gate = noticeGate(tenancy!.endDate, tenancy!.noticePeriodDays);
  const today = todayInDubai();
  const daysToGate = daysBetween(today, gate.date);
  const latestIndex = eff
    ? { marketRentAvg: eff.marketRentAvg, capturedAt: eff.capturedAt, source: eff.source, isBenchmark: eff.isBenchmark, provisional: eff.provisional }
    : null;
  const position = latestIndex
    ? decree43(Number(tenancy!.annualRent), latestIndex.marketRentAvg)
    : null;
  const latestOffer = offers.at(-1) ?? null;
  const needsApproval = await offersNeedingApproval(ctx, latestOffer && renewalCase ? [
    { offer: latestOffer, tenancy, currentOfferId: renewalCase.currentOfferId },
  ] : []);
  const nextAction = deriveRenewalNextAction({
    tenancyId,
    noticeGateAt: gate.date,
    daysToGate,
    gatePassed: daysToGate < 0,
    hasIndex: latestIndex != null,
    provisionalIndex: latestIndex?.provisional ?? false,
    caseStatus: renewalCase?.status ?? null,
    noticeStatus: currentNotice?.status ?? null,
    currentOffer: latestOffer
      ? {
          party: latestOffer.party,
          status: latestOffer.status,
          sentToTenant: sentOfferIds.has(latestOffer.id),
          emailStatus: emailStatuses.get(latestOffer.id)?.at(-1)?.status,
        }
      : null,
    hasAcceptedOffer: offers.some((offer) => offer.status === "ACCEPTED"),
    renewedTenancyId: renewalCase?.renewedTenancyId ?? null,
  });

  return {
    tenancy: tenancy!,
    noticeGateAt: gate.date,
    expiresAt: contractExpiry(tenancy!.endDate).date,
    renewalDate: renewalDate(tenancy!.endDate).date,
    daysToGate,
    gatePassed: daysToGate < 0,
    latestIndex,
    position,
    renewalCase: renewalCase
      ? {
          id: renewalCase.id,
          status: renewalCase.status,
          decidedOfferId: renewalCase.decidedOfferId,
          renewedTenancyId: renewalCase.renewedTenancyId,
          createdAt: renewalCase.createdAt,
        }
      : null,
    currentNotice: currentNotice
      ? {
          id: currentNotice.id,
          status: currentNotice.status,
          serviceMethod: currentNotice.serviceMethod,
          generatedAt: currentNotice.generatedAt,
          approvedAt: currentNotice.approvedAt,
          servedAt: currentNotice.servedAt,
          docId: currentNotice.docId,
          serviceRef: currentNotice.serviceRef,
          attestedAt: currentNotice.attestedAt,
        }
      : null,
    offers: offers.map((o) => ({
      id: o.id,
      version: o.version,
      party: o.party,
      annualRent: Number(o.annualRent),
      paymentSchedule: o.paymentSchedule,
      paymentMethod: o.paymentMethod,
      termMonths: o.termMonths,
      proposedStartDate: o.proposedStartDate ?? o.startDate,
      proposedEndDate: o.proposedEndDate,
      status: o.status,
      note: o.note,
      createdAt: o.createdAt,
      sentToTenant: sentOfferIds.has(o.id),
      sentToTenantAt: sentOfferAt.get(o.id) ?? null,
      emailStatus: emailStatuses.get(o.id)?.at(-1)?.status ?? null,
      emailAttempts: emailStatuses.get(o.id) ?? [],
      permittedMaxSnapshot: o.permittedMaxSnapshot != null ? Number(o.permittedMaxSnapshot) : null,
      indexCitation: normalizedOfferCitation(o.indexCitation),
    })),
    deliveryReview: nextAction.code === "REVIEW_DELIVERY" && latestOffer && renewalCase
      && !needsApproval.has(latestOffer.id) && hasCapability(ctx, "renewals.write") && hasCapability(ctx, "proofs.write")
      ? await reviewFailedDelivery(prisma, ctx, tenancyId, renewalCase.id, latestOffer.id)
      : null,
    nextAction: withOwnerApproval(nextAction, tenancyId, !!latestOffer && needsApproval.has(latestOffer.id)),
  };
}

export interface PipelineRow {
  propertyId: string;
  tenancyId: string;
  unit: string;
  ownerName: string | null;
  noticeStatus: NoticeStatus | null;
  noticeGateAt: Date;
  daysToGate: number;
  gatePassed: boolean;
  renewalDate: Date;
  currentRent: number;
  gapPct: number | null;
  valueAtRisk: number | null;
  isBenchmark: boolean;
  indexState: "MISSING" | "PROVISIONAL" | "VERIFIED";
  stage: RenewalStatus | null;
  nextAction: RenewalNextAction;
}

export type RenewalPipelineView =
  | "all"
  | "urgent"
  | "missing-index"
  | "awaiting-evidence"
  | "awaiting-tenant"
  | "ready-to-complete"
  | "completed";

export type RenewalPipelineSort = "notice-gate" | "renewal-date" | "urgency" | "uplift" | "property";

/** Tenancies approaching renewal (or with an open case), with computed position. */
export async function listRenewalPipeline(
  ctx: AuthzContext,
  opts?: {
    withinDays?: number;
    clientPrincipalId?: string;
    view?: RenewalPipelineView;
    sort?: RenewalPipelineSort;
  },
): Promise<PipelineRow[]> {
  require_(ctx, "renewals.read");
  const within = opts?.withinDays ?? 120;
  const today = todayInDubai();
  const horizon = addDaysUtc(today, within);

  // Restrict to a client's tenancies: a CLIENT_VIEWER is always locked to its own
  // client; a fiduciary may pass an explicit clientPrincipalId (mirrors listDeadlines);
  // a delegate (MANAGING_AGENT) is locked to its assigned clients' tenancies.
  let scopedTenancyIds: string[] | null = null;
  if (isDelegateRole(ctx.role)) {
    scopedTenancyIds = (await resolveDelegateScopeIds(ctx)).tenancyIds;
  } else {
    const effectiveClientId = ctx.clientPrincipalId ?? opts?.clientPrincipalId ?? null;
    if (effectiveClientId) {
      const ids = await resolveClientScopeIds(ctx.workspaceId, effectiveClientId);
      scopedTenancyIds = ids.tenancyIds;
    }
  }
  // A delegate cannot call the fail-closed scope() — build the workspace filter directly.
  const wsFilter = isDelegateRole(ctx.role) ? { workspaceId: ctx.workspaceId } : scope(ctx);

  // Keep the latest case per tenancy. Active cases stay in the pipeline beyond
  // the horizon; the completed view also keeps terminal cases discoverable.
  const cases = await prisma.renewalCase.findMany({
    where: { workspaceId: ctx.workspaceId, archivedAt: null },
    select: { id: true, tenancyId: true, status: true, currentOfferId: true, decidedOfferId: true, renewedTenancyId: true },
    orderBy: { updatedAt: "desc" },
  });
  const caseByTenancy = new Map<string, (typeof cases)[number]>();
  for (const renewalCase of cases) {
    if (!caseByTenancy.has(renewalCase.tenancyId)) caseByTenancy.set(renewalCase.tenancyId, renewalCase);
  }
  const retainedCaseTenancyIds = [...caseByTenancy.values()]
    .filter((renewalCase) => !TERMINAL.includes(renewalCase.status) || opts?.view === "completed")
    .map((renewalCase) => renewalCase.tenancyId);

  const tenancies = await prisma.tenancy.findMany({
    where: {
      ...wsFilter,
      archivedAt: null,
      ...(scopedTenancyIds ? { id: inIds(scopedTenancyIds) } : {}),
      OR: [
        { endDate: { lte: horizon } },
        { id: { in: retainedCaseTenancyIds } },
      ],
    },
    include: { property: true },
    orderBy: { endDate: "asc" },
  });

  if (tenancies.length === 0) return [];

  // Owner display names (Property has clientPrincipalId but no relation).
  const clientIds = [...new Set(tenancies.map((t) => t.property.clientPrincipalId).filter(Boolean))] as string[];
  const clients = clientIds.length
    ? await prisma.clientPrincipal.findMany({
        where: { id: { in: clientIds } },
        select: { id: true, displayName: true },
      })
    : [];
  const clientName = new Map(clients.map((c) => [c.id, c.displayName]));

  // Latest index capture per tenancy.
  const captures = await prisma.rentIndexCapture.findMany({
    where: { workspaceId: ctx.workspaceId, tenancyId: { in: tenancies.map((t) => t.id) } },
    orderBy: { capturedAt: "desc" },
  });
  const latestByTenancy = new Map<string, (typeof captures)[number]>();
  for (const c of captures) if (!latestByTenancy.has(c.tenancyId)) latestByTenancy.set(c.tenancyId, c);

  // Benchmarks for fallback in one query; pickBenchmark applies the shared
  // precedence per tenancy (no per-tenancy DB round-trip).
  const benchmarks = await prisma.rentIndexBenchmark.findMany({
    where: { workspaceId: ctx.workspaceId },
    orderBy: { capturedAt: "desc" },
  });
  const caseIds = tenancies
    .map((tenancy) => caseByTenancy.get(tenancy.id)?.id)
    .filter((id): id is string => !!id);
  const [notices, offers] = caseIds.length
    ? await Promise.all([
        prisma.notice.findMany({
          where: { workspaceId: ctx.workspaceId, renewalCaseId: { in: caseIds }, archivedAt: null },
          orderBy: { createdAt: "desc" },
        }),
        prisma.offer.findMany({
          where: { workspaceId: ctx.workspaceId, renewalCaseId: { in: caseIds } },
          orderBy: { version: "desc" },
        }),
      ])
    : [[], []];
  const noticeByCase = new Map<string, (typeof notices)[number]>();
  for (const notice of notices) {
    if (!noticeByCase.has(notice.renewalCaseId)) noticeByCase.set(notice.renewalCaseId, notice);
  }
  const offerByCase = new Map<string, (typeof offers)[number]>();
  const acceptedCaseIds = new Set<string>();
  for (const offer of offers) {
    if (offer.renewalCaseId && !offerByCase.has(offer.renewalCaseId)) offerByCase.set(offer.renewalCaseId, offer);
    if (offer.renewalCaseId && offer.status === "ACCEPTED") acceptedCaseIds.add(offer.renewalCaseId);
  }
  const offerIds = offers.map((offer) => offer.id);
  const tenantLinks = offerIds.length
    ? await prisma.secureLink.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          purpose: "TENANT_OFFER",
          scopeType: "OFFER",
          scopeId: { in: offerIds },
        },
        select: { scopeId: true },
      })
    : [];
  const sentOfferIds = new Set(tenantLinks.map((link) => link.scopeId));
  const emailStatuses = await offerEmailHistory(ctx, [...sentOfferIds]);

  const needsApproval = await offersNeedingApproval(ctx, tenancies.flatMap((tenancy) => {
    const current = caseByTenancy.get(tenancy.id);
    if (!current || TERMINAL.includes(current.status)) return [];
    const offer = offerByCase.get(current.id);
    return offer ? [{ offer, tenancy, currentOfferId: current.currentOfferId }] : [];
  }));

  let rows: PipelineRow[] = tenancies.map((t) => {
    const gate = noticeGate(t.endDate, t.noticePeriodDays);
    const daysToGate = daysBetween(today, gate.date);
    const p = t.property;
    const latest = latestByTenancy.get(t.id);
    let isBenchmark = false;
    let provisionalIndex = latest?.indexSource === "MANUAL_CONCIERGE";
    let marketRentAvg: number | null = latest ? Number(latest.marketRentAvg) : null;
    if (marketRentAvg == null) {
      const b = pickBenchmark(benchmarks, p.community, p.building ?? null);
      if (b) {
        marketRentAvg = Number(b.marketRentAvg);
        isBenchmark = true;
        provisionalIndex = false;
      }
    }
    const position = marketRentAvg != null ? decree43(Number(t.annualRent), marketRentAvg) : null;
    const unit = [p.community, p.building, p.unitNo].filter(Boolean).join(" · ");
    const renewalCase = caseByTenancy.get(t.id) ?? null;
    const notice = renewalCase ? noticeByCase.get(renewalCase.id) ?? null : null;
    const offer = renewalCase ? offerByCase.get(renewalCase.id) ?? null : null;
    const nextAction = deriveRenewalNextAction({
      tenancyId: t.id,
      noticeGateAt: gate.date,
      daysToGate,
      gatePassed: daysToGate < 0,
      hasIndex: marketRentAvg != null,
      provisionalIndex,
      caseStatus: renewalCase?.status ?? null,
      noticeStatus: notice?.status ?? null,
      currentOffer: offer
        ? { party: offer.party, status: offer.status, sentToTenant: sentOfferIds.has(offer.id), emailStatus: emailStatuses.get(offer.id)?.at(-1)?.status }
        : null,
      hasAcceptedOffer: renewalCase ? acceptedCaseIds.has(renewalCase.id) : false,
      renewedTenancyId: renewalCase?.renewedTenancyId ?? null,
    });
    return {
      tenancyId: t.id,
      propertyId: t.propertyId,
      unit,
      ownerName: p.clientPrincipalId ? clientName.get(p.clientPrincipalId) ?? null : null,
      noticeStatus: notice?.status ?? null,
      noticeGateAt: gate.date,
      daysToGate,
      gatePassed: daysToGate < 0,
      renewalDate: renewalDate(t.endDate).date,
      currentRent: Number(t.annualRent),
      gapPct: position ? position.gapPct : null,
      valueAtRisk: position ? position.valueAtRisk : null,
      isBenchmark,
      indexState: marketRentAvg == null ? "MISSING" : provisionalIndex ? "PROVISIONAL" : "VERIFIED",
      stage: renewalCase?.status ?? null,
      nextAction: withOwnerApproval(nextAction, t.id, !!offer && needsApproval.has(offer.id)),
    };
  });

  const view = opts?.view ?? "all";
  const viewCodes: Partial<Record<RenewalPipelineView, RenewalNextAction["code"][]>> = {
    urgent: ["CAPTURE_INDEX", "VERIFY_INDEX_SOURCE", "OPEN_CASE", "SERVE_NOTICE", "ADD_SERVICE_EVIDENCE", "REVIEW_CASE", "REVIEW_DELIVERY"],
    "awaiting-evidence": ["ADD_SERVICE_EVIDENCE"],
    "awaiting-tenant": ["AWAIT_TENANT"],
    "ready-to-complete": ["COMPLETE_RENEWAL"],
    completed: ["REVIEW_COMPLETED_CASE"],
  };
  if (view === "missing-index") {
    rows = rows.filter((row) => row.indexState !== "VERIFIED");
  } else if (view !== "all") {
    const codes = viewCodes[view] ?? [];
    rows = rows.filter((row) => codes.includes(row.nextAction.code));
    if (view === "ready-to-complete") rows = rows.filter((row) => !row.nextAction.approvalBlocked);
    if (view === "urgent") rows = rows.filter((row) => row.nextAction.urgency === "CRITICAL" || row.nextAction.urgency === "WARN");
  }

  const urgencyRank: Record<RenewalNextAction["urgency"], number> = { CRITICAL: 0, WARN: 1, NORMAL: 2, NONE: 3 };
  const sort = opts?.sort ?? "notice-gate";
  rows.sort((a, b) => {
    if (sort === "renewal-date") return a.renewalDate.getTime() - b.renewalDate.getTime();
    if (sort === "urgency") return urgencyRank[a.nextAction.urgency] - urgencyRank[b.nextAction.urgency] || a.noticeGateAt.getTime() - b.noticeGateAt.getTime();
    if (sort === "uplift") return (b.valueAtRisk ?? -1) - (a.valueAtRisk ?? -1);
    if (sort === "property") return a.unit.localeCompare(b.unit);
    return a.noticeGateAt.getTime() - b.noticeGateAt.getTime();
  });
  return rows;
}

// ── Negotiation: offers, counters, decisions, notice

// Every offer transition locks its case before touching offer rows. Without
// this ordering, two accepts can deadlock while each tries to supersede the other.
async function lockRenewalCase(tx: Prisma.TransactionClient, workspaceId: string, id: string) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "RenewalCase"
    WHERE id = ${id} AND "workspaceId" = ${workspaceId} AND "archivedAt" IS NULL
    FOR NO KEY UPDATE
  `;
  if (!row) throw new AuthzError("Renewal case not found", 404);
}

/** Best-effort tenancy status move — skips silently when the transition isn't
 *  legal for the current status (the RenewalCase status stays authoritative). */
async function tryMoveTenancy(ctx: AuthzContext, tenancyId: string, target: TenancyStatus, db?: Prisma.TransactionClient) {
  try {
    await setTenancyStatus(ctx, tenancyId, target, db);
  } catch (e) {
    if (!(e instanceof AuthzError && e.status === 422)) throw e;
  }
}


/** Resolve the index capture an offer should be measured against: a capture
 *  explicitly linked to the case (RenewalCase.indexCaptureId), else the latest
 *  capture against the tenancy with a computed ceiling. Returns the full row so a
 *  caller can both snapshot the ceiling AND freeze a self-contained citation. */
async function resolveRenewalIndexCapture(renewalCase: { indexCaptureId: string | null; tenancyId: string }) {
  const linkedCapture = renewalCase.indexCaptureId
    ? await prisma.rentIndexCapture.findUnique({ where: { id: renewalCase.indexCaptureId } })
    : null;
  return (
    linkedCapture ??
    (await prisma.rentIndexCapture.findFirst({
      where: { tenancyId: renewalCase.tenancyId, permittedNewRentMax: { not: null } },
      orderBy: { capturedAt: "desc" },
    }))
  );
}

type RentIndexCaptureRow = NonNullable<Awaited<ReturnType<typeof resolveRenewalIndexCapture>>>;

/** A self-contained, offer-time citation for the index figure an offer was
 *  measured against — frozen onto the Offer so the tenant-facing comparison is
 *  reproducible from the row alone, never re-derived from the latest live capture.
 *  provisional flags a manual concierge estimate (not an official, verified source). */
function indexCitationFrom(capture: RentIndexCaptureRow): Prisma.InputJsonObject {
  return {
    captureId: capture.id,
    source: capture.source,
    indexSource: capture.indexSource,
    capturedAt: capture.capturedAt.toISOString(),
    calculatorVersion: capture.calculatorVersion,
    comparableBasis: (capture.comparableBasis ?? null) as Prisma.InputJsonValue,
    marketRentAvg: Number(capture.marketRentAvg),
    permittedNewRentMax: capture.permittedNewRentMax != null ? Number(capture.permittedNewRentMax) : null,
    provisional: capture.indexSource === "MANUAL_CONCIERGE",
  };
}

export interface OfferInput {
  renewalCaseId: string;
  party: OfferParty;
  annualRent: number;
  paymentSchedule: string;
  paymentMethod?: string;
  termMonths?: number;
  startDate?: Date;
  note?: string;
  viaSecureLinkId?: string;
}

/** Propose a landlord offer or record a tenant counter — a new versioned Offer. */
export async function proposeOffer(ctx: AuthzContext, input: OfferInput) {
  require_(ctx, "renewals.write");
  if (!(input.annualRent > 0)) throw new AuthzError("Offer rent must be a positive amount", 422);
  const renewalCase = await prisma.renewalCase.findUnique({ where: { id: input.renewalCaseId } });
  assertSameWorkspace(ctx, renewalCase);
  await getTenancy(ctx, renewalCase!.tenancyId); // enforces client scope

  const writableStatuses: RenewalStatus[] = ["ASSESSING", "NOTICE_DUE", "NOTICE_SERVED", "NEGOTIATING"];
  if (renewalCase!.archivedAt || !writableStatuses.includes(renewalCase!.status)) {
    throw new AuthzError("This renewal is closed to new offers.", 409);
  }
  return prisma.$transaction(async (tx) => {
    await lockRenewalCase(tx, ctx.workspaceId, renewalCase!.id);
    // Supersede any still-open offer; the newest figure is the one on the table.
    await tx.offer.updateMany({
      where: { renewalCaseId: renewalCase!.id, status: { in: ["SENT", "COUNTERED"] } },
      data: { status: "SUPERSEDED" },
    });
    const last = await tx.offer.findFirst({
      where: { renewalCaseId: renewalCase!.id },
      orderBy: { version: "desc" },
    });
    const version = (last?.version ?? 0) + 1;

    // PR6/PR-pilot: snapshot the index-indicated ceiling AND a self-contained
    // citation AT THE MOMENT THE OFFER IS PROPOSED. Neither is recomputed if a later
    // capture changes the figure — an offer's compliance posture and the
    // tenant-facing comparison both have to be reproducible from the row alone.
    // Source preference: a capture explicitly linked to the case
    // (RenewalCase.indexCaptureId), else the latest capture against the tenancy.
    // Backfilled rows (NULL permittedNewRentMax) contribute no snapshot.
    const capture = await resolveRenewalIndexCapture(renewalCase!);
    const permittedMaxSnapshot = capture?.permittedNewRentMax ?? null;
    const indexCitation = capture ? indexCitationFrom(capture) : undefined;

    const offer = await tx.offer.create({
      data: {
        workspaceId: ctx.workspaceId,
        renewalCaseId: renewalCase!.id,
        tenancyId: renewalCase!.tenancyId,
        version,
        party: input.party,
        annualRent: new Prisma.Decimal(input.annualRent),
        paymentSchedule: input.paymentSchedule,
        paymentMethod: input.paymentMethod ?? null,
        termMonths: input.termMonths ?? null,
        startDate: input.startDate ? toUtcDateOnly(input.startDate) : null,
        note: input.note ?? null,
        status: input.party === "TENANT" ? "COUNTERED" : "SENT",
        createdById: ctx.userId,
        viaSecureLinkId: input.viaSecureLinkId ?? null,
        permittedMaxSnapshot,
        indexCaptureId: capture?.id ?? null,
        indexCitation,
      },
    });
    const claimed = await tx.renewalCase.updateMany({
      where: {
        id: renewalCase!.id, workspaceId: ctx.workspaceId, archivedAt: null,
        status: renewalCase!.status, currentOfferId: renewalCase!.currentOfferId,
      },
      data: { status: "NEGOTIATING", currentOfferId: offer.id },
    });
    if (!claimed.count) throw new AuthzError("This renewal changed; refresh before proposing another offer.", 409);
    await tryMoveTenancy(ctx, renewalCase!.tenancyId, "NEGOTIATING", tx);
    await recordEvidence({
      workspaceId: ctx.workspaceId,
      type: input.party === "TENANT" ? "OFFER_COUNTERED" : "OFFER_PROPOSED",
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      scopeType: "OFFER",
      scopeId: offer.id,
      tenancyId: renewalCase!.tenancyId,
      propertyId: renewalCase!.propertyId,
      payload: { version, party: input.party, annualRent: input.annualRent, paymentSchedule: input.paymentSchedule },
    }, tx);
    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "renewal.propose_offer",
      objectType: "Offer",
      objectId: offer.id,
    }, tx);
    await evaluateRenewalRisk(renewalCase!.id, tx);
    return offer;
  });
}

/** Accept an offer — the case is AGREED and the tenancy moves toward RENEWED. */
export async function acceptOffer(ctx: AuthzContext, offerId: string) {
  require_(ctx, "renewals.decide");
  const offer = await prisma.offer.findUnique({ where: { id: offerId } });
  assertSameWorkspace(ctx, offer);
  const renewalCaseId = offer!.renewalCaseId;
  const tenancyId = offer!.tenancyId;
  if (!renewalCaseId || !tenancyId) throw new AuthzError("Not a renewal offer", 422);
  const tenancy = await getTenancy(ctx, tenancyId); // enforces client scope

  // Accept atomically. The guarded claim makes the app-level transition explicit
  // (only a still-open offer can be accepted, and only once); the partial unique
  // index Offer_one_accepted_per_case is the DB backstop against two offers being
  // accepted on one case under concurrency — the loser's commit hits P2002, which
  // we surface as a clean 409.
  try {
    await prisma.$transaction(async (tx) => {
      await lockRenewalCase(tx, ctx.workspaceId, renewalCaseId);
      await enforceOwnerApproval(tx, ctx.workspaceId, offerId);
      const claim = await tx.offer.updateMany({
        where: { id: offerId, workspaceId: ctx.workspaceId, status: { in: ["SENT", "COUNTERED"] } },
        data: { status: "ACCEPTED" },
      });
      if (claim.count !== 1) {
        throw new AuthzError("Offer is no longer open to accept", 409);
      }
      await tx.offer.updateMany({
        where: { renewalCaseId, status: { in: ["SENT", "COUNTERED"] }, id: { not: offerId } },
        data: { status: "SUPERSEDED" },
      });
      await tx.renewalCase.update({
        where: { id: renewalCaseId },
        data: { status: "AGREED", decidedOfferId: offerId, currentOfferId: offerId },
      });
      await tryMoveTenancy(ctx, tenancyId, "RENEWED", tx);
      await recordEvidence({
        workspaceId: ctx.workspaceId,
        type: "OFFER_ACCEPTED",
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        scopeType: "OFFER",
        scopeId: offerId,
        tenancyId,
        propertyId: tenancy!.propertyId,
        payload: { version: offer!.version, annualRent: Number(offer!.annualRent) },
      }, tx);
      await recordAudit({
        workspaceId: ctx.workspaceId,
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        verb: "renewal.accept_offer",
        objectType: "Offer",
        objectId: offerId,
      }, tx);
      await evaluateRenewalRisk(renewalCaseId, tx);
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new AuthzError("Another offer has already been accepted for this case", 409);
    }
    throw e;
  }
  return offer;
}

// ── Tenant secure-response link (no login; token-authenticated)

type RetrySelection = { messageId: string; email: string };
type DeliveryReview = ({ ready: true; linkId: string } & RetrySelection) | { ready: false; reason: string };

// The same eligibility checks power Terms and run again after locking the case.
// A failure shown on a message alone does not prove the worker has stopped.
async function reviewFailedDelivery(
  db: Prisma.TransactionClient, ctx: AuthzContext, tenancyId: string, caseId: string, offerId: string,
): Promise<DeliveryReview> {
  const workspaceId = ctx.workspaceId;
  const tenancy = await db.tenancy.findFirst({
    where: { id: tenancyId, workspaceId, archivedAt: null, property: { archivedAt: null, workspaceId } },
    include: { property: true },
  });
  await assertReadable(ctx, { kind: "tenancy", row: tenancy });
  if (!tenancy?.tenantContactId) return { ready: false, reason: "Review the tenancy with a manager. No tenant contact is on file." };
  const current = await db.renewalCase.findFirst({
    where: {
      id: caseId, workspaceId, tenancyId, propertyId: tenancy.propertyId, archivedAt: null,
      currentOfferId: offerId, status: "NEGOTIATING", decidedOfferId: null, renewedTenancyId: null,
    },
    select: { id: true },
  });
  const latest = await db.offer.findFirst({
    where: { workspaceId, renewalCaseId: caseId, tenancyId },
    orderBy: { version: "desc" }, select: { id: true, status: true, party: true },
  });
  if (!current || latest?.id !== offerId || latest.party !== "LANDLORD" || latest.status !== "SENT") {
    return { ready: false, reason: "This proposal is no longer open. Review the latest terms." };
  }
  const attempts = await db.notificationMessage.findMany({
    where: {
      workspaceId, relatedType: "OFFER", relatedId: offerId, templateCode: "renewal_offer_v1",
      direction: "OUTBOUND", channel: "EMAIL",
    },
    select: { id: true, status: true, toContactId: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const failed = attempts[0];
  if (!failed || attempts.some((row) => row.status !== "FAILED") || !await db.outbox.findFirst({
    where: { topic: "notification.send", idempotencyKey: `notification.send:${failed.id}`, status: "failed" },
    select: { id: true },
  })) return { ready: false, reason: "A final failure could not be confirmed. Check the email status again before following up." };

  const links = await db.secureLink.findMany({
    where: { workspaceId, scopeType: "OFFER", scopeId: offerId, purpose: "TENANT_OFFER", revokedAt: null },
    select: { id: true, contactId: true, useCount: true },
  });
  if (links.length !== 1 || links[0].useCount || links[0].contactId !== tenancy.tenantContactId || failed.toContactId !== tenancy.tenantContactId) {
    return { ready: false, reason: "The tenant or link history needs review. Check for a tenant response with a manager before following up." };
  }
  const tenant = await db.contact.findFirst({
    where: { id: tenancy.tenantContactId, workspaceId, kind: "TENANT", archivedAt: null },
    select: { email: true },
  });
  if (!tenant?.email || !z.email().safeParse(tenant.email).success) {
    return { ready: false, reason: "A valid email is missing. Verify the tenant’s contact details with a manager." };
  }
  return { ready: true, linkId: links[0].id, messageId: failed.id, email: tenant.email };
}

export async function sendOfferToTenant(ctx: AuthzContext, offerId: string) {
  return (await queueOffer(ctx, offerId, null)).link;
}

export async function resendFailedOffer(ctx: AuthzContext, offerId: string, selection: RetrySelection) {
  if (!selection?.messageId || !selection.email) throw new AuthzError("Review the failed email first.", 422);
  return (await queueOffer(ctx, offerId, selection)).tenancyId;
}

async function queueOffer(ctx: AuthzContext, offerId: string, retry: RetrySelection | null) {
  require_(ctx, "renewals.write");
  const offer = await prisma.offer.findUnique({ where: { id: offerId } });
  assertSameWorkspace(ctx, offer);
  if (!offer!.tenancyId || !offer!.renewalCaseId) throw new AuthzError("Not a renewal offer", 422);
  const tenancy = await getTenancy(ctx, offer!.tenancyId); // enforces client scope

  return prisma.$transaction(async (tx) => {
    await lockRenewalCase(tx, ctx.workspaceId, offer!.renewalCaseId!);
    await enforceOwnerApproval(tx, ctx.workspaceId, offerId);
    // Serialize competing submissions for this version. Link, queue entry and
    // receipts must either all exist or all roll back.
    const claim = await tx.offer.updateMany({
      where: { id: offerId, workspaceId: ctx.workspaceId, party: "LANDLORD", status: "SENT" },
      data: { status: "SENT" },
    });
    if (!claim.count) throw new AuthzError("Only an open landlord proposal can be sent.", 409);
    let expectedRecipientHash: string | undefined;
    if (retry) {
      require_(ctx, "renewals.write");
      require_(ctx, "proofs.write");
      // Hold the tenant and property assignment stable until the replacement is queued.
      await tx.$queryRaw`SELECT t.id FROM "Tenancy" t JOIN "Property" p ON t."propertyId" = p.id
        JOIN "Contact" c ON c.id = t."tenantContactId" AND c."workspaceId" = t."workspaceId"
        WHERE t.id = ${tenancy.id} AND t."workspaceId" = ${ctx.workspaceId} FOR SHARE OF t, p, c`;
      const review = await reviewFailedDelivery(tx, ctx, tenancy.id, offer!.renewalCaseId!, offerId);
      if (!review.ready) throw new AuthzError(review.reason, 409);
      if (review.messageId !== retry.messageId || review.email !== retry.email) {
        throw new AuthzError("The email details changed. Refresh Terms and check the recipient again.", 409);
      }
      expectedRecipientHash = sha256Hex(review.email);
      const revoked = await tx.secureLink.updateMany({
        where: {
          id: review.linkId, workspaceId: ctx.workspaceId, contactId: tenancy.tenantContactId,
          scopeId: offerId, scopeType: "OFFER", purpose: "TENANT_OFFER", revokedAt: null, useCount: 0,
        },
        data: { revokedAt: new Date() },
      });
      if (revoked.count !== 1) throw new AuthzError("The link changed. Refresh Terms to review the tenant response.", 409);
      await recordAudit({
        workspaceId: ctx.workspaceId, actorType: ctx.isStaff ? "STAFF" : "USER", actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId, verb: "securelink.revoke", objectType: "SecureLink", objectId: review.linkId,
      }, tx);
    } else if (await tx.secureLink.findFirst({
      where: { workspaceId: ctx.workspaceId, scopeType: "OFFER", scopeId: offerId, purpose: "TENANT_OFFER" },
      select: { id: true },
    })) throw new AuthzError("This proposal already has a tenant link. Check its email status.", 409);

    const link = await createSecureLink(ctx, {
      purpose: "TENANT_OFFER",
      scopeType: "OFFER",
      scopeId: offerId,
      contactId: tenancy!.tenantContactId ?? undefined,
      maxUses: 5,
    }, tx);
    const unit = [tenancy!.property.community, tenancy!.property.unitNo].filter(Boolean).join(" · ");
    await notify({
      workspaceId: ctx.workspaceId,
      channel: "EMAIL",
      templateCode: "renewal_offer_v1",
      toContactId: tenancy!.tenantContactId ?? undefined,
      expectedRecipientHash,
      subject: `Renewal proposal — ${unit || "your tenancy"}`,
      body: `Your landlord has shared a renewal proposal of AED ${Number(offer!.annualRent).toLocaleString("en-AE")}/yr. View it and respond (accept, counter, or ask a question): ${link.url}`,
      relatedType: "OFFER",
      relatedId: offerId,
    }, tx);
    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: retry ? "renewal.resend_offer" : "renewal.send_offer",
      objectType: "Offer",
      objectId: offerId,
    }, tx);
    return { link, tenancyId: tenancy.id };
  });
}

export interface TenantOfferView {
  offerId: string;
  version: number;
  proposedRent: number;
  paymentSchedule: string;
  paymentMethod: string | null;
  termMonths: number | null;
  note: string | null;
  status: string;
  unit: string;
  currentRent: number;
  marketRentAvg: number | null;
  /** When the cited index figure was captured (from the offer's frozen citation). */
  indexCapturedAt: Date | null;
  indexSourceLabel: string | null;
  /** The cited figure is a manual concierge estimate, not an official source. */
  indexProvisional: boolean;
  /** Which index the citation came from (IndexSource), when recorded. */
  indexSourceKind: string | null;
  /** The index-indicated maximum frozen on the offer when it was sent. */
  permittedMax: number | null;
  /** Last day of the current tenancy. */
  currentEndDate: Date;
  /** Proposed term, when the offer carries dates. */
  proposedStartDate: Date | null;
  proposedEndDate: Date | null;
}

interface OfferIndexCitation {
  source?: string;
  indexSource?: string;
  capturedAt?: string;
  marketRentAvg?: number;
  provisional?: boolean;
}

/** Public — render data for a tenant-offer secure link. No AuthzContext. */
export async function getOfferForLink(link: SecureLink): Promise<TenantOfferView | null> {
  if (link.purpose !== "TENANT_OFFER" || link.scopeType !== "OFFER" || link.revokedAt) return null;
  // scope-audit: reload the public token in its own workspace in case a replacement revoked it.
  if (!await prisma.secureLink.findFirst({
    where: {
      id: link.id, workspaceId: link.workspaceId, scopeId: link.scopeId, purpose: "TENANT_OFFER",
      scopeType: "OFFER", contactId: link.contactId, revokedAt: null, expiresAt: { gt: new Date() },
    }, select: { id: true },
  })) return null;
  const offer = await prisma.offer.findUnique({ where: { id: link.scopeId, workspaceId: link.workspaceId } });
  // Do not render response controls for a stale, withdrawn, or already-decided
  // proposal. The guarded write remains authoritative, while the public page
  // now fails calm and closed before asking the tenant to act.
  if (!offer || !offer.tenancyId || !["SENT", "COUNTERED"].includes(offer.status)) return null;
  const tenancy = await prisma.tenancy.findUnique({
    where: { id: offer.tenancyId, workspaceId: link.workspaceId, archivedAt: null, tenantContactId: link.contactId },
    include: { property: true },
  });
  if (!tenancy) return null;
  // Render the index comparison from the offer's FROZEN citation — never the
  // latest live capture — so what the tenant sees is exactly what the offer was
  // assessed against, even if a newer capture has since changed the figure.
  const citation = (offer.indexCitation ?? null) as unknown as OfferIndexCitation | null;
  return {
    offerId: offer.id,
    version: offer.version,
    proposedRent: Number(offer.annualRent),
    paymentSchedule: offer.paymentSchedule,
    paymentMethod: offer.paymentMethod,
    termMonths: offer.termMonths,
    note: offer.note,
    status: offer.status,
    unit: [tenancy.property.community, tenancy.property.building, tenancy.property.unitNo].filter(Boolean).join(" · "),
    currentRent: Number(tenancy.annualRent),
    marketRentAvg: citation?.marketRentAvg ?? null,
    indexCapturedAt: citation?.capturedAt ? new Date(citation.capturedAt) : null,
    indexSourceLabel: citation?.source ?? null,
    indexProvisional: citation?.provisional ?? false,
    indexSourceKind: citation?.indexSource ?? null,
    permittedMax: offer.permittedMaxSnapshot != null ? Number(offer.permittedMaxSnapshot) : null,
    currentEndDate: tenancy.endDate,
    proposedStartDate: offer.proposedStartDate ?? offer.startDate ?? null,
    proposedEndDate: offer.proposedEndDate ?? null,
  };
}

const RENEW_FROM = new Set<TenancyStatus>(["RENEWAL_DUE", "NOTICE_SERVED", "NEGOTIATING"]);

export interface TenantResponseInput {
  action: "ACCEPT" | "COUNTER" | "ASK";
  annualRent?: number;
  paymentSchedule?: string;
  paymentMethod?: string;
  note?: string;
}

// Recheck the live membership and contact even when a prior request resolved
// this context. Hold them and the tenancy through an authenticated response.
async function portalRecipient(
  db: Prisma.TransactionClient, ctx: AuthzContext, tenancyId: string, mode: "read" | "respond",
) {
  if (ctx.role !== "TENANT" || !ctx.subjectContactId) throw new AuthzError("Not found", 404);
  // scope-audit: getTenancy gates both callers. Bind the membership to the
  // exact active tenant again after taking the case lock on the write path.
  const [tenant] = await db.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM "Tenancy" t
    JOIN "Contact" c ON c.id = t."tenantContactId" AND c."workspaceId" = t."workspaceId"
    JOIN "Membership" m ON m."subjectContactId" = c.id AND m."workspaceId" = c."workspaceId"
    JOIN "Workspace" w ON w.id = m."workspaceId"
    WHERE t.id = ${tenancyId} AND t."workspaceId" = ${ctx.workspaceId} AND t."archivedAt" IS NULL
      AND c.id = ${ctx.subjectContactId} AND c."archivedAt" IS NULL AND c.kind = 'TENANT'
      AND m.role = 'TENANT' AND m."userId" = ${ctx.userId} AND m."revokedAt" IS NULL
      AND w."archivedAt" IS NULL AND w."suspendedAt" IS NULL
    ${mode === "respond" ? Prisma.sql`FOR NO KEY UPDATE OF t FOR SHARE OF m, c` : Prisma.empty}
  `;
  if (!tenant) throw new AuthzError("Not found", 404);
  return tenant.id;
}

// SENT also covers prepared drafts. Use the same recipient, issuance and
// version gates for the home prompt, the detail actions and the locked write.
// A signed-in response neither consumes nor depends on the public token's
// expiry or use count. A revoked issuance no longer authorizes a response.
async function actionableTenantOffers(
  db: Prisma.TransactionClient,
  ctx: AuthzContext,
  claim?: { offerId: string; tenancyId: string; renewalCaseId: string },
) {
  require_(ctx, "offers.respond");
  if (ctx.role !== "TENANT" || !ctx.subjectContactId) throw new AuthzError("Not found", 404);
  // scope-audit: match the signed-in user's active contact to both tenancy
  // and issuance. A writer already holds the case and recipient locks.
  return db.$queryRaw<{ id: string; tenancyId: string }[]>`
    SELECT o.id, o."tenancyId" FROM "SecureLink" l
    JOIN "Offer" o ON o.id = l."scopeId" AND o."workspaceId" = l."workspaceId"
    JOIN "RenewalCase" r ON r.id = o."renewalCaseId" AND r."workspaceId" = o."workspaceId"
    JOIN "Tenancy" t ON t.id = o."tenancyId" AND t."workspaceId" = o."workspaceId"
    JOIN "Contact" c ON c.id = t."tenantContactId" AND c."workspaceId" = t."workspaceId"
    JOIN "Membership" m ON m."subjectContactId" = c.id AND m."workspaceId" = c."workspaceId"
    WHERE l."workspaceId" = ${ctx.workspaceId} AND l."scopeType" = 'OFFER' AND l.purpose = 'TENANT_OFFER'
      AND l."contactId" = ${ctx.subjectContactId} AND l."revokedAt" IS NULL AND c.id = l."contactId"
      AND m.role = 'TENANT' AND m."userId" = ${ctx.userId} AND m."revokedAt" IS NULL
      AND t."archivedAt" IS NULL AND t.status <> 'ARCHIVED' AND c."archivedAt" IS NULL AND c.kind = 'TENANT'
      AND o.party = 'LANDLORD' AND o.status = 'SENT'
      AND r."tenancyId" = o."tenancyId" AND r."currentOfferId" = o.id AND r."archivedAt" IS NULL
      AND r.status = 'NEGOTIATING' AND r."decidedOfferId" IS NULL AND r."renewedTenancyId" IS NULL
      ${claim ? Prisma.sql`AND o.id = ${claim.offerId} AND r.id = ${claim.renewalCaseId} AND t.id = ${claim.tenancyId} FOR SHARE OF l` : Prisma.empty}
  `;
}

export async function tenanciesAwaitingTenantReply(ctx: AuthzContext) {
  const rows = await actionableTenantOffers(prisma, ctx);
  return new Set(rows.map((row) => row.tenancyId));
}

/**
 * Shared core for a tenant's response to a renewal offer — used by BOTH the no-login
 * secure-link path and the authenticated portal path (2B #17), so the two can never
 * diverge in how they supersede/counter/accept. `source` carries only what differs:
 * the actor identity and whether a secure link was involved.
 */
async function applyTenantOfferResponse(
  offer: { id: string; workspaceId: string; renewalCaseId: string | null; tenancyId: string | null; version: number },
  input: TenantResponseInput,
  source: { ctx: AuthzContext; viaSecureLinkId?: never } | { viaSecureLinkId: string; ctx?: never },
) {
  if (!offer.renewalCaseId || !offer.tenancyId) throw new AuthzError("Not a renewal offer", 422);
  const renewalCaseId = offer.renewalCaseId;
  const tenancyId = offer.tenancyId;
  const workspaceId = offer.workspaceId;
  const renewalCase = await prisma.renewalCase.findUnique({ where: { id: renewalCaseId } });
  const propertyId = renewalCase?.propertyId;
  const viaLink = source.viaSecureLinkId != null;
  const actor = source.ctx
    ? { actorType: "USER" as const, actorId: source.ctx.userId }
    : { actorType: "TENANT_LINK" as const, actorId: null };

  // Take the same locks in the same order as a resend. An old link must
  // neither follow a reassigned tenancy nor race a replacement link.
  async function claimResponse(tx: Prisma.TransactionClient) {
    await lockRenewalCase(tx, workspaceId, renewalCaseId);
    if (source.ctx) {
      require_(source.ctx, "offers.respond");
      await portalRecipient(tx, source.ctx, tenancyId, "respond");
      const [issued] = await actionableTenantOffers(tx, source.ctx, { offerId: offer.id, tenancyId, renewalCaseId });
      if (!issued) throw new AuthzError("This offer is no longer open", 409);
      return;
    }
    // scope-audit: bind the live public token to the same tenant and offer.
    // Null-safe equality also preserves older links with no assigned tenant.
    const [recipient] = await tx.$queryRaw<{ id: string }[]>`
      SELECT t.id FROM "Tenancy" t JOIN "SecureLink" l
        ON l."workspaceId" = t."workspaceId" AND l."contactId" IS NOT DISTINCT FROM t."tenantContactId"
      WHERE t.id = ${tenancyId} AND t."workspaceId" = ${workspaceId} AND t."archivedAt" IS NULL
        AND l.id = ${source.viaSecureLinkId} AND l."scopeId" = ${offer.id}
        AND l."scopeType" = 'OFFER' AND l.purpose = 'TENANT_OFFER'
      FOR NO KEY UPDATE OF t
    `;
    if (!recipient || !(await consumeLinkUse(source.viaSecureLinkId, tx)).consumed) {
      throw new AuthzError("This link is no longer available", 410);
    }
  }

  if (input.action === "COUNTER") {
    if (!(input.annualRent && input.annualRent > 0) || !input.paymentSchedule) {
      throw new AuthzError("A counter needs a rent and a payment schedule", 422);
    }
    const annualRent = input.annualRent;
    const paymentSchedule = input.paymentSchedule;
    await prisma.$transaction(async (tx) => {
      await claimResponse(tx);
      // Only the still-current landlord proposal can be countered.
      const current = await tx.renewalCase.findFirst({
        where: { id: renewalCaseId, workspaceId, status: "NEGOTIATING", currentOfferId: offer.id },
      });
      const openOffer = await tx.offer.findFirst({
        where: { id: offer.id, workspaceId, renewalCaseId, tenancyId, status: "SENT", party: "LANDLORD" },
        select: { id: true },
      });
      if (!current || !openOffer) throw new AuthzError("This offer is no longer open", 409);
      await tx.offer.updateMany({
        where: { renewalCaseId, status: { in: ["SENT", "COUNTERED"] } },
        data: { status: "SUPERSEDED" },
      });
      // scope-audit: offer pre-validated by callers — respondToOfferViaLink (secure-link
      // token) and respondToOfferAsTenant (getTenancy contact-scope gate).
      const last = await tx.offer.findFirst({ where: { renewalCaseId }, orderBy: { version: "desc" } });
      const capture = await resolveRenewalIndexCapture(current);
      const permittedMaxSnapshot = capture?.permittedNewRentMax ?? null;
      const indexCitation = capture ? indexCitationFrom(capture) : undefined;
      const created = await tx.offer.create({
        data: {
          workspaceId,
          renewalCaseId,
          tenancyId,
          version: (last?.version ?? 0) + 1,
          party: "TENANT",
          annualRent: new Prisma.Decimal(annualRent),
          paymentSchedule,
          paymentMethod: input.paymentMethod ?? null,
          note: input.note ?? null,
          status: "COUNTERED",
          viaSecureLinkId: source.viaSecureLinkId ?? null,
          permittedMaxSnapshot,
          indexCaptureId: capture?.id ?? null,
          indexCitation,
        },
      });
      await tx.renewalCase.update({ where: { id: renewalCaseId }, data: { status: "NEGOTIATING", currentOfferId: created.id } });
      await recordEvidence({
        workspaceId,
        type: "OFFER_COUNTERED",
        ...actor,
        scopeType: "OFFER",
        scopeId: created.id,
        tenancyId,
        propertyId,
        payload: { version: created.version, annualRent: input.annualRent, paymentSchedule: input.paymentSchedule, viaLink },
      }, tx);
    });
  } else if (input.action === "ACCEPT") {
    // Same hardening as acceptOffer: a guarded claim so only a still-open offer
    // can be accepted (a stale/forwarded link pinned to a SUPERSEDED offer 409s
    // instead of resurrecting it), the whole transition atomic, and the
    // Offer_one_accepted_per_case unique index as the concurrency backstop
    // surfaced as a clean 409 rather than a raw 500. Stage 2 W2 should later
    // unify this with acceptOffer behind one guarded transitions writer.
    try {
      await prisma.$transaction(async (tx) => {
        await claimResponse(tx);
        const claim = await tx.offer.updateMany({
          where: { id: offer.id, workspaceId, status: { in: ["SENT", "COUNTERED"] } },
          data: { status: "ACCEPTED" },
        });
        if (claim.count !== 1) throw new AuthzError("This offer is no longer open", 409);
        await tx.offer.updateMany({
          where: { renewalCaseId, status: { in: ["SENT", "COUNTERED"] }, id: { not: offer.id } },
          data: { status: "SUPERSEDED" },
        });
        await tx.renewalCase.update({
          where: { id: renewalCaseId },
          data: { status: "AGREED", decidedOfferId: offer.id, currentOfferId: offer.id },
        });
        const tenancy = await tx.tenancy.findUnique({ where: { id: tenancyId, workspaceId, archivedAt: null } });
        if (tenancy && RENEW_FROM.has(tenancy.status)) {
          const moved = await tx.tenancy.updateMany({
            where: { id: tenancyId, workspaceId, archivedAt: null, status: tenancy.status },
            data: { status: "RENEWED" },
          });
          if (moved.count) await recordEvidence({
            workspaceId,
            type: "FIELD_CORRECTED",
            ...actor,
            scopeType: "TENANCY",
            scopeId: tenancyId,
            tenancyId,
            propertyId,
            payload: { field: "status", from: tenancy.status, to: "RENEWED" },
          }, tx);
        }
        await recordEvidence({
          workspaceId,
          type: "OFFER_ACCEPTED",
          ...actor,
          scopeType: "OFFER",
          scopeId: offer.id,
          tenancyId,
          propertyId,
          payload: { version: offer.version, viaLink },
        }, tx);
        await evaluateRenewalRisk(renewalCaseId, tx);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new AuthzError("Another offer has already been accepted for this case", 409);
      }
      throw e;
    }
    return;
  } else {
    // ASK — log the tenant's question against the case record.
    await prisma.$transaction(async (tx) => {
      await claimResponse(tx);
      await recordEvidence({
        workspaceId,
        type: "TENANT_ACKNOWLEDGED",
        ...actor,
        scopeType: "OFFER",
        scopeId: offer.id,
        tenancyId,
        propertyId,
        payload: { question: input.note ?? "", viaLink },
      }, tx);
    });
  }
  await evaluateRenewalRisk(renewalCaseId);
}

/** Public — record a tenant's response to an offer via secure link. No AuthzContext. */
export async function respondToOfferViaLink(link: SecureLink, input: TenantResponseInput) {
  if (link.purpose !== "TENANT_OFFER") throw new AuthzError("Wrong link purpose", 400);
  const offer = await prisma.offer.findUnique({ where: { id: link.scopeId, workspaceId: link.workspaceId } });
  if (!offer) throw new AuthzError("Offer not found", 404);
  // The shared writer consumes this token in the response transaction.
  await applyTenantOfferResponse(offer, input, { viaSecureLinkId: link.id });
  return { ok: true as const };
}

/** Authenticated counterpart (2B #17): a TENANT persona responds to a renewal offer
 *  on their OWN tenancy in-app. getTenancy enforces the contact scope, so a tenant can
 *  only ever respond to an offer on a tenancy they hold. */
export async function respondToOfferAsTenant(ctx: AuthzContext, offerId: string, input: TenantResponseInput) {
  require_(ctx, "offers.respond");
  if (!["ACCEPT", "COUNTER", "ASK"].includes(input.action)) throw new AuthzError("Choose a response.", 422);
  const offer = await prisma.offer.findUnique({ where: { id: offerId, workspaceId: ctx.workspaceId } });
  if (!offer?.tenancyId || !offer.renewalCaseId) throw new AuthzError("Not found", 404);
  await getTenancy(ctx, offer.tenancyId); // contact-scope gate
  await applyTenantOfferResponse(offer, input, { ctx });
  return { ok: true as const };
}

/** Issued terms and attributable counters, newest first. A new tenant on the
 * same tenancy cannot inherit a previous recipient's proposal history. */
export async function listOffersForTenant(ctx: AuthzContext, tenancyId: string) {
  require_(ctx, "offers.read");
  await getTenancy(ctx, tenancyId); // contact-scope gate
  const workspaceId = ctx.workspaceId;
  const contactId = await portalRecipient(prisma, ctx, tenancyId, "read");
  const offers = await prisma.offer.findMany({
    where: { workspaceId, tenancyId, renewalCaseId: { not: null } },
    orderBy: [{ createdAt: "desc" }, { version: "desc" }],
  });
  if (!offers.length) return [];
  const [links, responses, actionable] = await Promise.all([
    prisma.secureLink.findMany({
      where: {
        workspaceId, purpose: "TENANT_OFFER", scopeType: "OFFER", contactId,
        scopeId: { in: offers.map((offer) => offer.id) }, revokedAt: null,
      },
      select: { id: true, scopeId: true },
    }),
    prisma.evidenceEvent.findMany({
      where: { workspaceId, tenancyId, scopeType: "OFFER", type: "OFFER_COUNTERED", actorType: "USER", actorId: ctx.userId },
      select: { scopeId: true },
    }),
    hasCapability(ctx, "offers.respond") ? actionableTenantOffers(prisma, ctx) : [],
  ]);
  const issued = new Set(links.map((link) => link.scopeId));
  const issuedLinks = new Map(links.map((link) => [link.id, link.scopeId]));
  const issuedByVersion = new Map(offers
    .filter((offer) => offer.party === "LANDLORD" && issued.has(offer.id))
    .map((offer) => [`${offer.renewalCaseId}:${offer.version}`, offer.id]));
  const mine = new Set(responses.map((response) => response.scopeId));
  const current = new Set(actionable.map((row) => row.id));
  return offers.filter((offer) => {
    if (offer.party === "LANDLORD") return issued.has(offer.id);
    // Staff can also record counters. Only disclose an actual tenant response
    // via their own issued link or their authenticated response evidence.
    const parentId = issuedByVersion.get(`${offer.renewalCaseId}:${offer.version - 1}`);
    if (!parentId) return false;
    return offer.viaSecureLinkId
      ? issuedLinks.get(offer.viaSecureLinkId) === parentId
      : !offer.createdById && mine.has(offer.id);
  }).map((offer) => ({
    ...offer,
    canRespond: current.has(offer.id),
  }));
}

export interface MintRenewedTenancyInput {
  renewalCaseId: string;
  /** First day of the successor tenancy (Asia/Dubai date-only). */
  startDate: Date;
  /** Last day of the successor tenancy. */
  endDate: Date;
  /** Caller assertions only. Persisted terms come from the decided offer. */
  acceptedOfferId?: string;
  annualRent?: number;
  /** Optional successor contract document. */
  contractDocId?: string;
  paymentTermsNote?: string;
  noticePeriodDays?: number;
  /** Optional even split. The requested count must match the plain accepted schedule. */
  chequeCount?: number;
}

/**
 * Mint the successor Tenancy from an AGREED RenewalCase.
 *
 * The successor row carries `renewsFromTenancyId` pointing at the predecessor;
 * the predecessor's status moves to RENEWED; the case's `renewedTenancyId` is
 * set (and the case status moves to RENEWED).
 *
 * Single evidence event — RENEWAL_COMPLETED, emitted at THIS moment. We do NOT
 * back-fill the prior renewal events (ASSESSMENT_CREATED / INDEX_CAPTURED /
 * NOTICE_GENERATED|APPROVED|SERVED / OFFER_PROPOSED|COUNTERED|ACCEPTED /
 * TENANT_ACKNOWLEDGED) here — those rows were already emitted at their own
 * moments. Batching them at mint time would stamp every one with the mint
 * timestamp and the timeline would be a lie.
 */
export async function mintRenewedTenancy(ctx: AuthzContext, input: MintRenewedTenancyInput) {
  require_(ctx, "renewals.decide");
  const rc = await prisma.renewalCase.findUnique({ where: { id: input.renewalCaseId } });
  assertSameWorkspace(ctx, rc);
  if (rc!.status !== "AGREED") {
    throw new AuthzError(`Case must be AGREED to mint a successor (current: ${rc!.status})`, 422);
  }
  if (rc!.renewedTenancyId) {
    throw new AuthzError("A successor tenancy has already been minted for this case", 409);
  }
  const offerId = rc!.decidedOfferId;
  if (!offerId || (input.acceptedOfferId !== undefined && input.acceptedOfferId !== offerId)) {
    throw new AuthzError("Refresh the case and check the accepted offer before completing.", 409);
  }
  const predecessor = await getTenancy(ctx, rc!.tenancyId); // client-scope gate

  // Mint atomically. The findUnique checks above are a fast-fail for the common
  // case; the load-bearing guard is the conditional claim INSIDE the transaction.
  // updateMany only matches while the case is still AGREED and unminted, so two
  // concurrent callers serialise on the row (READ COMMITTED) and the loser reads
  // count 0 and aborts before any second successor is created. The successor is
  // created in the same tx (a failed create rolls the claim back), and
  // Tenancy.renewsFromTenancyId @unique is the final DB backstop.
  return prisma.$transaction(async (tx) => {
    await lockRenewalCase(tx, ctx.workspaceId, rc!.id);
    await lockTenancyWrites(tx, ctx.workspaceId);
    await enforceOwnerApproval(tx, ctx.workspaceId, offerId);
    const claim = await tx.renewalCase.updateMany({
      where: { id: rc!.id, workspaceId: ctx.workspaceId, status: "AGREED", decidedOfferId: offerId, renewedTenancyId: null },
      data: { status: "RENEWED" },
    });
    if (claim.count !== 1) {
      throw new AuthzError("A successor tenancy has already been minted for this case", 409);
    }
    const offer = await tx.offer.findFirst({
      where: { id: offerId, workspaceId: ctx.workspaceId, renewalCaseId: rc!.id, tenancyId: predecessor.id, status: "ACCEPTED" },
    });
    if (!offer) throw new AuthzError("No accepted offer matches this renewal case.", 409);

    const annualRent = Number(offer.annualRent);
    const { startDate, endDate } = successorDates(input.startDate, offer);
    const actualEnd = toUtcDateOnly(input.endDate);
    if (!(annualRent > 0) || !(actualEnd > startDate) ||
        toUtcDateOnly(input.startDate).getTime() !== startDate.getTime() ||
        ((offer.termMonths != null || offer.proposedEndDate) && actualEnd.getTime() !== endDate.getTime()) ||
        (input.annualRent !== undefined && input.annualRent !== annualRent) ||
        (input.paymentTermsNote !== undefined && input.paymentTermsNote !== offer.paymentSchedule)) {
      throw new AuthzError("Successor terms must match the accepted offer.", 422);
    }
    const chequeCount = input.chequeCount ?? 0;
    if (chequeCount !== 0 && chequeCount !== agreedChequeCount(offer)) {
      throw new AuthzError("Cheque generation requires a matching, unambiguous accepted cheque count.", 422);
    }
    if (chequeCount) require_(ctx, "payments.write");

    await validateTenancyWrite(tx, ctx, {
      propertyId: rc!.propertyId, startDate, endDate: actualEnd, annualRent,
      noticePeriodDays: input.noticePeriodDays, contractDocId: input.contractDocId ?? undefined,
    }, predecessor.id);
    const created = await tx.tenancy.create({
      data: {
        workspaceId: ctx.workspaceId,
        propertyId: rc!.propertyId,
        landlordContactId: predecessor!.landlordContactId,
        tenantContactId: predecessor!.tenantContactId,
        startDate,
        endDate: actualEnd,
        annualRent: offer.annualRent,
        paymentTermsNote: offer.paymentSchedule,
        noticePeriodDays: input.noticePeriodDays ?? predecessor!.noticePeriodDays,
        status: "ACTIVE",
        source: "MANUAL",
        contractDocId: input.contractDocId ?? null,
        renewsFromTenancyId: predecessor!.id,
      },
    });
    await tx.tenancy.update({ where: { id: predecessor!.id }, data: { status: "RENEWED" } });
    await tx.renewalCase.update({ where: { id: rc!.id }, data: { renewedTenancyId: created.id } });
    await settleRenewalDeadlines(tx, ctx.workspaceId, predecessor.id, "RENEWED");
    await evaluateRiskForTenancy(predecessor.id, tx);

    // This tenancy is new. No schedule exists to replace. Keep every derived
    // row and both receipts in the claim transaction so a failure is retryable.
    const items = evenChequeSchedule({ startDate, endDate: actualEnd, annualRent, chequeCount });
    if (items.length) {
      await tx.paymentItem.createMany({
        data: items.map((item) => ({
          workspaceId: ctx.workspaceId,
          tenancyId: created.id,
          seq: item.seq,
          dueDate: item.dueDate,
          amount: item.amount,
          instrument: "CHEQUE",
        })),
      });
    }
    await regenerateDeadlinesForTenancy(created.id, tx);
    await evaluateRiskForTenancy(created.id, tx);
    const actor = {
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" as const : "USER" as const,
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
    };
    await recordEvidence({
      ...actor,
      type: "RENEWAL_COMPLETED",
      scopeType: "RENEWAL_CASE",
      scopeId: rc!.id,
      tenancyId: created.id,
      propertyId: rc!.propertyId,
      payload: {
        predecessorTenancyId: predecessor.id,
        successorTenancyId: created.id,
        acceptedOfferId: offer.id,
        acceptedOfferVersion: offer.version,
        annualRent,
        paymentSchedule: offer.paymentSchedule,
        paymentMethod: offer.paymentMethod,
        startDate: startDate.toISOString(),
        endDate: actualEnd.toISOString(),
        chequeCount,
        generatedItemCount: items.length,
      },
    }, tx);
    await recordAudit({
      ...actor,
      verb: "renewal.mint_successor",
      objectType: "RenewalCase",
      objectId: rc!.id,
    }, tx);
    return created;
  });
}
