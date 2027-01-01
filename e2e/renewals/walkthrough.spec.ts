import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

// Each save must show the committed step before the next action, without a reload.
test("operator completes the renewal loop and can inspect the successor evidence", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  await resetAndSeedE2E(String(baseURL ?? "http://127.0.0.1:3000"));
  const context = await browser.newContext({ storageState: authState.workspaceAdmin, baseURL });
  const page = await context.newPage();
  const prisma = new PrismaClient();
  const manifest = await readManifest();
  const tenancyId = manifest.workflowTenancyId;

  // Reopen a bookmarked receipt. The first save must fetch the new
  // record even when it resolves to exactly this URL again.
  await page.goto(`/renewals/${tenancyId}?view=case&receipt=ASSESS_SOURCE#saved-step`);
  await expect(page.locator("#saved-step")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Capture index source" }).first()).toBeVisible();
  await page.getByLabel("Index average market rent (AED/yr)").fill("100000");
  await page.getByLabel("Captured on").fill(new Date().toISOString().slice(0, 10));
  await page.locator('select[name="indexSource"]').selectOption("SMART_RENTAL_INDEX_2025");
  await page.getByLabel("Source reference (URL / screenshot id)").fill("https://dubailand.gov.ae/e2e-workflow");
  await page.getByRole("button", { name: "Save index figure" }).click();
  await expect(page.locator("#saved-step")).toContainText("Index source captured");

  await expect(page.getByRole("heading", { name: "Open renewal case" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Open renewal case" }).click();
  await expect(page.locator("#saved-step")).toContainText("Renewal assessment created");
  await expect(page.getByRole("heading", { name: "Serve notice with proof" }).first()).toBeVisible();
  await page.getByLabel("Delivery reference").fill("E2E-inbox-reference");
  await page.getByRole("button", { name: "Record notice service" }).click();
  await expect(page.locator("#saved-step")).toContainText("Change notice served with proof");

  await expect(page.getByRole("heading", { name: "Prepare renewal terms" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Open terms workspace" }).click();
  await expect(page.getByLabel("Annual rent (AED)")).toBeVisible();
  await page.getByLabel("Annual rent (AED)").fill("84000");
  await page.getByLabel("Payment schedule").fill("4 cheques");
  await page.getByLabel("Method").fill("Cheque");
  await page.getByRole("button", { name: "Add terms version" }).click();
  await expect(page.locator("#saved-step")).toContainText("Landlord renewal offer recorded");
  await expect(page.getByRole("button", { name: "Send to tenant" })).toBeVisible();
  await page.getByRole("button", { name: "Send to tenant" }).click();
  await expect(page.locator("#saved-step")).toContainText("Offer v1");
  await expect(page.getByRole("heading", { name: "Awaiting tenant response" })).toBeVisible();

  const offer = await prisma.offer.findFirstOrThrow({
    where: { tenancyId, status: "SENT" },
    orderBy: { version: "desc" },
  });
  // Follow the actual queued link in a signed-out context. No live email is sent.
  const message = await prisma.notificationMessage.findFirstOrThrow({
    where: { workspaceId: manifest.workspaceId, relatedType: "OFFER", relatedId: offer.id, channel: "EMAIL" },
  });
  expect(message.status).toBe("QUEUED");
  const job = await prisma.outbox.findFirstOrThrow({
    where: { idempotencyKey: `notification.send:${message.id}`, status: "pending" },
  });
  const path = (job.payload as { body: string }).body.match(/\/link\/[A-Za-z0-9_-]+/)?.[0];
  if (!path) throw new Error("No tenant link queued");
  const tenant = await browser.newPage({ baseURL });
  await tenant.goto(path);
  await expect(tenant.getByRole("heading", { name: "Renewal offer" })).toBeVisible();
  await expect(tenant.getByText("AED 84,000").first()).toBeVisible();
  await tenant.getByRole("button", { name: "Accept offer" }).click();
  await expect(tenant.locator("form")).toContainText("4 cheques");
  await tenant.getByRole("button", { name: /Confirm acceptance/ }).click();
  await expect(tenant.getByText(/acceptance has been recorded/i)).toBeVisible();
  await tenant.close();

  await page.goto(`/renewals/${tenancyId}?view=terms`);
  await expect(page.getByRole("heading", { name: "Complete renewal" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Create successor tenancy" }).click();
  await expect(page).toHaveURL(`/renewals/${tenancyId}?view=evidence`);
  await expect(page.getByRole("link", { name: "View completion receipt" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Renewal complete" })).toBeVisible();
  await expect(page.getByText(/successor term/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Successor tenancy created" })).toBeVisible();
  await page.goto(`/renewals/${tenancyId}?view=terms`);
  await expect(page.getByRole("button", { name: "Create successor tenancy" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View completion receipt" })).toBeVisible();

  const predecessor = await prisma.tenancy.findUniqueOrThrow({ where: { id: tenancyId } });
  const successor = await prisma.tenancy.findFirstOrThrow({ where: { renewsFromTenancyId: tenancyId } });
  expect(predecessor.status).toBe("RENEWED");
  expect(successor.renewsFromTenancyId).toBe(tenancyId);
  expect(Number(successor.annualRent)).toBe(84_000);
  expect(await prisma.evidenceEvent.count({ where: { type: "RENEWAL_COMPLETED", scopeId: offer.renewalCaseId! } })).toBe(1);
  await prisma.$disconnect();
  await context.close();
});
