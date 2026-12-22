import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 } });

async function fitsPhone(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expectNoSeriousA11yViolations(page);
}

test("a file stays downloadable after inspection and archive requires a separate confirmation", async ({ page }) => {
  const name = `renewal-${"a".repeat(64)}.pdf`;
  const bytes = Buffer.from("%PDF-1.4 vault example");
  await page.goto("/vault");
  const upload = page.getByRole("button", { name: "Upload", exact: true });
  await expect(upload).toBeEnabled();
  await page.getByLabel(/^File/).setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await upload.click();
  await expect(page.getByRole("link", { name: "View uploaded document" })).toBeVisible();
  await page.goto("/vault?archived=1&kind=TENANCY_CONTRACT");
  const file = page.getByRole("link", { name, exact: true });
  await expect(file).toBeVisible();
  await fitsPhone(page);
  await file.click();
  await expect(page.getByRole("heading", { name: "Access log" })).toBeVisible();
  await fitsPhone(page);
  const download = page.getByRole("link", { name: "Download", exact: true });
  const href = (await download.getAttribute("href"))!;
  expect(href).toMatch(/^\/api\/v1\/documents\/[^/?]+\/download$/);
  await page.reload();
  await expect(page.getByText("Viewed", { exact: true })).toHaveCount(0);
  const start = page.waitForEvent("download");
  await download.click();
  const result = await start;
  expect(await result.failure()).toBeNull();
  expect(result.suggestedFilename()).toBe(name);
  await page.reload();
  await expect(page.getByText("Downloaded", { exact: true })).toHaveCount(1);
  await page.getByRole("link", { name: /Document vault/ }).filter({ hasText: "←" }).click();
  await expect(page).toHaveURL("/vault?archived=1&kind=TENANCY_CONTRACT");
  const archive = page.getByRole("button", { name: `Archive ${name}` });
  await archive.click();
  const dialog = page.getByRole("alertdialog", { name: /Archive this document/ });
  await expect(dialog).toContainText(name);
  await dialog.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(archive).toBeFocused();
  await archive.click();
  await dialog.getByRole("button", { name: "Archive document", exact: true }).click();
  await expect(file).toHaveCount(0);
  await expect(page.locator("main li").filter({ hasText: name })).toContainText("Archived");
  expect((await page.request.get(href)).status()).toBe(404);
  await page.getByRole("navigation", { name: "Document views" }).getByRole("link", { name: "Active" }).click();
  await expect(page).toHaveURL("/vault?kind=TENANCY_CONTRACT");
  await expect(page.locator("main li").filter({ hasText: name })).toHaveCount(0);
});

test("vault actions match the permissions of auditors and assigned agents", async ({ browser, baseURL }) => {
  for (const storageState of [authState.auditor, authState.managingAgent]) {
    const context = await browser.newContext({ baseURL, storageState, viewport: { width: 320, height: 844 } });
    const page = await context.newPage();
    await page.goto("/vault?kind=unknown");
    await expect(page.getByRole("heading", { name: "Document vault" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload" })).toHaveCount(0);
    if (storageState === authState.auditor) await expect(page.getByRole("button", { name: /Archive/ })).toHaveCount(0);
    else await expect(page.locator("main").getByRole("link", { name: "property", exact: true })).toHaveAttribute("href", "/properties");
    await fitsPhone(page);
    await context.close();
  }
});

test("risk views and notification delivery remain usable on a narrow phone", async ({ page }) => {
  await page.goto("/risk");
  const nav = page.getByRole("navigation", { name: "Risk views" });
  await expect(nav.getByRole("link", { name: /Open/ })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("main li a[href^='/renewals/']").first()).toBeVisible();
  await fitsPhone(page);
  for (const name of ["Acknowledged", "History"]) {
    const link = nav.getByRole("link", { name: new RegExp(name) });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await fitsPhone(page);
  }
  await page.goto("/notifications");
  await page.getByText(/Workspace delivery ·/).press("Enter");
  await expect(page.getByText(/Queued messages include pending retries/)).toBeVisible();
  await fitsPhone(page);
});
