import { beforeEach, describe, expect, it } from "vitest";
import { addMember, makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import { getTenancy } from "@/server/services/tenancies";
import { listDeadlines } from "@/server/services/deadlines";
import { listLandlordPortalUnits, listTenantPortalTenancies, paymentAttention, paymentSummary } from "@/server/services/portalHome";

const date = (value: string) => new Date(value);
const today = date("2026-12-16");
let owner: TestActor;
let tenant: TestActor;
let formerOwner: TestActor;
let workspaceId: string;
let ownerContactId: string;
let tenantContactId: string;
let formerOwnerContactId: string;

beforeEach(async () => {
  await resetDb();
  workspaceId = (await makeWorkspace("Portal status", { type: "OWNER" })).workspaceId;
  const [ownerContact, tenantContact, formerOwnerContact] = await Promise.all([
    prisma.contact.create({ data: { workspaceId, kind: "OWNER", name: "Current owner" } }),
    prisma.contact.create({ data: { workspaceId, kind: "TENANT", name: "Tenant with lease" } }),
    prisma.contact.create({ data: { workspaceId, kind: "OWNER", name: "Former owner" } }),
  ]);
  ownerContactId = ownerContact.id;
  tenantContactId = tenantContact.id;
  formerOwnerContactId = formerOwnerContact.id;
  [owner, tenant, formerOwner] = await Promise.all([
    addMember(workspaceId, "LANDLORD", undefined, ownerContactId),
    addMember(workspaceId, "TENANT", undefined, tenantContactId),
    addMember(workspaceId, "LANDLORD", undefined, formerOwnerContactId),
  ]);
});

async function property(community: string) {
  return prisma.property.create({ data: { workspaceId, community, ownerContactId } });
}

async function lease(propertyId: string, start: string, end: string, subject = tenantContactId, landlord = ownerContactId) {
  return prisma.tenancy.create({ data: {
    workspaceId, propertyId, startDate: date(start), endDate: date(end),
    annualRent: 80_000, tenantContactId: subject, landlordContactId: landlord,
  } });
}

describe("portal home", () => {
  it("finds the tenant's rental records independently of payments and never falls back to workspace scope", async () => {
    const own = await lease((await property("No cheque lease")).id, "2026-01-01", "2026-12-31");
    const anotherContact = await prisma.contact.create({ data: { workspaceId, kind: "TENANT", name: "Another tenant" } });
    await lease((await property("Another lease")).id, "2026-01-01", "2026-12-31", anotherContact.id);
    const leases = await listTenantPortalTenancies(tenant.ctx);
    expect(leases.map((t) => t.id)).toEqual([own.id]);
    expect(leases[0].paymentItems).toEqual([]);
    await expect(listTenantPortalTenancies({ ...tenant.ctx, subjectContactId: null })).rejects.toThrow();
  });

  it("prioritizes bounced and overdue items ahead of planned payments; ignores cleared items", () => {
    const upcoming = { seq: 1, status: "SCHEDULED", dueDate: date("2026-12-17") } as const;
    const bounced = { seq: 2, status: "BOUNCED", dueDate: date("2026-12-16") } as const;
    const pastDue = { seq: 3, status: "REQUESTED", dueDate: date("2026-12-15") } as const;
    const cleared = { seq: 4, status: "CLEARED", dueDate: date("2026-12-14") } as const;
    const items = [upcoming, bounced, pastDue, cleared];
    expect(paymentAttention(items, today)).toEqual({ state: "overdue", item: pastDue });
    expect(paymentAttention([upcoming, bounced], today)).toEqual({ state: "bounced", item: bounced });
    expect(paymentAttention([upcoming, cleared], today)).toEqual({ state: "upcoming", item: upcoming });
    expect(paymentAttention([cleared], today)).toBeNull();
  });

  it("distinguishes missing, cancelled and processing schedules from cleared payments", () => {
    const payment = { seq: 1, dueDate: today };
    const cleared = { ...payment, status: "CLEARED" } as const;
    const cancelled = { ...payment, status: "CANCELLED" } as const;
    expect(paymentSummary([], today).state).toBe("missing");
    expect(paymentSummary([cancelled], today).state).toBe("cancelled");
    expect(paymentSummary([cancelled, cleared], today).state).toBe("cleared");
    for (const status of ["DEPOSITED", "RECEIVED"] as const) {
      const held = { ...payment, status };
      const later = { seq: 2, status: "SCHEDULED", dueDate: date("2027-03-15") } as const;
      expect(paymentSummary([cleared, held], today)).toEqual({ state: "processing", item: null, processing: [held] });
      expect(paymentSummary([held, later], today)).toEqual({ state: "upcoming", item: later, processing: [held] });
    }
    expect(paymentSummary([{ ...payment, status: "SCHEDULED" }], today).state).toBe("upcoming");
  });

  it("stops serving records when the linked contact has been archived", async () => {
    const record = await lease((await property("Archived contact")).id, "2026-01-01", "2026-12-31");
    await prisma.contact.updateMany({ where: { id: { in: [ownerContactId, tenantContactId] } }, data: { archivedAt: new Date() } });
    expect(await listLandlordPortalUnits(owner.ctx, today)).toEqual([]);
    expect(await listTenantPortalTenancies(tenant.ctx)).toEqual([]);
    for (const actor of [tenant, owner]) {
      await expect(getTenancy(actor.ctx, record.id)).rejects.toMatchObject({ status: 404 });
    }
  });

  it("classifies owned units from dates, prioritizing a current term over a later term", async () => {
    const current = await property("Current Lease");
    const future = await property("Future Lease");
    const ended = await property("Ended Lease");
    await lease(current.id, "2026-01-01", "2026-12-16");
    await lease(current.id, "2026-12-17", "2027-12-31");
    await lease(future.id, "2027-01-01", "2027-12-31");
    await lease(ended.id, "2025-01-01", "2025-12-31");
    expect((await listLandlordPortalUnits(owner.ctx, today)).map((p) => [p.community, p.leaseState])).toEqual([
      ["Current Lease", "current"], ["Ended Lease", "none"], ["Future Lease", "future"],
    ]);
  });

  it("does not show a former landlord the later owner's lease or its deadlines", async () => {
    const sold = await property("Sold Unit");
    const prior = await lease(sold.id, "2025-01-01", "2025-12-31", tenantContactId, formerOwnerContactId);
    const current = await lease(sold.id, "2026-01-01", "2026-12-31");
    await prisma.deadline.createMany({ data: [prior, current].map((tenancy) => ({
      workspaceId, tenancyId: tenancy.id, propertyId: sold.id, kind: "CONTRACT_EXPIRY", dueAt: tenancy.endDate,
    })) });
    expect(await listLandlordPortalUnits(formerOwner.ctx, today)).toEqual([]);
    expect((await listDeadlines(formerOwner.ctx)).map((d) => d.tenancyId)).toEqual([prior.id]);
  });
});
