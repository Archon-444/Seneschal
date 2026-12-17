import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin });

test("imports offers manual and CSV paths, then labels synthetic extraction", async ({ page }) => {
  await page.goto("/imports");
  await expect(page.getByRole("heading", { name: "Import tenancies" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add tenancy" })).toHaveAttribute("href", "/onboarding/new");
  await expect(page.getByRole("heading", { name: "CSV import" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Try extraction with a sample document" })).toBeVisible();
  const extract = page.getByRole("button", { name: "Upload for review" });
  const file = page.locator("form").filter({ has: extract }).locator('input[type="file"]');
  await file.setInputFiles("fixtures/pdf/fixture-1-contract-marina.pdf");
  await extract.click();
  await expect(page).toHaveURL(/\/imports\/review\//);
});

test("CSV review keeps conflicts visible and rollback requires a separate confirmation", async ({ page }) => {
  await page.goto("/imports");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download CSV template" }).click();
  const template = await download;
  expect(template.suggestedFilename()).toBe("seneschal-tenancies.csv");
  const { readFile } = await import("node:fs/promises");
  const header = (await readFile(await template.path(), "utf8")).trim();
  expect(header).toContain("startDate,endDate,annualRent");
  const unit = `test-${Date.now()}`;
  const csv = [
    header,
    `Dubai Marina,Tower,${unit},,2027-01-01,2027-12-31,74000`,
    `Dubai Marina,Tower,${unit},,2027-01-01,2027-12-31,74000`,
    "Business Bay,Tower,16,,2027-01-01,2027-12-31,invalid",
  ].join("\r\n");
  await page.getByLabel("CSV file").setInputFiles({
    name: "leases.csv", mimeType: "text/csv", buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "Upload CSV" }).click();
  const conflicts = page.getByRole("region", { name: "Conflicts" });
  await expect(conflicts.getByRole("listitem")).toHaveCount(2);
  await expect(conflicts).toContainText("Overlapping tenancy dates");
  await expect(conflicts).toContainText("annualRent");
  const submit = page.getByRole("button", { name: "Import 1 row" });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(submit).toBeVisible();
    expect(await submit.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  await expectNoSeriousA11yViolations(page);
  await submit.click();
  const review = page.getByRole("link", { name: "Review rollback" });
  await expect(review).toBeVisible();
  await review.click();
  const confirmation = page.getByRole("button", { name: "Confirm rollback" });
  await expect(confirmation).toBeVisible();
  await expect(page.getByText("Tenancies to archive").locator("..")).toContainText("1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(430);
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Committed", { exact: true })).toBeVisible();
  await review.click();
  await expectNoSeriousA11yViolations(page);
  await confirmation.click();
  await expect(page.getByRole("heading", { name: "Rollback complete" })).toBeVisible();
  await expect(review).toHaveCount(0);
});
