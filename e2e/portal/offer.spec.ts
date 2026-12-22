import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { isoDate, renewalDate } from "../../src/server/calculators/dates";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";
import { resolveE2eEnvironment } from "../fixtures/testEnvironment";

// Hold a signed-in write long enough to attempt a second submit. Abort the
// request before it reaches the server so the same draft can be retried safely.
async function interruptSave(page: Page, section: Locator, submit: Locator, pending: string) {
  const target = "**/portal/tenancies/**";
  let attempts = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const intercept = async (route: Route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    await hold;
    await route.abort("failed");
  };
  await page.route(target, intercept);
  try {
    await submit.press("Enter");
    await expect(section.getByRole("status")).toHaveText(pending);
    await expect(section.getByRole("button", { name: pending })).toBeDisabled();
    await expect.poll(() => attempts).toBe(1);
    await section.locator("form").evaluate((form) => (form as HTMLFormElement).requestSubmit());
    release();
    await expect(section.getByRole("alert")).toBeFocused();
    await expect(submit).toBeEnabled();
    expect(attempts).toBe(1);
  } finally {
    release();
    await page.unroute(target, intercept);
  }
}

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
    await expect(page.locator("#renewal")).toBeFocused();
    await expect(page.locator("#renewal")).toHaveAccessibleDescription("Awaiting your reply");
    await button("Accept offer").press("Enter");
    await expect(proposal.getByRole("heading", { name: "Accept offer" })).toBeFocused();
    await expect(button("Confirm acceptance")).toBeVisible();
    const confirmation = proposal.getByRole("form", { name: "Accept offer" });
    const tenancy = await db.tenancy.findUniqueOrThrow({ where: { id: tenancyId }, select: { endDate: true } });
    await expect(confirmation).toContainText("E2E Awaiting Tenant Tower · Unit 115 · Dubai Marina");
    await expect(confirmation).toContainText("Version 1");
    await expect(confirmation).toContainText("AED 84,000 per year · 4 cheques · Cheque");
    await expect(confirmation.locator("time")).toHaveAttribute("datetime", isoDate(renewalDate(tenancy.endDate).date));
    await expect(confirmation).toContainText(/Expected start .* based on the current tenancy end date/);
    await expect(confirmation).toContainText("Signing the contract and registering it with Ejari are separate steps");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await interruptSave(page, proposal, button("Confirm acceptance"), "Recording acceptance…");
    await expect(proposal.getByRole("alert")).toContainText("Check the current proposal");
    await button("Cancel").press("Enter");
    await expect(button("Accept offer")).toBeFocused();
    expect(await db.offer.count({ where: { workspaceId, tenancyId, status: "ACCEPTED" } })).toBe(0);

    await button("Ask a question").click();
    await proposal.getByLabel("Your question").fill("Can the instalments be equal?");
    await interruptSave(page, proposal, button("Send question"), "Sending question…");
    await expect(proposal.getByRole("alert")).toContainText("Check with management");
    await expect(proposal.getByLabel("Your question")).toHaveValue("Can the instalments be equal?");
    await button("Send question").click();
    await expect(proposal.getByRole("status")).toContainText("Question recorded");
    await expect(proposal.getByRole("status")).toBeFocused();
    await button("Ask a question").press("Enter");
    await expect(proposal.getByRole("heading", { name: "Ask a question" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(proposal.getByLabel("Your question")).toBeFocused();
    await expect(proposal.getByLabel("Your question")).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(button("Ask a question")).toBeFocused();
    await button("Propose other terms").click();
    await proposal.getByLabel("Annual rent (AED)").fill("82000.55");
    await proposal.getByLabel("Payment schedule").fill("   ");
    await button("Send counteroffer").click();
    await expect(proposal.getByRole("alert")).toContainText("payment schedule");
    await expect(proposal.getByRole("alert")).toBeFocused();
    await expect(proposal.getByLabel("Annual rent (AED)")).toHaveValue("82000.55");
    await proposal.getByLabel("Payment schedule").fill("3 cheques");
    await interruptSave(page, proposal, button("Send counteroffer"), "Sending counteroffer…");
    await expect(proposal.getByRole("alert")).toContainText("Check the current proposal");
    await expect(proposal.getByRole("link", { name: "Check proposal in a new tab" }))
      .toHaveAttribute("href", `/portal/tenancies/${tenancyId}#renewal`);
    await expect(proposal.getByLabel("Annual rent (AED)")).toHaveValue("82000.55");
    await expect(proposal.getByLabel("Payment schedule")).toHaveValue("3 cheques");
    expect(await db.offer.count({ where: { workspaceId, tenancyId, party: "TENANT" } })).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expectNoSeriousA11yViolations(page);
    await button("Send counteroffer").click();
    await expect(proposal).toContainText("Counteroffer recorded");
    await expect(proposal).toContainText("AED 82,000.55");
    await expect(button("Accept offer")).toHaveCount(0);
    await expect(page.locator("#renewal")).toBeFocused();
    await expect(page.locator("#renewal")).toHaveAccessibleDescription("Counteroffer recorded");
    const file = page.getByLabel("Add a document", { exact: true });
    await file.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) });
    await expect(file).toHaveAccessibleDescription(/Choose a non-empty file/);
    await expect(page.getByRole("button", { name: "Upload document" })).toBeDisabled();
    await file.setInputFiles({ name: "lease-note.txt", mimeType: "text/plain", buffer: Buffer.from("Sample tenancy note") });
    const documents = page.getByRole("region", { name: "Documents", exact: true });
    const upload = documents.getByRole("button", { name: "Upload document" });
    await interruptSave(page, documents, upload, "Uploading document…");
    await expect(documents.getByRole("alert")).toContainText("Check the document list");
    await expect(documents.getByRole("link", { name: "Check documents in a new tab" }))
      .toHaveAttribute("href", `/portal/tenancies/${tenancyId}#documents`);
    await expect(file).toHaveValue(/lease-note\.txt$/);
    await expect(documents.getByRole("link", { name: /lease-note.txt/ })).toHaveCount(0);
    await upload.click();
    const downloadLink = documents.getByRole("link", { name: "Download lease-note.txt" });
    await expect(downloadLink).toBeVisible();
    await expect(page.locator("#documents")).toBeFocused();
    const { id: documentId } = await db.document.findFirstOrThrow({
      where: { workspaceId, scopeType: "TENANCY", scopeId: tenancyId, fileName: "lease-note.txt" }, select: { id: true },
    });
    await expect(downloadLink).toHaveAttribute("href", `/api/v1/documents/${documentId}/download`);
    const count = (action: "VIEWED" | "DOWNLOADED") => db.documentAccessLog.count({ where: { workspaceId, documentId, action } });
    expect(await count("VIEWED")).toBe(0);
    const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.click()]);
    expect(download.suggestedFilename()).toBe("lease-note.txt");
    expect(await download.failure()).toBeNull();
    expect(await count("VIEWED")).toBe(1);
    expect(await count("DOWNLOADED")).toBe(1);
    await page.reload();
    await expect(proposal).toContainText("3 cheques");
    expect(await count("VIEWED")).toBe(1);
    expect(await db.offer.count({ where: { workspaceId, tenancyId, party: "TENANT" } })).toBe(1);
  } finally {
    await context.close();
    await db.$disconnect();
    await resetAndSeedE2E(origin);
  }
});
