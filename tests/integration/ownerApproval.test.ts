import { beforeEach, describe, expect, it } from "vitest";
import { renewalApprovalRequired, setRenewalApprovalRequired } from "@/server/services/workspace";
import { addMember, makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import * as clients from "@/server/services/clients";
import * as contacts from "@/server/services/contacts";
import * as properties from "@/server/services/properties";
import * as tenancies from "@/server/services/tenancies";
import * as renewals from "@/server/services/renewals";
import {
  decideApprovalViaLink,
  getApprovalForLink,
  offerApprovalSnapshot,
  ownerSignOffStatus,
  requestOwnerApproval,
} from "@/server/services/approvals";
import { createSecureLink, validateLinkToken } from "@/server/services/secureLinks";
import { loadDesk } from "@/server/services/desk";
import { serveRenewalNotice } from "@/server/services/notice";
import { AuthzError } from "@/server/authz";
import { hashToken, sha256Hex } from "@/server/crypto";
import { APPROVAL_COMMENT_MAX } from "@/lib/approvalLimits";

// Absentee-owner APPROVAL link: a recorded sign-off on an offer's exact terms,
// optional in the default workspace. Consume-first (H4), guarded claim (F2), token never stored.

let W: TestActor;
let tenancyId: string;
let ownerId: string;
let propertyId: string;

async function openCaseAndOffer() {
  const rc = await renewals.openRenewalCase(W.ctx, tenancyId);
  const offer = await renewals.proposeOffer(W.ctx, {
    renewalCaseId: rc.id,
    party: "LANDLORD",
    annualRent: 84_000,
    paymentSchedule: "4 cheques",
  });
  return { rc, offer };
}

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Owner approval WS");
  const client = await clients.createClient(W.ctx, { displayName: "Family Office" });
  const owner = await contacts.createContact(W.ctx, { kind: "OWNER", name: "Absentee Owner" });
  ownerId = owner.id;
  const tenant = await contacts.createContact(W.ctx, { kind: "TENANT", name: "Tenant" });
  const p = await properties.createProperty(W.ctx, {
    clientPrincipalId: client.id,
    ownerContactId: owner.id,
    community: "Marina",
    unitNo: "1204",
  });
  propertyId = p.id;
  tenancyId = (
    await tenancies.createTenancy(W.ctx, {
      propertyId: p.id,
      tenantContactId: tenant.id,
      landlordContactId: owner.id,
      startDate: new Date("2026-01-01"),
      endDate: new Date("2026-12-31"),
      annualRent: 80_000,
      ejariNo: "E-1",
    })
  ).id;
});

