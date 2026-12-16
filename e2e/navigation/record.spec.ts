import { expect, test } from "@playwright/test";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin });

test("import controls fit narrow screens with long filenames and retain review", async ({ page }) => {
  await page.goto("/imports");
  const files = ["Upload for review", "Upload CSV"].map((name) =>
    page.locator("form").filter({ has: page.getByRole("button", { name }) }).locator('input[type="file"]'),
  );
  await expect(page.locator('input[type="file"]')).toHaveCount(files.length);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [i, ext] of ["pdf", "csv"].entries()) {
      await files[i].setInputFiles({
        name: "renewal-contract-".repeat(10) + "." + ext,
        mimeType: i ? "text/csv" : "application/pdf", buffer: Buffer.from("fixture"),
      });
      expect(await files[i].evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    }
    await expect(page.getByRole("button", { name: "Upload for review" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload CSV" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("numbered register preserves chronology, filters and print context", async ({ page }) => {
  await page.goto("/evidence");
  const entries = page.locator('ol[aria-label="Evidence register"] > li[id]');
  const numberAt = async (index: number) => Number(await entries.nth(index).locator(":scope > span").innerText());
  await expect(entries.first()).toBeVisible();
  const newest = await numberAt(0);
  expect(newest).toBeGreaterThan(40);
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  expect(await numberAt(0)).toBe(newest - 40);
  await page.goto("/evidence?type=OFFER_PROPOSED");
  await expect(entries.first()).toBeVisible();
  const eventId = await entries.first().getAttribute("id");
  const number = await numberAt(0);
  await page.setViewportSize({ width: 320, height: 800 });
  await entries.first().locator("summary").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("link", { name: "Print-ready view" }).click();
  await expect(page).toHaveURL(/type=OFFER_PROPOSED.*print=1/);
  expect(await numberAt(0)).toBe(1);
  await expect(entries.last()).toHaveAttribute("id", eventId!);
  expect(await numberAt(-1)).toBe(number);
  await expect(page.getByText("Technical details")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to interactive evidence" }).click();
  await expect(page.getByRole("combobox", { name: "Event type", exact: true })).toHaveValue("OFFER_PROPOSED");
});

test("saving notification frequency confirms and persists the selected value", async ({ page }) => {
  await page.goto("/settings");
  const frequency = page.getByRole("combobox", { name: "Email frequency for Renewals" });
  const initial = await frequency.inputValue();
  const choice = initial === "WEEKLY" ? "DAILY" : "WEEKLY";
  for (const value of [choice, initial]) {
    await frequency.selectOption(value);
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByText("Notification preferences saved.")).toBeVisible();
    await page.reload();
    await expect(frequency).toHaveValue(value);
  }
});
