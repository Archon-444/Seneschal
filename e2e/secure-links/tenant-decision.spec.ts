import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";

async function fitsPhone(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
}

test("a tenant can check terms, go back without accepting and send a question by keyboard", async ({ page, baseURL }) => {
  const origin = baseURL ?? "http://127.0.0.1:3000";
  await resetAndSeedE2E(origin);
  const db = new PrismaClient();
  try {
    const { workspaceId, awaitingTenantTenancyId: tenancyId } = await readManifest();
    const offer = await db.offer.findFirstOrThrow({
      where: { workspaceId, tenancyId, status: "SENT", party: "LANDLORD" }, select: { id: true },
    });
    const message = await db.notificationMessage.findFirstOrThrow({
      where: { workspaceId, relatedType: "OFFER", relatedId: offer.id, templateCode: "renewal_offer_v1", status: "QUEUED" },
      select: { id: true },
    });
    const job = await db.outbox.findFirstOrThrow({ where: { idempotencyKey: `notification.send:${message.id}` } });
    const path = (job.payload as { body: string }).body.match(/\/link\/[A-Za-z0-9_-]+/)?.[0];
    if (!path) throw new Error("Missing local tenant proposal");
    const uses = async () => (await db.secureLink.findFirstOrThrow({
      where: { workspaceId, scopeId: offer.id, purpose: "TENANT_OFFER" }, select: { useCount: true },
    })).useCount;

    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(path);
    await expect(page.getByText("Proposed annual rent", { exact: true })).toBeVisible();
    await expect(page.getByText(/review official sources before you answer/)).toBeVisible();
    await fitsPhone(page);
    const accept = page.getByRole("button", { name: /Accept offer/ });
    await expect(accept).toBeEnabled();
    await accept.press("Enter");
    await expect(page.getByRole("heading", { name: /Accept offer/ })).toBeFocused();
    await expect(page.getByRole("button", { name: /Confirm acceptance/ })).toBeVisible();
    await expect(page.locator("form")).toContainText("4 cheques");
    await fitsPhone(page);
    await page.getByRole("button", { name: /Back/ }).press("Enter");
    await expect(accept).toBeFocused();
    await page.getByRole("button", { name: /Propose other terms/ }).press("Enter");
    await page.getByLabel(/Your proposed annual rent/).fill("82000");
    await page.getByLabel(/Payment schedule/).fill("3 cheques");
    await fitsPhone(page);
    await page.getByRole("button", { name: /Back/ }).press("Enter");
    expect(await uses()).toBe(0);

    await page.getByRole("link", { name: "العربية" }).click();
    const ask = page.getByRole("button", { name: "طرح سؤال" });
    await expect(ask).toBeEnabled();
    await ask.press("Enter");
    const question = page.getByLabel("سؤالك");
    await question.fill("هل يمكن دفع الإيجار على أربع دفعات؟");
    await fitsPhone(page);
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "إرسال السؤال" }).press("Enter");
    await expect(page.getByRole("heading", { name: "تم إرسال سؤالك إلى مكتب الإدارة." })).toBeFocused();
    await expect(page.getByText("هل يمكن دفع الإيجار على أربع دفعات؟")).toBeVisible();
    await fitsPhone(page);
    expect(await uses()).toBe(1);
    expect(await db.offer.count({ where: { id: offer.id, status: "SENT" } })).toBe(1);
  } finally {
    await db.$disconnect();
    await resetAndSeedE2E(origin);
  }
});
