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
  await expect(extract).toBeEnabled();
  await file.setInputFiles({ name: "unknown.pdf", mimeType: "application/pdf", buffer: Buffer.from("unknown") });
  await extract.press("Enter");
  await expect(file).toHaveAccessibleDescription(/Sample mode accepts only the supplied demo PDFs/);
  await expect(file).toHaveValue(/unknown\.pdf$/);
  await expect(file).toBeFocused();
  await expect(extract).toBeDisabled();
  await file.setInputFiles("fixtures/pdf/fixture-1-contract-marina.pdf");
  await expect(file).not.toHaveAttribute("aria-invalid", "true");
  await extract.click();
  await expect(page).toHaveURL(/\/imports\/review\//);
  await expect(page.getByRole("heading", { name: "Sample extraction" })).toBeVisible();
  await expect(page.getByRole("link", { name: /fixture-1-contract-marina/ })).toHaveAttribute("href", /^\/vault\//);
  const community = page.getByLabel("Community / location");
  await expect(community).toHaveAccessibleDescription(/97%.*Marina Heights Tower/);
  await expect(community).toHaveAttribute("required", "");
  const payment = page.getByRole("group", { name: "Payment 1 · cheque" });
  await expect(payment.getByLabel("Amount (AED)")).toHaveValue("18000");
  await expect(payment.getByLabel("Cheque number")).toHaveValue("000451");
  await expect(page.locator('[name="pay_0_instrument"]')).toHaveValue("CHEQUE");
  for (const width of [1280, 320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await expectNoSeriousA11yViolations(page);
  await page.getByRole("navigation", { name: "Review sections" }).getByRole("link", { name: /Contract/ }).click();
  await expect(page.getByRole("heading", { name: "Contract", exact: true })).toBeFocused();
  await community.fill("Corrected community");
  await page.getByLabel("Annual rent (AED)").fill("0");
  await page.getByRole("button", { name: "Confirm & create tenancy" }).click();
  const error = page.getByRole("alert").filter({ hasText: "annual rent" });
  await expect(error).toBeFocused();
  await expect(community).toHaveValue("Corrected community");
  await community.clear();
  await page.getByRole("button", { name: "Reject extraction" }).click();
  await expect(page).toHaveURL(/\/imports$/);
});

test("a delayed extraction keeps the file and kind after interruption and retries only on request", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/imports");
  const kind = page.getByRole("combobox", { name: "Kind" });
  const form = page.locator("form").filter({ has: kind });
  const file = form.locator('input[type="file"]');
  const submit = form.getByRole("button", { name: /Upload/ });
  await expect(submit).toBeEnabled();
  await kind.selectOption("EJARI_CERTIFICATE");
  await file.setInputFiles("fixtures/pdf/fixture-3-ejari-certificate.pdf");

  let attempts = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/imports", async (route) => {
    if (route.request().method() === "POST" && ++attempts === 1) {
      await hold;
      return route.abort("failed");
    }
    await route.continue();
  });
  try {
    await submit.press("Enter");
    await expect(form.getByRole("status")).toHaveText("Uploading document…");
    await expect(submit).toBeDisabled();
    await expect(submit).toBeFocused();
    await expect(file).toBeDisabled();
    await expect(kind).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect.poll(() => attempts).toBe(1);
  } finally {
    release();
  }
  await expect(form.getByRole("alert")).toContainText("We couldn’t confirm the upload");
  const check = form.getByRole("link", { name: "Check imports in a new tab" });
  await expect(check).toHaveAttribute("href", "/imports");
  await expect(check).toHaveAttribute("target", "_blank");
  await expect(file).toHaveValue(/fixture-3-ejari-certificate\.pdf$/);
  await expect(kind).toHaveValue("EJARI_CERTIFICATE");
  await expect(submit).toBeEnabled();
  await expect(submit).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(attempts).toBe(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/imports\/review\//);
  expect(attempts).toBe(2);
});

test("CSV review keeps conflicts visible and rollback requires a separate confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/imports");
  const file = page.getByLabel("CSV file");
  await expect(file).toHaveAccessibleDescription(/one tenancy per row/);
  const templateLink = page.getByRole("link", { name: "Download CSV template" });
  await expect(templateLink).toBeVisible();
  await templateLink.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByText("View column names")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("noticePeriodDays", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const download = page.waitForEvent("download");
  await templateLink.click();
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
    `Business Bay,${"Tower".repeat(18)},16,,2027-01-01,2027-12-31,${"invalid".repeat(10)}`,
  ].join("\r\n");
  await file.setInputFiles({
    name: "leases.csv", mimeType: "text/csv", buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "Upload CSV" }).press("Enter");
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
  await conflicts.getByRole("link", { name: "Jump to 1 ready row" }).press("Enter");
  await expect(page.getByText("Ready to import", { exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Enter");
  const review = page.getByRole("link", { name: "Review rollback" });
  await expect(review).toBeVisible();
  await review.press("Enter");
  const confirmation = page.getByRole("button", { name: "Confirm rollback" });
  await expect(confirmation).toBeVisible();
  await expect(page.locator("#rollback-review")).toBeFocused();
  await expect(page.getByText("Tenancies to archive").locator("..")).toContainText("1");
  for (const width of [430, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await confirmation.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("link", { name: "Cancel", exact: true }).press("Enter");
  await expect(confirmation).toHaveCount(0);
  await expect(review).toBeFocused();
  await page.reload();
  await expect(page.getByText("Committed", { exact: true })).toBeVisible();
  await review.click();
  await expectNoSeriousA11yViolations(page);
  await confirmation.click();
  await expect(page.getByRole("heading", { name: "Rollback complete" })).toBeVisible();
  await expect(review).toHaveCount(0);
});