describe("absentee-owner APPROVAL link", () => {
  it("request writes Approval + APPROVAL_REQUESTED, hashes the snapshot, never stores the token", async () => {
    const { offer } = await openCaseAndOffer();
    const result = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = result.url.split("/link/")[1]!;
    expect(token).toBeTruthy();

    const approval = await prisma.approval.findUniqueOrThrow({ where: { id: result.approvalId } });
    expect(approval.subjectType).toBe("offer");
    expect(approval.subjectId).toBe(offer.id);
    expect(approval.requestedOfContactId).toBe(ownerId);
    expect(approval.decision).toBeNull();
    const property = await prisma.property.findUniqueOrThrow({ where: { id: propertyId } });
    expect(approval.payloadHash).toBe(sha256Hex(JSON.stringify(offerApprovalSnapshot(offer, property))));

    const evidence = await prisma.evidenceEvent.findFirstOrThrow({
      where: { type: "APPROVAL_REQUESTED", scopeId: offer.id },
    });
    expect(JSON.stringify(evidence.payload)).not.toContain(token);
    expect(evidence.payload).toMatchObject({ approvalId: approval.id, version: offer.version });

    const link = await prisma.secureLink.findFirstOrThrow({
      where: { purpose: "APPROVAL", scopeId: offer.id },
    });
    expect(link.tokenHash).toBe(hashToken(token));
    expect(link.tokenHash).not.toBe(token);
    expect(link.maxUses).toBe(1);
  });

  it("APPROVED via link records the decision, APPROVAL_GRANTED as TENANT_LINK, useCount 1", async () => {
    const { offer, rc } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    const caseBefore = (await prisma.renewalCase.findUniqueOrThrow({ where: { id: rc.id } })).status;

    const decided = await decideApprovalViaLink(token, "APPROVED");
    expect(decided.decision).toBe("APPROVED");

    const approval = await prisma.approval.findUniqueOrThrow({ where: { id: decided.approvalId } });
    expect(approval.decision).toBe("APPROVED");
    expect(approval.decidedAt).not.toBeNull();
    expect(decided.recordedAt).toBe(approval.decidedAt?.toISOString());

    const granted = await prisma.evidenceEvent.findFirstOrThrow({
      where: { type: "APPROVAL_GRANTED", scopeId: offer.id },
    });
    expect(granted.actorType).toBe("TENANT_LINK");
    expect(granted.actorId).toBeNull();
    expect(granted.propertyId).toBe(propertyId);
    expect(granted.payload).toMatchObject({
      viaLink: true,
      decision: "APPROVED",
      offerVersion: offer.version,
      offerStatus: "SENT",
    });
    expect(JSON.stringify(granted.payload)).not.toContain(token);

    const link = await prisma.secureLink.findFirstOrThrow({ where: { purpose: "APPROVAL", scopeId: offer.id } });
    expect(link.useCount).toBe(1);

    // Record, not a gate: offer and case are unchanged (proposeOffer already moved the case to NEGOTIATING).
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe("SENT");
    expect((await prisma.renewalCase.findUniqueOrThrow({ where: { id: rc.id } })).status).toBe(caseBefore);
  });

  it("REJECTED via link records APPROVAL_REJECTED and leaves offer/case untouched", async () => {
    const { offer, rc } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    const caseBefore = (await prisma.renewalCase.findUniqueOrThrow({ where: { id: rc.id } })).status;

    await decideApprovalViaLink(token, "REJECTED", "too high");
    const rejected = await prisma.evidenceEvent.findFirstOrThrow({
      where: { type: "APPROVAL_REJECTED", scopeId: offer.id },
    });
    expect(rejected.actorType).toBe("TENANT_LINK");
    expect(rejected.propertyId).toBe(propertyId);
    expect(rejected.payload).toMatchObject({
      decision: "REJECTED",
      comment: "too high",
      offerStatus: "SENT",
    });
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offer.id } })).status).toBe("SENT");
    expect((await prisma.renewalCase.findUniqueOrThrow({ where: { id: rc.id } })).status).toBe(caseBefore);
  });

  it("second decide on the same link 409s and writes no second evidence row", async () => {
    const { offer } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    await decideApprovalViaLink(token, "APPROVED");

    await expect(decideApprovalViaLink(token, "REJECTED")).rejects.toMatchObject({ status: 400 });
    expect(await prisma.evidenceEvent.count({ where: { type: { in: ["APPROVAL_GRANTED", "APPROVAL_REJECTED"] }, scopeId: offer.id } })).toBe(1);
    expect(await prisma.approval.count({ where: { subjectId: offer.id, decision: "APPROVED" } })).toBe(1);
  });

  it("two concurrent decides yield exactly one winner", async () => {
    const { offer } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;

    const results = await Promise.allSettled([
      decideApprovalViaLink(token, "APPROVED"),
      decideApprovalViaLink(token, "REJECTED"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const loser = (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason;
    expect(loser).toBeInstanceOf(AuthzError);

    const decided = await prisma.approval.findMany({ where: { subjectId: offer.id, decision: { not: null } } });
    expect(decided).toHaveLength(1);
    expect(await prisma.evidenceEvent.count({
      where: { type: { in: ["APPROVAL_GRANTED", "APPROVAL_REJECTED"] }, scopeId: offer.id },
    })).toBe(1);
  });

  it("expired, revoked and wrong-purpose tokens fail closed with no state change", async () => {
    const { offer } = await openCaseAndOffer();
    const { url, approvalId } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    const link = await prisma.secureLink.findFirstOrThrow({ where: { purpose: "APPROVAL", scopeId: offer.id } });

    await prisma.secureLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(decideApprovalViaLink(token, "APPROVED")).rejects.toMatchObject({ status: 400 });
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } })).decision).toBeNull();

    await prisma.secureLink.update({
      where: { id: link.id },
      data: { expiresAt: new Date(Date.now() + 86_400_000), revokedAt: new Date() },
    });
    await expect(decideApprovalViaLink(token, "APPROVED")).rejects.toMatchObject({ status: 400 });
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } })).decision).toBeNull();

    const { url: offerUrl } = await createSecureLink(W.ctx, {
      purpose: "TENANT_OFFER",
      scopeType: "OFFER",
      scopeId: offer.id,
    });
    const offerToken = offerUrl.split("/link/")[1]!;
    const offerLink = await prisma.secureLink.findFirstOrThrow({ where: { purpose: "TENANT_OFFER", scopeId: offer.id } });
    await expect(decideApprovalViaLink(offerToken, "APPROVED")).rejects.toMatchObject({ status: 400 });
    expect((await prisma.secureLink.findUniqueOrThrow({ where: { id: offerLink.id } })).useCount).toBe(0);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } })).decision).toBeNull();
  });

  it("projects the requesting workspace and opening rent from the offer’s own renewal case", async () => {
    const { offer } = await openCaseAndOffer();
    const other = await makeWorkspace("Another Workspace");
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const validation = await validateLinkToken(url.split("/link/")[1]!);
    if (!validation.ok) throw new Error("Expected active approval link");
    // A later correction to the underlying tenancy is not the pinned case baseline.
    await prisma.tenancy.update({ where: { id: tenancyId }, data: { annualRent: 97_000 } });
    const view = await getApprovalForLink(validation.link);
    expect(view).toMatchObject({
      requester: "Owner approval WS", currentAnnualRent: 80_000, annualRent: 84_000, version: offer.version,
    });
    expect(view).not.toHaveProperty("ownerId");
    expect(await getApprovalForLink({ ...validation.link, workspaceId: other.workspaceId })).toBeNull();
  });

  it("omits the baseline for a legacy offer without a renewal case", async () => {
    const { offer } = await openCaseAndOffer();
    await prisma.offer.update({ where: { id: offer.id }, data: { renewalCaseId: null } });
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const validation = await validateLinkToken(url.split("/link/")[1]!);
    if (!validation.ok) throw new Error("Expected active approval link");
    expect(await getApprovalForLink(validation.link)).toMatchObject({ currentAnnualRent: null });
  });

  it("getApprovalForLink returns null for a wrong-purpose or already-decided link", async () => {
    const { offer } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    const validation = await validateLinkToken(token);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    const view = await getApprovalForLink(validation.link);
    expect(view?.annualRent).toBe(84_000);
    expect(view?.unit).toContain("Marina");

    await decideApprovalViaLink(token, "APPROVED");
    // maxUses=1: token is exhausted; even if we load the row, pending Approval is gone.
    const spent = await prisma.secureLink.findFirstOrThrow({ where: { purpose: "APPROVAL", scopeId: offer.id } });
    expect(await getApprovalForLink(spent)).toBeNull();

    const { linkId } = await createSecureLink(W.ctx, {
      purpose: "TENANT_OFFER",
      scopeType: "OFFER",
      scopeId: offer.id,
    });
    const other = await prisma.secureLink.findUniqueOrThrow({ where: { id: linkId } });
    expect(await getApprovalForLink(other)).toBeNull();
  });

  it("clamps the owner comment before it enters the insert-only evidence payload", async () => {
    const { offer } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    await decideApprovalViaLink(token, "REJECTED", "x".repeat(APPROVAL_COMMENT_MAX + 1_000));
    const rejected = await prisma.evidenceEvent.findFirstOrThrow({
      where: { type: "APPROVAL_REJECTED", scopeId: offer.id },
    });
    expect((rejected.payload as { comment: string }).comment).toHaveLength(APPROVAL_COMMENT_MAX);
  });

  it("re-request supersedes the prior pending row and revokes the old link", async () => {
    const { offer } = await openCaseAndOffer();
    const first = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const firstToken = first.url.split("/link/")[1]!;
    const firstRequested = await prisma.evidenceEvent.findFirstOrThrow({
      where: { type: "APPROVAL_REQUESTED", scopeId: offer.id },
    });

    const second = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    expect(second.approvalId).not.toBe(first.approvalId);

    const prior = await prisma.approval.findUniqueOrThrow({ where: { id: first.approvalId } });
    expect(prior.decision).toBeNull();
    expect(prior.decidedAt).not.toBeNull();
    const open = await prisma.approval.findMany({
      where: { subjectId: offer.id, decision: null, decidedAt: null },
    });
    expect(open).toHaveLength(1);
    expect(open[0]!.id).toBe(second.approvalId);

    const requested = await prisma.evidenceEvent.findMany({
      where: { type: "APPROVAL_REQUESTED", scopeId: offer.id },
      orderBy: { createdAt: "asc" },
    });
    expect(requested).toHaveLength(2);
    expect(requested[0]!.supersedesId).toBeNull();
    expect(requested[1]!.supersedesId).toBe(firstRequested.id);

    await expect(decideApprovalViaLink(firstToken, "APPROVED")).rejects.toMatchObject({ status: 400 });
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: second.approvalId } })).decision).toBeNull();

    const secondToken = second.url.split("/link/")[1]!;
    const decided = await decideApprovalViaLink(secondToken, "APPROVED");
    expect(decided.approvalId).toBe(second.approvalId);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: second.approvalId } })).decision).toBe("APPROVED");
  });
});

