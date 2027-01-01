import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { authState } from "../fixtures/paths";

test("a checked tenant address permits one keyboard resend after permanent failure", async ({ browser, baseURL }) => {
  const origin = baseURL ?? "http://127.0.0.1:3000";
  await resetAndSeedE2E(origin);
  const { workspaceId, awaitingTenantTenancyId: tenancyId } = await readManifest();
  const db = new PrismaClient();
  const context = await browser.newContext({
    baseURL: origin, storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 },
  });
  try {
    const { id: offerId } = await db.offer.findFirstOrThrow({
      where: { workspaceId, tenancyId, party: "LANDLORD", status: "SENT" }, select: { id: true },
    });
    const messages = { workspaceId, relatedType: "OFFER", relatedId: offerId, channel: "EMAIL", templateCode: "renewal_offer_v1" } as const;
    const links = { workspaceId, scopeType: "OFFER", scopeId: offerId, purpose: "TENANT_OFFER" } as const;
    const original = await db.notificationMessage.findFirstOrThrow({
      where: { ...messages, status: "QUEUED" }, select: { id: true, toContactId: true },
    });
    const { tenant } = await db.tenancy.findUniqueOrThrow({
      where: { id: tenancyId }, select: { tenant: { select: { id: true, email: true } } },
    });
    if (!tenant?.email || original.toContactId !== tenant.id) throw new Error("Expected a matching seeded tenant address");
    const previous = await db.secureLink.findFirstOrThrow({
      where: { ...links, revokedAt: null }, select: { id: true },
    });
    // Reproduce the worker's terminal state without dispatching a message or retaining its secret body.
    await db.$transaction([
      db.notificationMessage.update({ where: { id: original.id }, data: { status: "FAILED" } }),
      db.outbox.update({
        where: { topic_idempotencyKey: { topic: "notification.send", idempotencyKey: `notification.send:${original.id}` } },
        data: { status: "failed", attempts: 5, payload: { messageId: original.id, toAddress: tenant.email, preferChannel: null } },
        select: { id: true },
      }),
    ]);

    const page = await context.newPage();
    await page.goto(`/renewals/${tenancyId}?view=terms`);
    const check = page.getByRole("checkbox", { name: "I checked the tenant email address" });
    const resend = page.getByRole("button", { name: "Resend proposal", exact: true });
    await expect(check).toBeVisible();
    await expect(resend).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expectNoSeriousA11yViolations(page);
    // Interrupt before dispatch. Only a refreshed record can establish that
    // the original failure is still eligible for a replacement.
    let posts = 0;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.route((url) => url.pathname === `/renewals/${tenancyId}`, async (route) => {
      if (route.request().method() === "POST" && ++posts === 1) {
        await hold;
        return route.abort("failed");
      }
      await route.continue();
    });
    await check.press("Space");
    try {
      await resend.press("Enter");
      await expect(page.getByRole("button", { name: "Queuing…" })).toBeDisabled();
      await expect(check).toBeDisabled();
      await page.keyboard.press("Enter");
      await expect.poll(() => posts).toBe(1);
    } finally {
      release();
    }
    const issue = page.getByRole("alert").filter({ hasText: "Check Email attempts" });
    await expect(issue).toBeFocused();
    await expect(check).toBeChecked();
    await expect(resend).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Refresh Terms" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(check).not.toBeChecked();
    await expect(resend).toBeDisabled();
    expect(posts).toBe(1);
    await check.press("Space");
    await expect(resend).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(resend).toBeFocused();
    await page.keyboard.press("Enter");

    const summary = page.locator("summary").filter({ hasText: "Email attempts (2)" });
    await expect(summary).toBeVisible();
    expect(posts).toBe(2);
    await expect(resend).toHaveCount(0);
    await summary.press("Enter");
    const history = page.locator("details[open]").filter({ has: summary });
    await expect(history).toContainText("Queued");
    await expect(history).toContainText("Failed");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    expect(await db.notificationMessage.count({ where: { ...messages, status: "QUEUED", toContactId: tenant.id } })).toBe(1);
    expect(await db.secureLink.count({ where: { ...links, revokedAt: null } })).toBe(1);
    expect(await db.secureLink.count({ where: { id: previous.id, revokedAt: { not: null } } })).toBe(1);
  } finally {
    await context.close();
    await db.$disconnect();
    await resetAndSeedE2E(origin);
  }
});

test("losing a confirmed owner request response requires checking the record before replacing a link", async ({ browser, baseURL }) => {
  const origin = baseURL ?? "http://127.0.0.1:3000";
  await resetAndSeedE2E(origin);
  const { awaitingTenantTenancyId: tenancyId } = await readManifest();
  const context = await browser.newContext({
    baseURL: origin, storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 },
  });
  try {
    const page = await context.newPage();
    await page.goto(`/renewals/${tenancyId}?view=terms`);
    let posts = 0;
    await page.route((url) => url.pathname === `/renewals/${tenancyId}`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts++;
      // Let the local transaction commit, then discard the response.
      await route.fetch();
      await route.abort("failed");
    });
    const request = page.getByRole("button", { name: "Request owner sign-off" });
    await request.click();
    await expect(page.getByRole("alert").filter({ hasText: "Check the owner sign-off status" })).toBeFocused();
    await expect(page.getByText("Owner sign-off · v1 · Unconfirmed")).toBeVisible();
    await expect(request).toHaveCount(0);
    await expect(page.locator("code").filter({ hasText: "/link/" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.getByRole("button", { name: "Refresh Terms" }).click();
    await expect(page.getByText("Owner sign-off · v1 · Pending")).toBeVisible();
    await expect(page.getByText("Replace approval link", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel old link and replace" })).toBeHidden();
    expect(posts).toBe(1);
  } finally {
    await context.close();
    await resetAndSeedE2E(origin);
  }
});
