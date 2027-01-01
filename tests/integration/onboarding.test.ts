import { beforeEach, describe, expect, it } from "vitest";
import { makeDelegate, makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import { onboardingRequiresClient, onboardTenancy } from "@/server/services/onboarding";
import * as contacts from "@/server/services/contacts";
import * as clients from "@/server/services/clients";

// Combined Ejari onboarding: one call creates landlord + tenant + asset +
// tenancy (+ cheque schedule), reusing existing records where given.

let W: TestActor;
let clientId: string;

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Onboarding WS");
  clientId = (await clients.createClient(W.ctx, { displayName: "Al Noor" })).id;
});

const contract = {
  ejariNo: "2025/JVT-8K14",
  startDate: new Date("2025-04-20"),
  endDate: new Date("2026-04-19"),
  annualRent: 200000,
  depositAmount: 10000,
  noticePeriodDays: 90,
  paymentTermsNote: "Six (6) cheques in advance",
  chequeCount: 6,
};

describe("onboardTenancy", () => {
  it("creates landlord + tenant + asset + tenancy + even cheque split in one pass", async () => {
    const result = await onboardTenancy(W.ctx, {
      newLandlord: { name: "Bassam Rizk", emiratesId: "784-1985-7053614-8", email: "b@example.com" },
      newTenant: { name: "Raymond Schmitt", emiratesId: "784-1982-2983642-8" },
      newProperty: {
        clientPrincipalId: clientId,
        community: "Al Barsha South Fifth",
        building: "JV-T08K2VS014",
        unitNo: "8K14",
        usage: "Residential",
        propertyType: "2 Bed Villa + Maid",
        dewaPremiseNo: "684-00541-7",
        sizeSqm: 657.54,
      },
      ...contract,
    });

    // landlord (OWNER) + tenant (TENANT) created with Ejari identity
    const landlord = await prisma.contact.findUnique({ where: { id: result.landlordContactId! } });
    expect(landlord!.kind).toBe("OWNER");
    expect(landlord!.emiratesId).toBe("784-1985-7053614-8");
    const tenant = await prisma.contact.findUnique({ where: { id: result.tenantContactId! } });
    expect(tenant!.kind).toBe("TENANT");

    // asset carries the Ejari identifiers
    const property = await prisma.property.findUnique({ where: { id: result.propertyId } });
    expect(property!.usage).toBe("Residential");
    expect(property!.dewaPremiseNo).toBe("684-00541-7");
    expect(Number(property!.sizeSqm)).toBeCloseTo(657.54);
    expect(property!.clientPrincipalId).toBe(clientId);

    // tenancy links both parties + the property
    const tenancy = await prisma.tenancy.findUnique({
      where: { id: result.tenancyId },
      include: { paymentItems: { orderBy: { seq: "asc" } }, deadlines: { where: { status: "OPEN" } } },
    });
    expect(tenancy!.landlordContactId).toBe(result.landlordContactId);
    expect(tenancy!.tenantContactId).toBe(result.tenantContactId);
    expect(tenancy!.ejariNo).toBe("2025/JVT-8K14");

    // 6 cheques, evenly summing to annual rent (no mismatch flag)
    expect(tenancy!.paymentItems).toHaveLength(6);
    const total = tenancy!.paymentItems.reduce((s, i) => s + Math.round(Number(i.amount) * 100), 0);
    expect(total).toBe(20_000_000);
    const mismatch = await prisma.riskFlag.findFirst({
      where: { code: "CHEQUE_TOTAL_MISMATCH", scopeId: result.tenancyId, status: "OPEN" },
    });
    expect(mismatch).toBeNull();

    // deadlines generated (notice gate, expiry, renewal, + cheques)
    expect(tenancy!.deadlines.length).toBeGreaterThanOrEqual(4);

    // onboarding is audited
    const audit = await prisma.auditEvent.findFirst({
      where: { verb: "tenancy.onboard", objectId: result.tenancyId },
    });
    expect(audit).toBeTruthy();
  });

  it("reuses an existing landlord contact instead of creating a duplicate", async () => {
    const existing = await contacts.createContact(W.ctx, {
      kind: "OWNER",
      name: "Existing Owner",
      emiratesId: "784-0000-0000000-0",
    });
    const result = await onboardTenancy(W.ctx, {
      landlordContactId: existing.id,
      newTenant: { name: "New Tenant" },
      newProperty: { clientPrincipalId: clientId, community: "JVC", unitNo: "1" },
      ...contract,
      chequeCount: 0,
    });
    expect(result.landlordContactId).toBe(existing.id);
    expect(await prisma.contact.count({ where: { workspaceId: W.workspaceId, kind: "OWNER" } })).toBe(1);
  });

  it("requires an existing property or new property details", async () => {
    await expect(
      onboardTenancy(W.ctx, { newTenant: { name: "T" }, ...contract }),
    ).rejects.toThrow();
  });
});

