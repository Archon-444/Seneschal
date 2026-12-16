import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { todayInDubai } from "../../src/server/calculators/dates";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";
import { resolveE2eEnvironment } from "../fixtures/testEnvironment";

const prisma = new PrismaClient({ datasourceUrl: resolveE2eEnvironment(process.env).databaseUrl });
const day = (offset: number) => new Date(todayInDubai().getTime() + offset * 86_400_000);

test.afterAll(async () => prisma.$disconnect());

test("portal makes missing schedules, due payments and dated leases clear", async ({ browser, baseURL }) => {
  const { workspaceId } = await readManifest();
  const [tenant, landlord] = await Promise.all((["TENANT", "LANDLORD"] as const).map((role) =>
    prisma.membership.findFirstOrThrow({ where: { workspaceId, role, subjectContactId: { not: null } } }),
  ));
  const unitIds: string[] = [];
  const createLease = async (name: string, from: number, to: number) => {
    const property = await prisma.property.create({ data: { workspaceId, community: name, ownerContactId: landlord.subjectContactId } });
    unitIds.push(property.id);
    return prisma.tenancy.create({ data: {
      workspaceId, propertyId: property.id, tenantContactId: tenant.subjectContactId, landlordContactId: landlord.subjectContactId,
      startDate: day(from), endDate: day(to), annualRent: 100_000,
    } });
  };
  const tenantContext = await browser.newContext({ storageState: authState.tenant });
  const landlordContext = await browser.newContext({ storageState: authState.landlord });
  try {
    await createLease("Status Check Current Unit", -10, 120);
    const payable = await createLease("Status Check Future Unit", 10, 180);
    await createLease("Status Check Former Unit", -120, -10);
    await prisma.paymentItem.createMany({ data: [
      { workspaceId, tenancyId: payable.id, seq: 1, status: "BOUNCED", amount: 25_000, dueDate: day(-1) },
      { workspaceId, tenancyId: payable.id, seq: 2, status: "SCHEDULED", amount: 75_000, dueDate: day(30) },
    ] });

    const tenantPage = await tenantContext.newPage();
    await tenantPage.goto(`${baseURL}/portal`, { waitUntil: "commit" });
    const section = (name: string) => tenantPage.locator("section").filter({ has: tenantPage.getByRole("heading", { name }) });
    await expect(section("Status Check Current Unit").getByText("No payment schedule on file", { exact: true })).toBeVisible();
    await expect(section("Status Check Future Unit").getByText("Bounced payment", { exact: true })).toBeVisible();

    const landlordPage = await landlordContext.newPage();
    await landlordPage.goto(`${baseURL}/portal`, { waitUntil: "commit" });
    const row = (name: string) => landlordPage.getByRole("row").filter({ hasText: name });
    await expect(row("Status Check Current Unit")).toContainText("Current lease on file");
    await expect(row("Status Check Future Unit")).toContainText("Future lease on file");
    await expect(row("Status Check Former Unit")).toContainText("No current lease on file");
    await expect(landlordPage.getByText("Vacant", { exact: true })).toHaveCount(0);
  } finally {
    await Promise.allSettled([tenantContext.close(), landlordContext.close()]);
    await prisma.$transaction([
      prisma.paymentItem.deleteMany({ where: { workspaceId, tenancy: { propertyId: { in: unitIds } } } }),
      prisma.tenancy.deleteMany({ where: { workspaceId, propertyId: { in: unitIds } } }),
      prisma.property.deleteMany({ where: { workspaceId, id: { in: unitIds } } }),
    ]);
  }
});
