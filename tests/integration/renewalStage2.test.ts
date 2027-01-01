import * as audit from "@/server/audit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { dispatchPending, PermanentOutboxError } from "@/server/outbox";
import { deliverNotification } from "@/server/notify";
import { addMember, makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import * as clients from "@/server/services/clients";
import * as properties from "@/server/services/properties";
import * as tenancies from "@/server/services/tenancies";
import {
  acceptOffer,
  captureRentIndex,
  mintRenewedTenancy,
  openRenewalCase,
  proposeOffer,
  sendOfferToTenant,
  resendFailedOffer,
  respondToOfferViaLink,
  getOfferForLink,
  getRenewalRisk,
  listRenewalPipeline,
} from "@/server/services/renewals";
import { approveNotice, prepareNotice, serveNoticeFormal, serveRenewalNotice } from "@/server/services/notice";
import { todayInDubai } from "@/server/calculators/dates";
import { createManualDeadline, listDeadlines, regenerateDeadlinesForTenancy } from "@/server/services/deadlines";
import { runAlertLadders } from "@/server/services/alerts";
import { setPaymentSchedule } from "@/server/services/payments";
import { loadDesk } from "@/server/services/desk";
import { evaluateRenewalRisk, evaluateWorkspaceRisk } from "@/server/services/risk";

// PR6b — Stage-2 services. Provenance, single-event-per-transition discipline,
// successor lineage, and the two new risk evaluators.

let W: TestActor;
let tenancyId: string;
let propertyId: string;

function daysFromNow(n: number): Date {
  const d = todayInDubai();
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("PR6 WS");
  const client = await clients.createClient(W.ctx, { displayName: "Renewal Co" });
  const property = await properties.createProperty(W.ctx, {
    clientPrincipalId: client.id,
    community: "Downtown",
    unitNo: "2104",
  });
  propertyId = property.id;
  const tenancy = await tenancies.createTenancy(W.ctx, {
    propertyId,
    startDate: daysFromNow(-305),
    endDate: daysFromNow(60),
    annualRent: 80_000,
  });
  tenancyId = tenancy.id;
});

describe("captureRentIndex — provenance is captured contemporaneously", () => {
  it("populates computed fields + calculatorVersion at capture time, backfilledAt stays NULL", async () => {
    await captureRentIndex(W.ctx, {
      tenancyId,
      marketRentAvg: 100_000, // gap = 20% → 5% band → 84_000 ceiling
      indexSource: "SMART_RENTAL_INDEX_2025",
      sourceRef: { url: "https://example.test/index" },
    });
    const cap = await prisma.rentIndexCapture.findFirst({ where: { tenancyId } });
    expect(cap).toBeTruthy();
    expect(cap!.indexSource).toBe("SMART_RENTAL_INDEX_2025");
    expect(cap!.permittedPct).toBe(5);
    expect(Number(cap!.permittedNewRentMax)).toBe(84_000);
    expect(cap!.calculatorVersion).toBe("decree_43_v1");
    // Contemporaneous: not backfilled.
    expect(cap!.backfilledAt).toBeNull();
  });

  it("the backfill invariant: an inserted row with NULL computed fields stays NULL — we do NOT recompute", async () => {
    // Simulate a pre-PR6 row by inserting one without computed fields.
    const raw = await prisma.rentIndexCapture.create({
      data: {
        workspaceId: W.workspaceId,
        tenancyId,
        propertyId,
        marketRentAvg: new Prisma.Decimal(100_000),
        capturedAt: daysFromNow(-180),
        indexSource: "MANUAL_CONCIERGE",
        backfilledAt: new Date(),
      },
    });
    // The provenance fields are NULL — recomputing decree43 now would stamp a
    // present-day assessment onto a row dated 180 days ago. The schema's NULL is
    // what enforces "we know we don't know"; assert it stays NULL.
    const reread = await prisma.rentIndexCapture.findUnique({ where: { id: raw.id } });
    expect(reread!.permittedPct).toBeNull();
    expect(reread!.permittedNewRentMax).toBeNull();
    expect(reread!.calculatorVersion).toBeNull();
    expect(reread!.backfilledAt).not.toBeNull();
  });

  it("rejects an official-source capture that cites no source artefact", async () => {
    await expect(
      captureRentIndex(W.ctx, {
        tenancyId,
        marketRentAvg: 100_000,
        indexSource: "SMART_RENTAL_INDEX_2025",
      }),
    ).rejects.toThrow(/artefact|sourceRef/i);
  });

  it("a bare capture is recorded as a provisional concierge estimate, never DLD-sourced", async () => {
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 100_000 });
    const cap = await prisma.rentIndexCapture.findFirst({ where: { tenancyId } });
    expect(cap!.indexSource).toBe("MANUAL_CONCIERGE");
    expect(cap!.source).toMatch(/awaiting verification/i);
    expect(cap!.source).not.toMatch(/DLD/);
    // The decree-43 figures are still computed contemporaneously.
    expect(cap!.permittedPct).toBe(5);
  });

  it("an official capture with a source artefact keeps its official label", async () => {
    await captureRentIndex(W.ctx, {
      tenancyId,
      marketRentAvg: 100_000,
      indexSource: "SMART_RENTAL_INDEX_2025",
      sourceRef: { url: "https://dld.example/index" },
    });
    const cap = await prisma.rentIndexCapture.findFirst({ where: { tenancyId } });
    expect(cap!.indexSource).toBe("SMART_RENTAL_INDEX_2025");
    expect(cap!.source).toBe("DLD Smart Rental Index");
  });
});

