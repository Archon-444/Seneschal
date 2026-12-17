import { beforeEach, describe, expect, it } from "vitest";
import { addMember, makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import * as clients from "@/server/services/clients";
import * as contacts from "@/server/services/contacts";
import * as properties from "@/server/services/properties";
import * as tenancies from "@/server/services/tenancies";
import * as renewals from "@/server/services/renewals";

// 2B #17 — authenticated counter-offer. A TENANT persona responds to a renewal offer
// on their own tenancy in-app (the login counterpart to respondToOfferViaLink), gated
// by getTenancy's contact scope. A sibling tenant cannot respond.

let W: TestActor;
let tenant: TestActor;
let sibling: TestActor;
let ownTenancyId: string;
let siblingTenancyId: string;

async function draftOfferOn(tenancyId: string) {
  const rc = await renewals.openRenewalCase(W.ctx, tenancyId);
  return renewals.proposeOffer(W.ctx, {
    renewalCaseId: rc.id, party: "LANDLORD", annualRent: 99000, paymentSchedule: "2 cheques",
  });
}

async function landlordOfferOn(tenancyId: string) {
  const offer = await draftOfferOn(tenancyId);
  await renewals.sendOfferToTenant(W.ctx, offer.id);
  return offer;
}

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Auth offer WS");
  const client = await clients.createClient(W.ctx, { displayName: "Owner Co" });
  const owner = await contacts.createContact(W.ctx, { kind: "OWNER", name: "Owner" });
  const tc = await contacts.createContact(W.ctx, { kind: "TENANT", name: "Own Tenant" });
  const sc = await contacts.createContact(W.ctx, { kind: "TENANT", name: "Sibling Tenant" });
  const p1 = await properties.createProperty(W.ctx, { clientPrincipalId: client.id, ownerContactId: owner.id, community: "Marina", unitNo: "1" });
  const p2 = await properties.createProperty(W.ctx, { clientPrincipalId: client.id, ownerContactId: owner.id, community: "JLT", unitNo: "2" });
  ownTenancyId = (await tenancies.createTenancy(W.ctx, { propertyId: p1.id, tenantContactId: tc.id, landlordContactId: owner.id, startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31"), annualRent: 90000, ejariNo: "E-1" })).id;
  siblingTenancyId = (await tenancies.createTenancy(W.ctx, { propertyId: p2.id, tenantContactId: sc.id, landlordContactId: owner.id, startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31"), annualRent: 80000, ejariNo: "E-2" })).id;
  tenant = await addMember(W.workspaceId, "TENANT", undefined, tc.id);
  sibling = await addMember(W.workspaceId, "TENANT", undefined, sc.id);
});

describe("authenticated tenant offer response", () => {
  it("lists only own-tenancy offers; a sibling tenancy is denied", async () => {
    const offer = await landlordOfferOn(ownTenancyId);
    expect(await renewals.tenanciesAwaitingTenantReply(tenant.ctx)).toEqual(new Set([ownTenancyId]));
    expect(await renewals.tenanciesAwaitingTenantReply(sibling.ctx)).toEqual(new Set());
    const mine = await renewals.listOffersForTenant(tenant.ctx, ownTenancyId);
    expect(mine).toMatchObject([{ id: offer.id, canRespond: true }]);
    await expect(renewals.listOffersForTenant(tenant.ctx, siblingTenancyId)).rejects.toThrow();
  });

  it("keeps prepared terms private before issuance, including when sign-off is required", async () => {
    const draft = await draftOfferOn(ownTenancyId);
    expect(await renewals.tenanciesAwaitingTenantReply(tenant.ctx)).toEqual(new Set());
    expect(await renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).toEqual([]);
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, draft.id, { action: "ACCEPT" })).rejects.toMatchObject({ status: 409 });
    await prisma.workspace.update({ where: { id: W.workspaceId }, data: { requireRenewalOwnerApproval: true } });
    await expect(renewals.sendOfferToTenant(W.ctx, draft.id)).rejects.toThrow(/sign-off/);
    expect(await renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).toEqual([]);
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, draft.id, {
      action: "COUNTER", annualRent: 93000, paymentSchedule: "4 cheques",
    })).rejects.toMatchObject({ status: 409 });
    expect(await prisma.offer.count({ where: { tenancyId: ownTenancyId } })).toBe(1);
  });

  it("retains issued history but refuses stale offers and hides the next draft", async () => {
    const issued = await landlordOfferOn(ownTenancyId);
    const draft = await draftOfferOn(ownTenancyId);
    expect(await renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).toMatchObject([
      { id: issued.id, canRespond: false, status: "SUPERSEDED" },
    ]);
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, issued.id, { action: "ASK" })).rejects.toMatchObject({ status: 409 });
    await renewals.sendOfferToTenant(W.ctx, draft.id);
    expect(await renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).toMatchObject([
      { id: draft.id, canRespond: true }, { id: issued.id, canRespond: false },
    ]);
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, issued.id, { action: "ACCEPT" })).rejects.toMatchObject({ status: 409 });
  });

  it("counters in-app: creates a TENANT offer (party USER actor, not via link)", async () => {
    const offer = await landlordOfferOn(ownTenancyId);
    await renewals.respondToOfferAsTenant(tenant.ctx, offer.id, {
      action: "COUNTER", annualRent: 93000, paymentSchedule: "4 cheques",
    });
    const offers = await renewals.listOffersForTenant(tenant.ctx, ownTenancyId);
    const counter = offers.find((o) => o.party === "TENANT" && o.status === "COUNTERED");
    expect(counter).toBeTruthy();
    expect(counter!.viaSecureLinkId).toBeNull(); // authenticated, not via link
    const ev = await prisma.evidenceEvent.findFirst({ where: { type: "OFFER_COUNTERED", scopeId: counter!.id } });
    expect(ev!.actorType).toBe("USER");
    expect(ev!.actorId).toBe(tenant.userId);
    expect(offers.every((o) => !o.canRespond)).toBe(true);
    expect(await renewals.tenanciesAwaitingTenantReply(tenant.ctx)).toEqual(new Set());
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, counter!.id, { action: "ACCEPT" })).rejects.toMatchObject({ status: 409 });
    expect(await prisma.offer.count({ where: { tenancyId: ownTenancyId, status: "ACCEPTED" } })).toBe(0);
  });

  it("accepts an issued offer in-app after a policy change without consuming the public link", async () => {
    const offer = await landlordOfferOn(ownTenancyId);
    await prisma.workspace.update({ where: { id: W.workspaceId }, data: { requireRenewalOwnerApproval: true } });
    await renewals.respondToOfferAsTenant(tenant.ctx, offer.id, { action: "ACCEPT" });
    const reloaded = await prisma.offer.findUnique({ where: { id: offer.id } });
    expect(reloaded!.status).toBe("ACCEPTED");
    expect(await renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).toMatchObject([{ id: offer.id, canRespond: false }]);
    expect(await prisma.secureLink.findFirstOrThrow({ where: { scopeId: offer.id } })).toMatchObject({ useCount: 0 });
  });

  it("limits previous proposals and counters to their recipient after a tenant change", async () => {
    const first = await landlordOfferOn(ownTenancyId);
    const link = await prisma.secureLink.findFirstOrThrow({ where: { scopeId: first.id, purpose: "TENANT_OFFER" } });
    await renewals.respondToOfferViaLink(link, { action: "COUNTER", annualRent: 95000, paymentSchedule: "4 cheques" });
    const next = await landlordOfferOn(ownTenancyId);
    await renewals.respondToOfferAsTenant(tenant.ctx, next.id, { action: "COUNTER", annualRent: 96000, paymentSchedule: "2 cheques" });
    const latest = await landlordOfferOn(ownTenancyId);
    expect(await renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).toHaveLength(5);
    await tenancies.updateTenancy(W.ctx, ownTenancyId, { tenantContactId: sibling.ctx.subjectContactId! });
    await expect(renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).rejects.toThrow();
    expect(await renewals.listOffersForTenant(sibling.ctx, ownTenancyId)).toEqual([]);
    await expect(renewals.respondToOfferAsTenant(sibling.ctx, latest.id, { action: "ACCEPT" })).rejects.toMatchObject({ status: 409 });
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, latest.id, { action: "ACCEPT" })).rejects.toThrow();
    const replacement = await landlordOfferOn(ownTenancyId);
    expect(await renewals.listOffersForTenant(sibling.ctx, ownTenancyId)).toMatchObject([{ id: replacement.id, canRespond: true }]);
  });

  it("rejects a stale portal context after membership revocation", async () => {
    const offer = await landlordOfferOn(ownTenancyId);
    await prisma.membership.updateMany({
      where: { workspaceId: W.workspaceId, userId: tenant.userId, role: "TENANT" }, data: { revokedAt: new Date() },
    });
    await expect(renewals.listOffersForTenant(tenant.ctx, ownTenancyId)).rejects.toThrow();
    await expect(renewals.respondToOfferAsTenant(tenant.ctx, offer.id, { action: "ACCEPT" })).rejects.toThrow();
    expect(await prisma.offer.findUniqueOrThrow({ where: { id: offer.id } })).toMatchObject({ status: "SENT" });
  });

  it("a sibling tenant cannot respond to another tenant's offer", async () => {
    const offer = await landlordOfferOn(ownTenancyId);
    await expect(
      renewals.respondToOfferAsTenant(sibling.ctx, offer.id, { action: "ACCEPT" }),
    ).rejects.toThrow();
  });

  it("a landlord persona cannot use the tenant response path (no offers.respond)", async () => {
    const offer = await landlordOfferOn(ownTenancyId);
    const ownerC = await contacts.createContact(W.ctx, { kind: "OWNER", name: "L2" });
    const landlord = await addMember(W.workspaceId, "LANDLORD", undefined, ownerC.id);
    await expect(
      renewals.respondToOfferAsTenant(landlord.ctx, offer.id, { action: "ACCEPT" }),
    ).rejects.toThrow(/offers\.respond/);
  });
});