it("rolls back a new client, parties, property, tenancy and audit when the optional schedule is invalid", async () => {
  const snapshot = () => Promise.all([
    prisma.clientPrincipal.count({ where: { workspaceId: W.workspaceId } }),
    prisma.contact.count({ where: { workspaceId: W.workspaceId } }),
    prisma.property.count({ where: { workspaceId: W.workspaceId } }),
    prisma.tenancy.count({ where: { workspaceId: W.workspaceId } }),
    prisma.auditEvent.count({ where: { workspaceId: W.workspaceId } }),
  ]);
  const before = await snapshot();
  await expect(onboardTenancy(W.ctx, {
    ...contract,
    annualRent: 0.01,
    newLandlord: { name: "New owner" },
    newTenant: { name: "New tenant" },
    newProperty: { newClientName: "New client", community: "New community" },
  })).rejects.toThrow("positive installment");
  expect(await snapshot()).toEqual(before);
});

it("serializes two onboarding attempts for the same tenancy and keeps one schedule", async () => {
  const first = await onboardTenancy(W.ctx, {
    ...contract, chequeCount: 0,
    newProperty: { clientPrincipalId: clientId, community: "Existing community" },
    startDate: new Date("2023-01-01"), endDate: new Date("2024-01-01"), ejariNo: "earlier-term",
  });
  const input = { ...contract, propertyId: first.propertyId };
  const results = await Promise.allSettled([onboardTenancy(W.ctx, input), onboardTenancy(W.ctx, input)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(await prisma.tenancy.count({ where: { workspaceId: W.workspaceId, ejariNo: contract.ejariNo } })).toBe(1);
  expect(await prisma.paymentItem.count({ where: { workspaceId: W.workspaceId } })).toBe(contract.chequeCount);
});

describe("inline client creation", () => {
  it("sets up an empty fiduciary workspace, then reuses its client and both contacts", async () => {
    const { ctx, workspaceId } = await makeWorkspace("Empty");
    expect(await onboardingRequiresClient(ctx)).toBe(true);
    const first = await onboardTenancy(ctx, {
      ...contract,
      newLandlord: { name: "Owner" },
      newTenant: { name: "Tenant" },
      newProperty: { newClientName: "  Al Noor  ", community: "Marina", unitNo: "3" },
    });
    const client = await prisma.clientPrincipal.findFirstOrThrow({ where: { workspaceId } });
    expect(client.displayName).toBe("Al Noor");
    expect(await prisma.property.findUniqueOrThrow({ where: { id: first.propertyId } })).toMatchObject({
      workspaceId, clientPrincipalId: client.id,
    });
    expect(await prisma.auditEvent.count({ where: { workspaceId, objectId: client.id, verb: "client.create" } })).toBe(1);
    const second = await onboardTenancy(ctx, {
      ...contract, ejariNo: "Second unit",
      newProperty: { clientPrincipalId: client.id, community: "Marina", unitNo: "4" },
      tenantContactId: first.tenantContactId!,
      landlordContactId: first.landlordContactId!,
    });
    expect(second.tenantContactId).toBe(first.tenantContactId);
    expect(second.landlordContactId).toBe(first.landlordContactId);
    expect(await prisma.contact.count({ where: { workspaceId } })).toBe(2);
    expect(await prisma.clientPrincipal.count({ where: { workspaceId } })).toBe(1);
  });

  it("allows a property without a client only where the workspace permits it", async () => {
    const input = { ...contract, newProperty: { community: "JVC" } };
    await expect(onboardTenancy(W.ctx, input)).rejects.toMatchObject({ status: 422 });
    const owner = await makeWorkspace("Owner", { type: "OWNER" });
    expect(await onboardingRequiresClient(owner.ctx)).toBe(false);
    await expect(onboardTenancy(owner.ctx, input)).resolves.toHaveProperty("tenancyId");
  });

  it("refuses a missing permission, an ambiguous selection and a stale or out-of-scope client", async () => {
    const agent = await makeDelegate(W.workspaceId, []);
    const other = await makeWorkspace("Other");
    const newProperty = { community: "JVC", newClientName: "Another client" };
    const existing = { ...contract, newProperty: { community: "JVC", clientPrincipalId: clientId } };
    await expect(onboardTenancy(agent.ctx, { ...contract, newProperty })).rejects.toMatchObject({ status: 403 });
    await expect(onboardTenancy(W.ctx, {
      ...contract, newProperty: { ...newProperty, clientPrincipalId: clientId },
    })).rejects.toMatchObject({ status: 422 });
    await expect(onboardTenancy(other.ctx, existing)).rejects.toMatchObject({ status: 404 });
    await clients.archiveClient(W.ctx, clientId);
    await expect(onboardTenancy(W.ctx, existing)).rejects.toMatchObject({ status: 404 });
    expect(await prisma.property.count()).toBe(0);
    expect(await prisma.clientPrincipal.count()).toBe(1);
  });

  it("requires explicit reuse when concurrent submissions name the same client", async () => {
    const submit = (name: string, unitNo: string) => onboardTenancy(W.ctx, {
      ...contract, ejariNo: unitNo, newProperty: { newClientName: name, community: "Marina", unitNo },
    });
    const results = await Promise.allSettled([submit("Palm Group", "5"), submit(" palm GROUP ", "6")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { status: 409 } });
    expect(await prisma.clientPrincipal.count({ where: { workspaceId: W.workspaceId } })).toBe(2);
    expect(await prisma.property.count({ where: { workspaceId: W.workspaceId } })).toBe(1);
  });
});
