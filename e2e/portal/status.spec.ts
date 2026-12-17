import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { todayInDubai } from "../../src/server/calculators/dates";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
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

    const file = section("Status Check Future Unit");
    await file.locator("summary").press("Enter");
    await expect(file.getByRole("list", { name: "Payment schedule" })).toContainText("Bounced");
    await file.getByRole("link", { name: /Open tenancy/ }).press("Enter");
    await expect(tenantPage.getByRole("heading", { name: "Payment schedule" })).toBeVisible();
    await expect(tenantPage.getByText("Bounced payment", { exact: true })).toBeVisible();
    await expect(tenantPage.getByRole("button", { name: "Upload document" })).toBeVisible();
    for (const width of [320, 390, 430]) {
      await tenantPage.setViewportSize({ width, height: 844 });
      expect(await tenantPage.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await expectNoSeriousA11yViolations(tenantPage);
    await tenantPage.getByRole("link", { name: "Back to portal" }).click();
    await expect(file).toBeVisible();
    expect(await tenantPage.evaluate(() => document.documentElement.scrollWidth)).toBe(430);

    const landlordPage = await landlordContext.newPage();
    await landlordPage.goto(`${baseURL}/portal`, { waitUntil: "commit" });
    const row = (name: string) => landlordPage.getByRole("row").filter({ hasText: name });
    await expect(row("Status Check Current Unit")).toContainText("Current lease on file");
    await expect(row("Status Check Future Unit")).toContainText("Future lease on file");
    await expect(row("Status Check Former Unit")).toContainText("No current lease on file");
    await expect(landlordPage.getByText("Vacant", { exact: true })).toHaveCount(0);
    await landlordPage.getByRole("link", { name: /^Future/ }).click();
    await expect(row("Status Check Former Unit")).toHaveCount(0);
    await expect(row("Status Check Current Unit")).toHaveCount(0);
    await expect(row("Status Check Future Unit")).toBeVisible();
    for (const width of [430, 390, 320]) {
      await landlordPage.setViewportSize({ width, height: 844 });
      expect(await landlordPage.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await landlordPage.getByRole("link", { name: /Status Check Future Unit/ }).press("Enter");
    await expect(landlordPage.getByText("Bounced payment", { exact: true })).toBeVisible();
    await expect(landlordPage.getByRole("button", { name: "Upload document" })).toHaveCount(0);
    await landlordPage.getByRole("link", { name: "Back to portal" }).click();
    await expect(landlordPage).toHaveURL(/\/portal\?lease=future$/);
    await expect(landlordPage.getByRole("link", { name: /^Future/ })).toHaveAttribute("aria-current", "page");
  } finally {
    await Promise.allSettled([tenantContext.close(), landlordContext.close()]);
    await prisma.$transaction([
      prisma.paymentItem.deleteMany({ where: { workspaceId, tenancy: { propertyId: { in: unitIds } } } }),
      prisma.tenancy.deleteMany({ where: { workspaceId, propertyId: { in: unitIds } } }),
      prisma.property.deleteMany({ where: { workspaceId, id: { in: unitIds } } }),
    ]);
  }
});