describe("Notice 3-state flow — one evidence event per transition, timeline monotonic", () => {
  it("prepare → approve → serve each emit a single evidence row, in order", async () => {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    const notice = await prepareNotice(W.ctx, {
      renewalCaseId: rc.id,
      kind: "RENEWAL_CHANGE",
      templateCode: "renewal_change_v1",
    });
    // small delay between transitions so createdAt is unambiguously monotonic
    await new Promise((r) => setTimeout(r, 10));
    await approveNotice(W.ctx, notice.id);
    await new Promise((r) => setTimeout(r, 10));
    await serveNoticeFormal(W.ctx, { noticeId: notice.id, serviceMethod: "EMAIL", serviceRef: "inbox-ref" });

    const rows = await prisma.evidenceEvent.findMany({
      where: {
        scopeId: rc.id,
        type: { in: ["NOTICE_GENERATED", "NOTICE_APPROVED", "NOTICE_SERVED"] },
      },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((r) => r.type)).toEqual(["NOTICE_GENERATED", "NOTICE_APPROVED", "NOTICE_SERVED"]);
    // Timeline-monotonicity assertion the plan called out: rows are NOT clustered
    // at a single mint timestamp. The serve row's createdAt must be strictly
    // greater than the generate row's createdAt.
    expect(rows[2].createdAt.getTime()).toBeGreaterThan(rows[0].createdAt.getTime());
    // Belt-and-braces: not all three share the same timestamp.
    const uniq = new Set(rows.map((r) => r.createdAt.getTime()));
    expect(uniq.size).toBeGreaterThan(1);
  });

  it("rejects out-of-order transitions: cannot SERVE before APPROVE", async () => {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    const notice = await prepareNotice(W.ctx, { renewalCaseId: rc.id, kind: "RENEWAL_CHANGE" });
    await expect(
      serveNoticeFormal(W.ctx, { noticeId: notice.id, serviceMethod: "EMAIL" }),
    ).rejects.toThrow(/APPROVED/);
  });
});

it("queues one email on competing send requests and returns failures to the operator", async () => {
  await tenancies.updateTenancy(W.ctx, tenancyId, { endDate: daysFromNow(150) });
  await captureRentIndex(W.ctx, {
    tenancyId, marketRentAvg: 100000, indexSource: "SMART_RENTAL_INDEX_2025",
    sourceRef: { reference: "index" }, capturedAt: new Date(),
  });
  const rc = await openRenewalCase(W.ctx, tenancyId);
  await serveRenewalNotice(W.ctx, { renewalCaseId: rc.id, serviceMethod: "EMAIL", serviceRef: "reference" });
  const offer = await proposeOffer(W.ctx, { renewalCaseId: rc.id, party: "LANDLORD", annualRent: 84000, paymentSchedule: "4 cheques" });
  const sends = await Promise.allSettled([sendOfferToTenant(W.ctx, offer.id), sendOfferToTenant(W.ctx, offer.id)]);
  expect(sends.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(await prisma.secureLink.count({ where: { scopeId: offer.id } })).toBe(1);
  const emails = await prisma.notificationMessage.findMany({ where: { relatedId: offer.id } });
  expect(emails).toHaveLength(1);
  expect((await getRenewalRisk(W.ctx, tenancyId)).offers[0].emailStatus).toBe("QUEUED");
  await prisma.notificationMessage.update({ where: { id: emails[0].id }, data: { status: "FAILED" } });
  expect((await getRenewalRisk(W.ctx, tenancyId)).nextAction.code).toBe("REVIEW_DELIVERY");
  expect((await listRenewalPipeline(W.ctx, { view: "urgent" })).map((row) => row.tenancyId)).toContain(tenancyId);
  const { desk } = await loadDesk(W.ctx);
  expect(desk.team.some((item) => item.label === "Review failed proposal email")).toBe(true);
});

describe("failed tenant proposal recovery", () => {
  async function prepareEmail() {
    const email = "tenant@example.test";
    const tenant = await prisma.contact.create({ data: { workspaceId: W.workspaceId, kind: "TENANT", name: "Tenant", email } });
    await prisma.tenancy.update({ where: { id: tenancyId }, data: { tenantContactId: tenant.id, endDate: daysFromNow(150) } });
    await captureRentIndex(W.ctx, {
      tenancyId, marketRentAvg: 100000, indexSource: "SMART_RENTAL_INDEX_2025",
      sourceRef: { reference: "index" }, capturedAt: new Date(),
    });
    const rc = await openRenewalCase(W.ctx, tenancyId);
    await serveRenewalNotice(W.ctx, { renewalCaseId: rc.id, serviceMethod: "EMAIL", serviceRef: "reference" });
    const offer = await proposeOffer(W.ctx, { renewalCaseId: rc.id, party: "LANDLORD", annualRent: 84000, paymentSchedule: "4 cheques" });
    const original = await sendOfferToTenant(W.ctx, offer.id);
    const message = await prisma.notificationMessage.findFirstOrThrow({ where: { relatedId: offer.id } });
    return { offer, tenant, rc, original, selection: { messageId: message.id, email } };
  }

  async function failDelivery() {
    await dispatchPending({ "notification.send": async () => { throw new PermanentOutboxError("Rejected by fixture"); } });
  }

  it("replaces a terminal failure once, revokes the previous token and keeps both attempts on one version", async () => {
    const { offer, original, selection } = await prepareEmail();
    const old = await prisma.secureLink.findUniqueOrThrow({ where: { id: original.linkId } });
    await failDelivery();
    expect((await getRenewalRisk(W.ctx, tenancyId)).deliveryReview).toMatchObject({ ready: true, ...selection });
    const sends = await Promise.allSettled([
      resendFailedOffer(W.ctx, offer.id, selection), resendFailedOffer(W.ctx, offer.id, selection),
    ]);
    expect(sends.filter((row) => row.status === "fulfilled")).toEqual([{ status: "fulfilled", value: tenancyId }]);
    expect(await getOfferForLink(old)).toBeNull();
    const risk = await getRenewalRisk(W.ctx, tenancyId);
    expect(risk.deliveryReview).toBeNull();
    expect(risk.offers).toHaveLength(1);
    expect(risk.offers[0].emailAttempts.map((attempt) => attempt.status)).toEqual(["FAILED", "QUEUED"]);
    expect(risk.nextAction.code).toBe("AWAIT_TENANT");
    expect(await prisma.secureLink.count({ where: { scopeId: offer.id, revokedAt: null } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { objectId: offer.id, verb: "renewal.resend_offer" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { objectId: original.linkId, verb: "securelink.revoke" } })).toBe(1);
    await failDelivery();
    await expect(resendFailedOffer(W.ctx, offer.id, selection)).rejects.toThrow(/changed/);
    expect(await prisma.notificationMessage.count({ where: { relatedId: offer.id } })).toBe(2);
  });

  it("requires a terminal job and rejects stale addresses, lost access, changed sign-off and obsolete terms", async () => {
    const { offer, selection, tenant, original, rc } = await prepareEmail();
    const retry = () => resendFailedOffer(W.ctx, offer.id, selection);
    await expect(retry()).rejects.toThrow(/final failure/);
    await prisma.notificationMessage.update({ where: { id: selection.messageId }, data: { status: "FAILED" } });
    expect((await getRenewalRisk(W.ctx, tenancyId)).deliveryReview?.ready).toBe(false);
    await expect(retry()).rejects.toThrow(/final failure/);
    await failDelivery();
    const auditor = await addMember(W.workspaceId, "AUDITOR");
    expect((await getRenewalRisk(auditor.ctx, tenancyId)).deliveryReview).toBeNull();
    await expect(resendFailedOffer(auditor.ctx, offer.id, selection)).rejects.toThrow();
    await expect(resendFailedOffer((await makeWorkspace("Other")).ctx, offer.id, selection)).rejects.toThrow();
    await prisma.contact.update({ where: { id: tenant.id }, data: { email: "changed@example.test" } });
    await expect(retry()).rejects.toThrow(/changed/);
    await prisma.workspace.update({ where: { id: W.workspaceId }, data: { requireRenewalOwnerApproval: true } });
    expect((await getRenewalRisk(W.ctx, tenancyId)).nextAction.approvalBlocked).toBe(true);
    await expect(retry()).rejects.toThrow(/sign-off/);
    await prisma.workspace.update({ where: { id: W.workspaceId }, data: { requireRenewalOwnerApproval: false } });
    await proposeOffer(W.ctx, { renewalCaseId: rc.id, party: "LANDLORD", annualRent: 83000, paymentSchedule: "4 cheques" });
    await expect(retry()).rejects.toThrow(/open/);
    expect(await prisma.notificationMessage.count({ where: { relatedId: offer.id } })).toBe(1);
    expect(await prisma.secureLink.count({ where: { id: original.linkId, revokedAt: null } })).toBe(1);
  });

  it("keeps the link intact on a failed write and never replaces a used link", async () => {
    const { original, selection, offer } = await prepareEmail();
    await failDelivery();
    const originalAudit = audit.recordAudit;
    const spy = vi.spyOn(audit, "recordAudit").mockImplementation((input, db) => {
      if (input.verb === "renewal.resend_offer") throw new Error("Audit unavailable");
      return originalAudit(input, db);
    });
    try {
      await expect(resendFailedOffer(W.ctx, offer.id, selection)).rejects.toThrow(/Audit unavailable/);
    } finally { spy.mockRestore(); }
    expect(await prisma.secureLink.count({ where: { id: original.linkId, revokedAt: null } })).toBe(1);
    await prisma.secureLink.update({ where: { id: original.linkId }, data: { useCount: 1 } });
    await expect(resendFailedOffer(W.ctx, offer.id, selection)).rejects.toThrow(/link history/);
    expect(await prisma.notificationMessage.count({ where: { relatedId: offer.id } })).toBe(1);
  });

  it("prevents a previous tenant from opening or answering a replacement link after reassignment", async () => {
    const { selection, offer } = await prepareEmail();
    await failDelivery();
    await resendFailedOffer(W.ctx, offer.id, selection);
    const link = await prisma.secureLink.findFirstOrThrow({ where: { scopeId: offer.id, revokedAt: null } });
    expect((await getOfferForLink(link))?.offerId).toBe(offer.id);
    const other = await prisma.contact.create({ data: { workspaceId: W.workspaceId, kind: "TENANT", name: "New tenant" } });
    await tenancies.updateTenancy(W.ctx, tenancyId, { tenantContactId: other.id });
    expect(await getOfferForLink(link)).toBeNull();
    for (const action of ["ASK", "COUNTER", "ACCEPT"] as const) {
      await expect(respondToOfferViaLink(link, { action, annualRent: 80000, paymentSchedule: "4 cheques" }))
        .rejects.toMatchObject({ status: 410 });
    }
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe("SENT");
    expect((await prisma.secureLink.findUniqueOrThrow({ where: { id: link.id } })).useCount).toBe(0);
  });

  it("fails closed when the reviewed recipient changes before the worker runs", async () => {
    const { selection, offer, tenant } = await prepareEmail();
    await failDelivery();
    await resendFailedOffer(W.ctx, offer.id, selection);
    await prisma.contact.update({ where: { id: tenant.id }, data: { email: "changed@example.test" } });
    const queued = await prisma.notificationMessage.findFirstOrThrow({ where: { relatedId: offer.id, status: "QUEUED" } });
    const job = await prisma.outbox.findFirstOrThrow({ where: { idempotencyKey: `notification.send:${queued.id}` } });
    await expect(deliverNotification(job.payload as Record<string, unknown>)).rejects.toThrow(/recipient changed/);
  });
});

describe("mintRenewedTenancy — single event, lineage stamped, no back-filled chain", () => {
  async function makeAgreedCase() {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    const offer = await proposeOffer(W.ctx, {
      renewalCaseId: rc.id,
      party: "LANDLORD",
      annualRent: 84_000,
      paymentSchedule: "4 cheques",
    });
    await acceptOffer(W.ctx, offer.id);
    return rc;
  }

  it("settles a proven notice and retires the old renewal dates without dropping unpaid cheques", async () => {
    await tenancies.updateTenancy(W.ctx, tenancyId, { endDate: daysFromNow(93), noticePeriodDays: 90 });
    await setPaymentSchedule(W.ctx, tenancyId, [{ seq: 1, dueDate: daysFromNow(15), amount: 80000 }]);
    const rc = await openRenewalCase(W.ctx, tenancyId);
    const manual = await createManualDeadline(W.ctx, { tenancyId, title: "Follow up", kind: "RENEWAL_DATE", dueAt: daysFromNow(14) });
    const gate = { tenancyId, kind: "NOTICE_GATE" as const };
    expect(await prisma.deadline.count({ where: { ...gate, status: "OPEN" } })).toBe(1);
    await serveRenewalNotice(W.ctx, { renewalCaseId: rc.id, serviceMethod: "EMAIL", serviceRef: "receipt" });
    await regenerateDeadlinesForTenancy(tenancyId);
    expect(await prisma.deadline.count({ where: { ...gate, status: "DONE" } })).toBe(1);
    expect(await prisma.deadline.count({ where: { ...gate, status: "OPEN" } })).toBe(0);
    expect(await prisma.riskFlag.count({ where: { scopeId: tenancyId, code: "NOTICE_GATE_WITHIN_30D", status: "OPEN" } })).toBe(0);
    const offer = await proposeOffer(W.ctx, { renewalCaseId: rc.id, party: "LANDLORD", annualRent: 84000, paymentSchedule: "4 cheques" });
    await acceptOffer(W.ctx, offer.id);
    await mintRenewedTenancy(W.ctx, { renewalCaseId: rc.id, startDate: daysFromNow(94), endDate: daysFromNow(458) });
    await regenerateDeadlinesForTenancy(tenancyId);
    const open = await prisma.deadline.findMany({ where: { tenancyId, status: "OPEN" } });
    expect(open.filter((item) => item.id !== manual.id).map((item) => item.kind)).toEqual(["CHEQUE_DUE"]);
    expect(open.find((item) => item.id === manual.id)?.dueAt).toEqual(daysFromNow(14));
    expect(await runAlertLadders(W.workspaceId)).toBe(0);
    const { desk } = await loadDesk(W.ctx);
    expect(desk.ahead.some((item) => item.gate === "OPEN")).toBe(false);
  });

  it("cancels unserved gates on completion and suppresses stale pre-existing reminders", async () => {
    await tenancies.updateTenancy(W.ctx, tenancyId, { endDate: daysFromNow(93), noticePeriodDays: 90 });
    const rc = await makeAgreedCase();
    const gate = await prisma.deadline.findFirstOrThrow({ where: { tenancyId, kind: "NOTICE_GATE", status: "OPEN" } });
    await mintRenewedTenancy(W.ctx, { renewalCaseId: rc.id, startDate: daysFromNow(94), endDate: daysFromNow(458) });
    expect(await prisma.deadline.findUnique({ where: { id: gate.id } })).toMatchObject({ status: "CANCELLED" });
    // Simulate a historical row. Reading the calendar and running the job must
    // leave the original data untouched until explicit regeneration.
    await prisma.deadline.update({ where: { id: gate.id }, data: { status: "OPEN" } });
    expect((await listDeadlines(W.ctx)).some((row) => row.id === gate.id)).toBe(false);
    expect(await runAlertLadders(W.workspaceId)).toBe(0);
    expect(await prisma.deadline.findUnique({ where: { id: gate.id } })).toMatchObject({ status: "OPEN" });
    await regenerateDeadlinesForTenancy(tenancyId);
    expect(await prisma.deadline.count({ where: { tenancyId, status: "OPEN" } })).toBe(0);
  });

  it("keeps the notice gate open until proof is recorded", async () => {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    await serveRenewalNotice(W.ctx, { renewalCaseId: rc.id, serviceMethod: "EMAIL" });
    await regenerateDeadlinesForTenancy(tenancyId);
    expect(await prisma.deadline.count({ where: { tenancyId, kind: "NOTICE_GATE", status: "OPEN" } })).toBe(1);
  });

  it("rejects changed terms without claiming the case or creating a successor", async () => {
    const rc = await makeAgreedCase();
    const terms = {
      renewalCaseId: rc.id,
      startDate: daysFromNow(61),
      endDate: daysFromNow(425),
      annualRent: 84_000,
      chequeCount: 4,
    };
    for (const changes of [{ annualRent: 91_000 }, { chequeCount: 2 }, { paymentTermsNote: "2 cheques" }]) {
      await expect(mintRenewedTenancy(W.ctx, { ...terms, ...changes })).rejects.toMatchObject({ status: 422 });
    }
    expect(await prisma.tenancy.count({ where: { renewsFromTenancyId: tenancyId } })).toBe(0);
    expect(await prisma.renewalCase.findUniqueOrThrow({ where: { id: rc.id } })).toMatchObject({
      status: "AGREED", renewedTenancyId: null,
    });
    expect(await prisma.evidenceEvent.count({ where: { type: "RENEWAL_COMPLETED" } })).toBe(0);
  });

  it("rolls back the successor and schedule on a late failure, then retries once", async () => {
    const rc = await makeAgreedCase();
    const args = { renewalCaseId: rc.id, startDate: daysFromNow(61), endDate: daysFromNow(425), chequeCount: 4 };
    const spy = vi.spyOn(audit, "recordAudit").mockRejectedValueOnce(new Error("audit unavailable"));
    try {
      await expect(mintRenewedTenancy(W.ctx, args)).rejects.toThrow("audit unavailable");
    } finally {
      spy.mockRestore();
    }
    expect(await prisma.tenancy.count({ where: { renewsFromTenancyId: tenancyId } })).toBe(0);
    expect(await prisma.paymentItem.count()).toBe(0);
    expect(await prisma.evidenceEvent.count({ where: { type: "RENEWAL_COMPLETED" } })).toBe(0);
    const successor = await mintRenewedTenancy(W.ctx, args);
    expect(successor.paymentTermsNote).toBe("4 cheques");
    expect(Number(successor.annualRent)).toBe(84000);
    expect(await prisma.paymentItem.count()).toBe(4);
    const accepted = await prisma.offer.findFirstOrThrow({ where: { renewalCaseId: rc.id, status: "ACCEPTED" } });
    const receipt = await prisma.evidenceEvent.findFirstOrThrow({ where: { type: "RENEWAL_COMPLETED" } });
    expect(receipt.payload).toMatchObject({ acceptedOfferId: accepted.id, acceptedOfferVersion: 1, paymentSchedule: "4 cheques" });
  });

  it("retains bespoke terms without inferring cheque counts from other numbers", async () => {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    const offer = await proposeOffer(W.ctx, {
      renewalCaseId: rc.id, party: "LANDLORD", annualRent: 84000,
      paymentSchedule: "2 transfers, balance on handover", startDate: daysFromNow(61), termMonths: 12,
    });
    await acceptOffer(W.ctx, offer.id);
    const startDate = daysFromNow(61);
    const endDate = new Date(Date.UTC(startDate.getUTCFullYear() + 1, startDate.getUTCMonth(), startDate.getUTCDate() - 1));
    const args = { renewalCaseId: rc.id, startDate, endDate };
    await expect(mintRenewedTenancy(W.ctx, { ...args, chequeCount: 2 })).rejects.toMatchObject({ status: 422 });
    const shiftedStart = daysFromNow(62);
    const shiftedEnd = new Date(Date.UTC(shiftedStart.getUTCFullYear() + 1, shiftedStart.getUTCMonth(), shiftedStart.getUTCDate() - 1));
    await expect(mintRenewedTenancy(W.ctx, { ...args, startDate: shiftedStart, endDate: shiftedEnd })).rejects.toMatchObject({ status: 422 });
    await expect(mintRenewedTenancy(W.ctx, { ...args, endDate: daysFromNow(90) })).rejects.toMatchObject({ status: 422 });
    await expect(mintRenewedTenancy(W.ctx, { ...args, acceptedOfferId: "stale" })).rejects.toMatchObject({ status: 409 });
    const successor = await mintRenewedTenancy(W.ctx, args);
    expect(successor.paymentTermsNote).toBe(offer.paymentSchedule);
    expect(await prisma.paymentItem.count()).toBe(0);
  });

  it("creates the successor, sets renewsFromTenancyId, and emits exactly one RENEWAL_COMPLETED row", async () => {
    const rc = await makeAgreedCase();
    const beforeRows = await prisma.evidenceEvent.count({ where: { type: "RENEWAL_COMPLETED" } });
    const successor = await mintRenewedTenancy(W.ctx, {
      renewalCaseId: rc.id,
      startDate: daysFromNow(61),
      endDate: daysFromNow(425),
      annualRent: 84_000,
    });
    expect(successor.renewsFromTenancyId).toBe(tenancyId);

    const reloadedRc = await prisma.renewalCase.findUnique({ where: { id: rc.id } });
    expect(reloadedRc!.renewedTenancyId).toBe(successor.id);
    expect(reloadedRc!.status).toBe("RENEWED");
    const predecessor = await prisma.tenancy.findUnique({ where: { id: tenancyId } });
    expect(predecessor!.status).toBe("RENEWED");

    // Exactly ONE renewal-completed evidence row, emitted at mint time. No chain.
    const afterRows = await prisma.evidenceEvent.count({ where: { type: "RENEWAL_COMPLETED" } });
    expect(afterRows - beforeRows).toBe(1);
  });

  it("does not back-fill prior renewal events at mint time (the timeline must not lie)", async () => {
    const rc = await makeAgreedCase();
    const priorTypes = ["RENEWAL_ASSESSMENT_CREATED", "OFFER_PROPOSED", "OFFER_ACCEPTED"] as const;
    const before = await prisma.evidenceEvent.count({
      where: { scopeId: { in: [rc.id] }, type: { in: [...priorTypes] } },
    });
    await mintRenewedTenancy(W.ctx, {
      renewalCaseId: rc.id,
      startDate: daysFromNow(61),
      endDate: daysFromNow(425),
      annualRent: 84_000,
    });
    const after = await prisma.evidenceEvent.count({
      where: { scopeId: { in: [rc.id] }, type: { in: [...priorTypes] } },
    });
    // The minting MUST NOT have written any back-dated copies of the earlier events.
    expect(after).toBe(before);
  });

  it("refuses to mint twice (renewedTenancyId is @unique-guarded)", async () => {
    const rc = await makeAgreedCase();
    await mintRenewedTenancy(W.ctx, {
      renewalCaseId: rc.id,
      startDate: daysFromNow(61),
      endDate: daysFromNow(425),
      annualRent: 84_000,
    });
    // Both guards are correct rejections — the status guard fires first because
    // a successful mint moves the case to RENEWED, but should that ever change,
    // the renewedTenancyId guard still catches the second attempt.
    await expect(
      mintRenewedTenancy(W.ctx, {
        renewalCaseId: rc.id,
        startDate: daysFromNow(61),
        endDate: daysFromNow(425),
        annualRent: 84_000,
      }),
    ).rejects.toThrow(/AGREED|already been minted/);
  });

  it("re-arms the successor with an even-split cheque schedule, deadlines and risk", async () => {
    const rc = await makeAgreedCase();
    const successor = await mintRenewedTenancy(W.ctx, {
      renewalCaseId: rc.id,
      startDate: daysFromNow(61),
      endDate: daysFromNow(425),
      annualRent: 84_000,
      chequeCount: 4,
    });
    const items = await prisma.paymentItem.findMany({
      where: { tenancyId: successor.id },
      orderBy: { seq: "asc" },
    });
    expect(items).toHaveLength(4);
    const total = items.reduce((s, i) => s + Number(i.amount), 0);
    expect(total).toBe(84_000);
    expect(await prisma.riskFlag.findFirst({
      where: { code: "CHEQUE_TOTAL_MISMATCH", scopeId: successor.id, status: "OPEN" },
    })).toBeNull();

    const deadlines = await prisma.deadline.findMany({
      where: { tenancyId: successor.id, status: "OPEN" },
    });
    const kinds = deadlines.map((d) => d.kind);
    expect(kinds).toEqual(expect.arrayContaining(["NOTICE_GATE", "CONTRACT_EXPIRY", "RENEWAL_DATE"]));
    expect(kinds.filter((k) => k === "CHEQUE_DUE")).toHaveLength(4);

    const reloaded = await prisma.tenancy.findUnique({ where: { id: successor.id } });
    expect(reloaded!.noticeGateAt).not.toBeNull();
    expect(reloaded!.ejariNo).toBeNull();
    expect(await prisma.riskFlag.findFirst({
      where: { code: "MISSING_EJARI", scopeId: successor.id, status: "OPEN" },
    })).toBeTruthy();

    const completed = await prisma.evidenceEvent.findFirst({
      where: { type: "RENEWAL_COMPLETED", scopeId: rc.id },
    });
    expect(completed!.payload).toMatchObject({ chequeCount: 4, generatedItemCount: 4 });
  });

  it("mints without chequeCount still regenerates deadlines and raises MISSING_EJARI", async () => {
    const rc = await makeAgreedCase();
    const successor = await mintRenewedTenancy(W.ctx, {
      renewalCaseId: rc.id,
      startDate: daysFromNow(61),
      endDate: daysFromNow(425),
      annualRent: 84_000,
    });
    expect(await prisma.paymentItem.count({ where: { tenancyId: successor.id } })).toBe(0);
    const kinds = (
      await prisma.deadline.findMany({ where: { tenancyId: successor.id, status: "OPEN" } })
    ).map((d) => d.kind);
    expect(kinds).toEqual(expect.arrayContaining(["NOTICE_GATE", "CONTRACT_EXPIRY", "RENEWAL_DATE"]));
    expect(kinds.filter((k) => k === "CHEQUE_DUE")).toHaveLength(0);
    expect((await prisma.tenancy.findUnique({ where: { id: successor.id } }))!.noticeGateAt).not.toBeNull();
    expect(await prisma.riskFlag.findFirst({
      where: { code: "MISSING_EJARI", scopeId: successor.id, status: "OPEN" },
    })).toBeTruthy();
  });
});

describe("renewal risk wiring — production paths raise flags", () => {
  it("PROPOSED_INCREASE_ABOVE_INDEX_BAND raises from proposeOffer and follows the active offer", async () => {
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 100_000 }); // ceiling = 84_000
    const rc = await openRenewalCase(W.ctx, tenancyId);

    const high = await proposeOffer(W.ctx, {
      renewalCaseId: rc.id,
      party: "LANDLORD",
      annualRent: 90_000,
      paymentSchedule: "4 cheques",
    });
    const afterHigh = await prisma.renewalCase.findUnique({ where: { id: rc.id } });
    expect(afterHigh!.currentOfferId).toBe(high.id);
    expect(afterHigh!.proposedRent).toBeNull();
    expect(
      await prisma.riskFlag.findFirst({
        where: { scopeId: rc.id, code: "PROPOSED_INCREASE_ABOVE_INDEX_BAND", status: "OPEN" },
      }),
    ).toBeTruthy();

    const low = await proposeOffer(W.ctx, {
      renewalCaseId: rc.id,
      party: "TENANT",
      annualRent: 82_000,
      paymentSchedule: "4 cheques",
    });
    const afterLow = await prisma.renewalCase.findUnique({ where: { id: rc.id } });
    expect(afterLow!.currentOfferId).toBe(low.id);
    expect(
      await prisma.riskFlag.findFirst({
        where: {
          scopeId: rc.id,
          code: "PROPOSED_INCREASE_ABOVE_INDEX_BAND",
          status: { in: ["OPEN", "ACKNOWLEDGED"] },
        },
      }),
    ).toBeNull();
  });

  it("RENEWAL_NOTICE_WINDOW_MISSED raises from the workspace sweep and clears through canonical notice service", async () => {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    await prisma.renewalCase.update({
      where: { id: rc.id },
      data: { noticeGateAt: daysFromNow(-2), noticeServedAt: null },
    });

    await evaluateWorkspaceRisk(W.workspaceId);
    expect(
      await prisma.riskFlag.findFirst({
        where: { scopeId: rc.id, code: "RENEWAL_NOTICE_WINDOW_MISSED", status: "OPEN" },
      }),
    ).toBeTruthy();

    await serveRenewalNotice(W.ctx, { renewalCaseId: rc.id, serviceMethod: "EMAIL", serviceRef: "inbox-ref" });
    expect(
      await prisma.riskFlag.findFirst({
        where: {
          scopeId: rc.id,
          code: "RENEWAL_NOTICE_WINDOW_MISSED",
          status: { in: ["OPEN", "ACKNOWLEDGED"] },
        },
      }),
    ).toBeNull();
  });

  it("the daily sweep skips terminal cases — RENEWED/DECLINED/LAPSED never raise the missed-window flag", async () => {
    const rc = await openRenewalCase(W.ctx, tenancyId);
    // A setup that WOULD raise for a non-terminal case (the test above proves that
    // exact shape raises from the sweep): the notice gate is in the past and no
    // notice was ever served.
    await prisma.renewalCase.update({
      where: { id: rc.id },
      data: { noticeGateAt: daysFromNow(-2), noticeServedAt: null },
    });

    // Drive the SAME case through each terminal status. The sweep
    // (evaluateWorkspaceRisk) must exclude it via its `status notIn` filter, so the
    // missed-window flag is never raised — even though the per-case evaluator has no
    // terminal guard of its own. No hand-editing of the flag table; only the case
    // status changes.
    for (const status of ["RENEWED", "DECLINED", "LAPSED"] as const) {
      await prisma.renewalCase.update({ where: { id: rc.id }, data: { status } });
      await evaluateWorkspaceRisk(W.workspaceId);
      expect(
        await prisma.riskFlag.findFirst({
          where: { scopeId: rc.id, code: "RENEWAL_NOTICE_WINDOW_MISSED" },
        }),
      ).toBeNull();
    }
  });
});

describe("proposeOffer — captures permittedMaxSnapshot at send time", () => {
  it("snapshots the live ceiling onto the offer row and does not auto-update on later captures", async () => {
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 100_000 }); // ceiling = 84_000
    const rc = await openRenewalCase(W.ctx, tenancyId);
    const offer = await proposeOffer(W.ctx, {
      renewalCaseId: rc.id,
      party: "LANDLORD",
      annualRent: 84_000,
      paymentSchedule: "4 cheques",
    });
    expect(offer.permittedMaxSnapshot).not.toBeNull();
    expect(Number(offer.permittedMaxSnapshot)).toBe(84_000);

    // A later capture changes the live ceiling — the prior offer's snapshot must NOT change.
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 120_000 });
    const reread = await prisma.offer.findUnique({ where: { id: offer.id } });
    expect(Number(reread!.permittedMaxSnapshot)).toBe(84_000);
  });
});

