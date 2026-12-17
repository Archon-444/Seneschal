import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";
import { resolveE2eEnvironment } from "../fixtures/testEnvironment";

test("signed-in tenant can review, cancel, ask, and counter an issued proposal on a phone", async ({ browser, baseURL }) => {
  const origin = baseURL ?? "http://127.0.0.1:3000";
  await resetAndSeedE2E(origin);
  const db = new PrismaClient({ datasourceUrl: resolveE2eEnvironment(process.env).databaseUrl });
  const { workspaceId, awaitingTenantTenancyId: tenancyId } = await readManifest();
  const context = await browser.newContext({ storageState: authState.tenant, baseURL, viewport: { width: 320, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto("/portal");
    await page.locator(`a[href="/portal/tenancies/${tenancyId}#renewal"]`).click();
    await expect(page).toHaveURL(/#renewal$/);
    const proposal = page.getByRole("region", { name: "Renewal proposal" });
    const button = (name: string) => proposal.getByRole("button", { name, exact: true });
    await expect(proposal).toContainText("Awaiting your reply");
    await button("Accept offer").press("Enter");
    await expect(button("Confirm acceptance")).toBeVisible();
    await expect(proposal).toContainText("AED 84,000");
    await button("Cancel").press("Enter");
    await expect(button("Accept offer")).toBeFocused();
    expect(await db.offer.count({ where: { workspaceId, tenancyId, status: "ACCEPTED" } })).toBe(0);

    await button("Ask a question").click();
    await proposal.getByLabel("Your question").fill("Can the instalments be equal?");
    await button("Send question").click();
    await expect(proposal.getByRole("status")).toContainText("Question recorded");
    await button("Propose other terms").click();
    await proposal.getByLabel("Annual rent (AED)").fill("82000");
    await proposal.getByLabel("Payment schedule").fill("   ");
    await button("Send counteroffer").click();
    await expect(proposal.getByRole("alert")).toContainText("payment schedule");
    await expect(proposal.getByLabel("Annual rent (AED)")).toHaveValue("82000");
    await proposal.getByLabel("Payment schedule").fill("3 cheques");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expectNoSeriousA11yViolations(page);
    await button("Send counteroffer").click();
    await expect(proposal).toContainText("Counteroffer recorded");
    await expect(proposal).toContainText("AED 82,000");
    await expect(button("Accept offer")).toHaveCount(0);
    await page.locator('input[type="file"]').setInputFiles({ name: "lease-note.txt", mimeType: "text/plain", buffer: Buffer.from("Sample tenancy note") });
    await page.getByRole("button", { name: "Upload document" }).click();
    await expect(page.getByRole("link", { name: /lease-note.txt/ })).toBeVisible();
    await page.reload();
    await expect(proposal).toContainText("3 cheques");
    expect(await db.offer.count({ where: { workspaceId, tenancyId, party: "TENANT" } })).toBe(1);
  } finally {
    await context.close();
    await db.$disconnect();
    await resetAndSeedE2E(origin);
  }
});