describe("owner authority and exact terms", () => {
  it("declines unrelated contacts, even another owner in this workspace", async () => {
    const { offer } = await openCaseAndOffer();
    const other = await contacts.createContact(W.ctx, { kind: "OWNER", name: "Other" });
    await expect(requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: other.id })).rejects.toMatchObject({ status: 422 });
    expect(await prisma.approval.count()).toBe(0);
  });

  it.each(["rent", "start", "end", "owner", "version"])("rejects stale links after a change of %s", async (change) => {
    const { offer, rc } = await openCaseAndOffer();
    const { url, approvalId } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    const token = url.split("/link/")[1]!;
    const link = await prisma.secureLink.findUniqueOrThrow({ where: { tokenHash: hashToken(token) } });
    expect(await ownerSignOffStatus(W.ctx, offer.id)).toBe("Pending");
    if (change === "owner") {
      const other = await contacts.createContact(W.ctx, { kind: "OWNER", name: "New owner" });
      await prisma.tenancy.update({ where: { id: tenancyId }, data: { landlordContactId: other.id } });
    } else if (change === "version") {
      await renewals.proposeOffer(W.ctx, {
        renewalCaseId: rc.id, party: "LANDLORD", annualRent: 84_000, paymentSchedule: "4 cheques",
      });
    } else {
      const data = change === "rent" ? { annualRent: 86_000 }
        : change === "start" ? { proposedStartDate: new Date("2027-01-01") }
        : { proposedEndDate: new Date("2027-12-31") };
      await prisma.offer.update({ where: { id: offer.id }, data });
    }
    expect(await getApprovalForLink(link)).toBeNull();
    await expect(decideApprovalViaLink(token, "APPROVED")).rejects.toMatchObject({ status: 400 });
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } })).decision).toBeNull();
    expect((await prisma.secureLink.findUniqueOrThrow({ where: { id: link.id } })).useCount).toBe(0);
    expect(await ownerSignOffStatus(W.ctx, offer.id)).toBe(change === "version" ? "Unavailable" : "Out of date");
  });

  it("preserves historical evidence without carrying approval to changed terms", async () => {
    const { offer } = await openCaseAndOffer();
    const { url } = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    await decideApprovalViaLink(url.split("/link/")[1]!, "APPROVED");
    expect(await ownerSignOffStatus(W.ctx, offer.id)).toBe("Approved");
    await prisma.offer.update({ where: { id: offer.id }, data: { paymentSchedule: "2 cheques" } });
    expect(await ownerSignOffStatus(W.ctx, offer.id)).toBe("Out of date");
    expect(await prisma.evidenceEvent.count({ where: { type: "APPROVAL_GRANTED", scopeId: offer.id } })).toBe(1);
  });

  it("serialises concurrent requests and honours only the live link", async () => {
    const { offer } = await openCaseAndOffer();
    const requests = await Promise.all([1, 2].map(() => requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId })));
    const links = await prisma.secureLink.findMany({ where: { scopeId: offer.id, purpose: "APPROVAL" } });
    expect(links.filter((link) => !link.revokedAt)).toHaveLength(1);
    expect(await prisma.approval.count({ where: { subjectId: offer.id, decidedAt: null } })).toBe(1);
    const active = links.find((link) => !link.revokedAt)!;
    const current = requests.find((r) => hashToken(r.url.split("/link/")[1]!) === active.tokenHash)!;
    expect((await getApprovalForLink(active))?.approvalId).toBe(current.approvalId);
    const unrelated = await createSecureLink(W.ctx, { purpose: "APPROVAL", scopeType: "OFFER", scopeId: offer.id, contactId: ownerId });
    await expect(decideApprovalViaLink(unrelated.url.split("/link/")[1]!, "REJECTED")).rejects.toMatchObject({ status: 400 });
    expect((await decideApprovalViaLink(current.url.split("/link/")[1]!, "APPROVED")).approvalId).toBe(current.approvalId);
  });
});

