import { expect, test } from "@playwright/test";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin });

test("import controls fit narrow screens with long filenames and retain review", async ({ page }) => {
  await page.goto("/imports");
  await page.getByText("Scan an Ejari certificate", { exact: true }).click();
  const uploads = [
    { name: "Upload for review", ext: "pdf", mimeType: "application/pdf" },
    { name: "Upload CSV", ext: "csv", mimeType: "text/csv" },
    { name: "Scan Ejari", ext: "pdf", mimeType: "application/pdf" },
  ];
  await expect(page.locator('input[type="file"]')).toHaveCount(uploads.length);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    for (const { name, ext, mimeType } of uploads) {
      const button = page.getByRole("button", { name, exact: true });
      const file = page.locator("form").filter({ has: button }).locator('input[type="file"]');
      await expect(file).toBeVisible();
      await file.setInputFiles({
        name: "renewal-contract-".repeat(10) + "." + ext,
        mimeType, buffer: Buffer.from("fixture"),
      });
      expect(await file.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
      await expect(button).toBeVisible();
    }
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
  const details = entries.first().locator("summary");
  const numberLabel = String(number).padStart(3, "0");
  await expect(details).toHaveAccessibleName(new RegExp(`^Technical details for entry ${numberLabel}`));
  for (const width of [430, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const targets = await entries.first().locator("a, summary").evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().height),
    );
    expect(targets.length).toBeGreaterThan(1);
    expect(Math.min(...targets)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await details.press("Enter");
  await expect(entries.first().locator("pre")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await details.press("Space");
  await expect(details).toBeFocused();
  await expect(entries.first().locator("pre")).toBeHidden();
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

test("an interrupted preference save retains choices and allows one deliberate retry", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/settings");
  const frequency = page.getByRole("combobox", { name: "Email frequency for Renewals" });
  const initial = await frequency.inputValue();
  const choice = initial === "WEEKLY" ? "DAILY" : "WEEKLY";
  const form = page.locator("form").filter({ has: frequency });
  const save = form.getByRole("button");
  const status = form.getByRole("status");
  let submissions = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/settings", async (route) => {
    if (route.request().method() === "POST" && ++submissions === 1) {
      await hold;
      return route.abort("failed");
    }
    await route.continue();
  });
  await frequency.selectOption(choice);
  try {
    await save.press("Enter");
    await expect(status).toHaveText("Saving preferences…");
    await expect(save).toBeFocused();
    await expect(save).toBeDisabled();
    await expect(frequency).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect.poll(() => submissions).toBe(1);
  } finally {
    release();
  }
  await expect(status).toContainText("Couldn’t confirm the save");
  await expect(frequency).toHaveValue(choice);
  await expect(save).toBeEnabled();
  await expect(save).toBeFocused();
  expect(submissions).toBe(1);
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("Notification preferences saved.");
  await expect(frequency).toHaveValue(choice);
  expect(submissions).toBe(2);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await page.getByRole("dialog", { name: "Navigation menu" }).getByRole("link", { name: "Desk", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Desk", exact: true })).toBeVisible();
  await page.goBack();
  await expect(frequency).toHaveValue(choice);
  await page.reload();
  await expect(frequency).toHaveValue(choice);
  await frequency.selectOption(initial);
  await save.click();
  await expect(status).toHaveText("Notification preferences saved.");
});
