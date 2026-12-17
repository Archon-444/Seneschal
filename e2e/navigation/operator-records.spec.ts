import { expect, test, type Page } from "@playwright/test";
import { authState } from "../fixtures/paths";
import { readManifest } from "../fixtures/manifest";

test.use({ storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 } });

async function fitsOnPhone(page: Page) {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
}

test("proof detail distinguishes expired links and preserves the proof in mobile evidence filters", async ({ page }) => {
  const { proofRequestId } = await readManifest();
  await page.goto("/proofs");
  const request = page.locator(`main a[href="/proofs/${proofRequestId}"]`);
  await expect(request).toBeVisible();
  await fitsOnPhone(page);
  await request.click();
  await expect(page.getByText("Expired", { exact: true })).toBeVisible();
  await expect(page.getByText("Limit reached", { exact: true })).toBeVisible();
  await fitsOnPhone(page);
  const revoke = page.getByRole("button", { name: "Revoke", exact: true });
  await revoke.click();
  const dialog = page.getByRole("alertdialog", { name: "Revoke this upload link?" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(revoke).toBeFocused();

  await page.getByRole("link", { name: "Open filtered evidence" }).click();
  await page.getByRole("combobox", { name: "Category" }).selectOption("proofs");
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page).toHaveURL(/category=proofs/);
  expect(new URL(page.url()).searchParams.get("proof")).toBe(proofRequestId);
  await fitsOnPhone(page);
});

test("reports keep printable columns and limit auditors to generation history", async ({ page, browser, baseURL }) => {
  await page.goto("/reports");
  await page.getByRole("combobox", { name: "Client" }).selectOption({ label: "Al Noor Family Office" });
  await page.getByRole("button", { name: "Generate report" }).click();
  await expect(page.getByRole("heading", { name: "Al Noor Family Office" })).toBeVisible();
  await fitsOnPhone(page);
  const download = page.getByRole("link", { name: "Download CSV" });
  await expect(download).toHaveAttribute("href", /\/export\.csv$/);
  await page.emulateMedia({ media: "print" });
  await expect(download).toBeHidden();
  await expect(page.getByRole("table", { name: "Properties & tenancies" }).locator("td").first()).toHaveCSS("display", "table-cell");

  const reader = await browser.newPage({ baseURL, storageState: authState.auditor });
  await reader.goto("/reports");
  await expect(reader.getByRole("list", { name: "Report history" })).toContainText("Al Noor Family Office");
  await expect(reader.getByRole("button", { name: "Generate report" })).toHaveCount(0);
  await expect(reader.locator('main a[href^="/reports/"]')).toHaveCount(0);
  await reader.close();
});
