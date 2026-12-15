import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test("the accepted version drives the successor, its payments and receipt", async ({ browser, baseURL }) => {
  await resetAndSeedE2E(String(baseURL ?? "http://127.0.0.1:3000"));
  const { readyToCompleteTenancyId: tenancyId } = await readManifest();
  const context = await browser.newContext({ storageState: authState.workspaceAdmin, baseURL });
  const prisma = new PrismaClient();
  try {
    const page = await context.newPage();
    await page.goto(`/renewals/${tenancyId}?view=terms`);
    const section = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Complete renewal", exact: true }),
    }).last();
    await expect(section).toContainText("Accepted offer · v1");
    await expect(section).toContainText("84,000 per year · 4 cheques");
    await expect(section.locator('[name="annualRent"], [name="paymentTermsNote"], input[type="number"]')).toHaveCount(0);
    await expect(section.getByRole("checkbox", { name: /Generate 4/ })).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(section).toBeVisible();
    expect(await section.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await section.getByRole("button", { name: "Create successor tenancy" }).click();
    await expect.poll(() => prisma.tenancy.count({ where: { renewsFromTenancyId: tenancyId } })).toBe(1);
    const successor = await prisma.tenancy.findUniqueOrThrow({
      where: { renewsFromTenancyId: tenancyId }, include: { paymentItems: true },
    });
    expect(Number(successor.annualRent)).toBe(84_000);
    expect(successor.paymentItems.map((item) => Number(item.amount))).toEqual([21000, 21000, 21000, 21000]);
    const offer = await prisma.offer.findFirstOrThrow({ where: { tenancyId, status: "ACCEPTED" } });
    const receipts = await prisma.evidenceEvent.findMany({ where: { tenancyId: successor.id, type: "RENEWAL_COMPLETED" } });
    expect(receipts).toHaveLength(1);
    expect(receipts[0].payload).toMatchObject({ acceptedOfferId: offer.id, acceptedOfferVersion: 1 });
    await expect(page.getByRole("heading", { name: "Renewal complete", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open successor tenancy" })).toHaveAttribute("href", `/renewals/${successor.id}`);
    await page.goto(`/renewals/${tenancyId}?view=terms`);
    await expect(page.getByRole("button", { name: "Create successor tenancy" })).toHaveCount(0);
  } finally {
    await prisma.$disconnect();
    await context.close();
  }
});