describe("workspace renewal approval rule", () => {
  it("defaults off, controls configuration by capability and audits changes per workspace", async () => {
    const admin = await addMember(W.workspaceId, "ORG_ADMIN");
    expect(await renewalApprovalRequired(W.ctx)).toBe(false);
    await expect(setRenewalApprovalRequired(W.ctx, true)).rejects.toThrow(/lacks/);
    await setRenewalApprovalRequired(admin.ctx, true);
    await setRenewalApprovalRequired(admin.ctx, true);
    expect(await renewalApprovalRequired(W.ctx)).toBe(true);
    expect(await renewalApprovalRequired((await makeWorkspace("Other office")).ctx)).toBe(false);
    await setRenewalApprovalRequired(admin.ctx, false);
    expect(await renewalApprovalRequired(W.ctx)).toBe(false);
    const changes = await prisma.auditEvent.findMany({
      where: { workspaceId: W.workspaceId, objectType: "Workspace", actorId: admin.ctx.userId },
    });
    expect(changes.map((e) => e.verb).sort()).toEqual(["workspace.allow_optional_renewal_approval", "workspace.require_renewal_approval"]);
  });

  it("keeps drafting open and rolls back delivery for missing, pending, rejected or stale approval", async () => {
    await setRenewalApprovalRequired((await addMember(W.workspaceId, "WORKSPACE_ADMIN")).ctx, true);
    const { offer } = await openCaseAndOffer();
    const send = () => renewals.sendOfferToTenant(W.ctx, offer.id);
    const request = () => requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
    await expect(send()).rejects.toThrow(/Owner sign-off/);
    const first = await request();
    await expect(send()).rejects.toThrow(/Owner sign-off/);
    await decideApprovalViaLink(first.url.split("/link/")[1]!, "REJECTED");
    await expect(send()).rejects.toThrow(/Owner sign-off/);
    await decideApprovalViaLink((await request()).url.split("/link/")[1]!, "APPROVED");
    await prisma.offer.update({ where: { id: offer.id }, data: { paymentSchedule: "2 cheques" } });
    await expect(send()).rejects.toThrow(/Owner sign-off/);
    expect(await prisma.secureLink.count({ where: { scopeId: offer.id, purpose: "TENANT_OFFER" } })).toBe(0);
    expect(await prisma.notificationMessage.count({ where: { relatedId: offer.id } })).toBe(0);
    await decideApprovalViaLink((await request()).url.split("/link/")[1]!, "APPROVED");
    await expect(send()).resolves.toHaveProperty("url");
  });

  it("requires the counter's own approval and rechecks it before creating a successor", async () => {
    const { rc, offer } = await openCaseAndOffer();
    const approve = async (offerId: string) => {
      const request = await requestOwnerApproval(W.ctx, { offerId, contactId: ownerId });
      await decideApprovalViaLink(request.url.split("/link/")[1]!, "APPROVED");
    };
    await approve(offer.id);
    const counter = await renewals.proposeOffer(W.ctx, {
      renewalCaseId: rc.id, party: "TENANT", annualRent: 84_000, paymentSchedule: "2 cheques",
    });
    await setRenewalApprovalRequired((await addMember(W.workspaceId, "ORG_ADMIN")).ctx, true);
    await expect(renewals.acceptOffer(W.ctx, counter.id)).rejects.toThrow(/Owner sign-off/);
    await approve(counter.id);
    await renewals.acceptOffer(W.ctx, counter.id);
    const mint = () => renewals.mintRenewedTenancy(W.ctx, {
      renewalCaseId: rc.id, acceptedOfferId: counter.id, startDate: new Date("2027-01-01"),
      endDate: new Date("2027-12-31"), chequeCount: 2,
    });
    const newer = await requestOwnerApproval(W.ctx, { offerId: counter.id, contactId: ownerId });
    await expect(mint()).rejects.toThrow(/Owner sign-off/);
    expect(await prisma.tenancy.count({ where: { renewsFromTenancyId: tenancyId } })).toBe(0);
    await decideApprovalViaLink(newer.url.split("/link/")[1]!, "APPROVED");
    await expect(mint()).resolves.toMatchObject({ renewsFromTenancyId: tenancyId });
  });
});