describe("renewal risk evaluator — reads the active offer's frozen figures, not mutable fields", () => {
  // The discriminating cases the static "above-ceiling raises a flag" test does NOT
  // exercise: a capture that MOVES after the offer is sent, and the legacy
  // RenewalCase.proposedRent cache. Both are set up to FLIP the verdict if the
  // evaluator read them — so a refactor that repoints at the mutable field fails loud.

  it("reads the offer's frozen ceiling, not a capture that moved after the offer was sent", async () => {
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 100_000 }); // ceiling = 84_000
    const rc = await openRenewalCase(W.ctx, tenancyId);
    // Offer above the frozen ceiling → flag raised; permittedMaxSnapshot frozen at 84_000.
    await proposeOffer(W.ctx, {
      renewalCaseId: rc.id,
      party: "LANDLORD",
      annualRent: 90_000,
      paymentSchedule: "4 cheques",
    });
    expect(
      await prisma.riskFlag.findFirst({
        where: { scopeId: rc.id, code: "PROPOSED_INCREASE_ABOVE_INDEX_BAND", status: "OPEN" },
      }),
    ).toBeTruthy();

    // A LATER capture lifts the LIVE ceiling to 92_000 (gap 33% → 15% band on 80k).
    // If the evaluator re-read the latest capture, 90_000 ≤ 92_000 would CLEAR the
    // flag. The offer's frozen 84_000 snapshot must still win → flag stays OPEN.
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 120_000 });
    await evaluateRenewalRisk(rc.id);
    expect(
      await prisma.riskFlag.findFirst({
        where: { scopeId: rc.id, code: "PROPOSED_INCREASE_ABOVE_INDEX_BAND", status: "OPEN" },
      }),
    ).toBeTruthy();
  });

  it("ignores RenewalCase.proposedRent (legacy cache), reading the active offer's annualRent", async () => {
    await captureRentIndex(W.ctx, { tenancyId, marketRentAvg: 100_000 }); // ceiling = 84_000
    const rc = await openRenewalCase(W.ctx, tenancyId);
    await proposeOffer(W.ctx, {
      renewalCaseId: rc.id,
      party: "LANDLORD",
      annualRent: 90_000, // above ceiling → flag raised
      paymentSchedule: "4 cheques",
    });
    expect(
      await prisma.riskFlag.findFirst({
        where: { scopeId: rc.id, code: "PROPOSED_INCREASE_ABOVE_INDEX_BAND", status: "OPEN" },
      }),
    ).toBeTruthy();

    // Poison the legacy cache field with a value BELOW the ceiling. If a future
    // refactor repointed the evaluator at RenewalCase.proposedRent, 50_000 ≤ 84_000
    // would CLEAR the flag. The active offer's annualRent (90_000) must remain the
    // source of truth → flag stays OPEN.
    await prisma.renewalCase.update({
      where: { id: rc.id },
      data: { proposedRent: new Prisma.Decimal(50_000) },
    });
    await evaluateRenewalRisk(rc.id);
    expect(
      await prisma.riskFlag.findFirst({
        where: { scopeId: rc.id, code: "PROPOSED_INCREASE_ABOVE_INDEX_BAND", status: "OPEN" },
      }),
    ).toBeTruthy();
  });
});
