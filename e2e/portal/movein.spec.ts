import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";
import { resolveE2eEnvironment } from "../fixtures/testEnvironment";

test("move-in shows each party’s own acknowledgement and keeps other tenancies private", async ({ browser, baseURL }) => {
  const db = new PrismaClient({ datasourceUrl: resolveE2eEnvironment(process.env).databaseUrl });
  const { workspaceId, pendingEvidenceTenancyId: tenancyId, pendingEvidencePropertyId: propertyId } = await readManifest();
  const tenant = await browser.newContext({ storageState: authState.tenant, baseURL, viewport: { width: 320, height: 844 } });
  const landlord = await browser.newContext({ storageState: authState.landlord, baseURL });
  const ids: string[] = [];
  try {
    const shared = await db.moveIn.create({ data: {
      workspaceId, tenancyId, propertyId, notes: "Chip on the edge of the kitchen worktop.",
      status: "PARTIALLY_ACKNOWLEDGED", landlordAckAt: new Date(),
    } });
    ids.push(shared.id);
    // Same workspace, different property and unrelated parties.
    const tenancy = await db.tenancy.findUniqueOrThrow({ where: { id: tenancyId } });
    const other = await db.tenancy.findFirstOrThrow({
      where: {
        workspaceId, archivedAt: null, tenantContactId: null, landlordContactId: null,
        property: { ownerContactId: { not: tenancy.landlordContactId } },
      },
    });
    const unrelated = await db.moveIn.create({ data: {
      workspaceId, tenancyId: other.id, propertyId: other.propertyId, notes: "Separate handover outside the parties’ scope.",
    } });
    ids.push(unrelated.id);

    const page = await tenant.newPage();
    await page.goto("/portal/movein");
    const sheet = page.getByRole("article").filter({ hasText: shared.notes! });
    await expect(sheet).toContainText("Tenant (you)");
    await expect(page.getByText(unrelated.notes!)).toHaveCount(0);
    const acknowledge = sheet.getByRole("button", { name: "Acknowledge condition" });
    for (const width of [430, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(await acknowledge.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    await expectNoSeriousA11yViolations(page);
    await acknowledge.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("recorded as the tenant");
    await page.keyboard.press("Escape");
    await expect(acknowledge).toBeFocused();
    expect((await db.moveIn.findUniqueOrThrow({ where: { id: shared.id } })).tenantAckAt).toBeNull();
    await acknowledge.click();
    await dialog.getByRole("button", { name: "Acknowledge", exact: true }).click();
    await expect(sheet.getByRole("status")).toContainText("You have acknowledged");
    await expect(sheet.getByRole("status")).toBeFocused();
    await expect(sheet).toContainText("Completed");
    await page.getByRole("link", { name: "Back to portal" }).click();
    await expect(page).toHaveURL("/portal");

    const ownerPage = await landlord.newPage();
    await ownerPage.goto("/portal/movein");
    const ownerSheet = ownerPage.getByRole("article").filter({ hasText: shared.notes! });
    await expect(ownerSheet).toContainText("Landlord (you)");
    await expect(ownerSheet).toContainText("You have acknowledged this condition record.");
    await expect(ownerSheet.getByRole("button", { name: "Acknowledge condition" })).toHaveCount(0);
    await expect(ownerPage.getByText(unrelated.notes!)).toHaveCount(0);
  } finally {
    await Promise.allSettled([tenant.close(), landlord.close()]);
    await db.moveIn.deleteMany({ where: { workspaceId, id: { in: ids } } });
    await db.$disconnect();
  }
});