it("shows the same approval step on the Desk and in the case until the accepted version is approved", async () => {
  await renewals.captureRentIndex(W.ctx, {
    tenancyId, marketRentAvg: 100_000, indexSource: "SMART_RENTAL_INDEX_2025",
    sourceRef: { reference: "Test source" },
  });
  const rc = await renewals.openRenewalCase(W.ctx, tenancyId);
  await serveRenewalNotice(W.ctx, { renewalCaseId: rc.id, serviceMethod: "EMAIL", serviceRef: "test receipt" });
  const offer = await renewals.proposeOffer(W.ctx, {
    renewalCaseId: rc.id, party: "LANDLORD", annualRent: 84_000, paymentSchedule: "4 cheques",
  });
  await renewals.acceptOffer(W.ctx, offer.id);
  const ready = () => renewals.listRenewalPipeline(W.ctx, { view: "ready-to-complete" });
  expect(await ready()).toHaveLength(1);
  await setRenewalApprovalRequired((await addMember(W.workspaceId, "ORG_ADMIN")).ctx, true);
  expect(await ready()).toHaveLength(0);
  const action = (await renewals.getRenewalRisk(W.ctx, tenancyId)).nextAction;
  expect(action).toMatchObject({ label: "Review owner sign-off", approvalBlocked: true });
  expect((await loadDesk(W.ctx)).desk.team.find((e) => e.key === `renewal:${tenancyId}`)).toMatchObject({
    label: action.label, href: action.href,
  });
  const request = await requestOwnerApproval(W.ctx, { offerId: offer.id, contactId: ownerId });
  await decideApprovalViaLink(request.url.split("/link/")[1]!, "APPROVED");
  expect((await ready())[0]?.nextAction.label).toBe("Complete renewal");
  await prisma.offer.update({ where: { id: offer.id }, data: { paymentSchedule: "2 cheques" } });
  expect(await ready()).toHaveLength(0);
});
