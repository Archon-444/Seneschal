import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin });

test("the calendar keeps entry type across year boundaries, views and Today", async ({ page }) => {
  await page.goto("/calendar?month=2039-12");
  const filter = page.getByRole("combobox", { name: "Filter by entry type" });
  await filter.selectOption("DOCUMENT_EXPIRY");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(/month=2039-12&kind=DOCUMENT_EXPIRY/);

  const navigation = page.getByRole("navigation", { name: "Month navigation" });
  await navigation.getByRole("link", { name: "Next month" }).click();
  await expect(navigation.getByRole("heading")).toHaveText("January 2040");
  await expect(filter).toHaveValue("DOCUMENT_EXPIRY");
  await navigation.getByRole("link", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/month=2039-12&kind=DOCUMENT_EXPIRY/);

  const views = page.getByRole("navigation", { name: "Calendar views" });
  await views.getByRole("link", { name: /Upcoming/ }).click();
  await expect(page).toHaveURL(/month=2039-12&kind=DOCUMENT_EXPIRY&view=upcoming/);
  await views.getByRole("link", { name: /Month/ }).click();
  await expect(navigation.getByRole("heading")).toHaveText("December 2039");
  const today = await page.locator("main header time").getAttribute("datetime");
  await navigation.getByRole("link", { name: "Today" }).click();
  await expect(page).toHaveURL(`/calendar?month=${today?.slice(0, 7)}&kind=DOCUMENT_EXPIRY`);

  for (const query of ["month=2026-13&kind=toString", "month=2026-04&month=2026-05&kind=CUSTOM&kind=CUSTOM"]) {
    await page.goto(`/calendar?${query}`);
    await expect(filter).toHaveValue("");
    await expect(navigation.getByRole("heading")).toHaveText(/\w+ \d{4}/);
  }
});

test("a phone reminder opens on the right day with the property, and only writers can close it", async ({ page, browser, baseURL }) => {
  const { pendingEvidencePropertyId } = await readManifest();
  const title = `Service charge ${Date.now()}`;
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/calendar?month=2040-01&kind=NOTICE_GATE");
  await page.getByRole("link", { name: "Add entry" }).click();
  const form = page.getByRole("region", { name: "New calendar entry" });
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Due date").fill("2040-02-29");
  await form.getByLabel("Entry type").selectOption("SERVICE_CHARGE_DUE");
  await form.getByLabel("Property").selectOption(pendingEvidencePropertyId);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await form.getByRole("button", { name: "Add entry" }).click();

  await expect(page).toHaveURL(/month=2040-02#day-2040-02-29$/);
  const agenda = page.getByRole("region", { name: "Agenda" });
  const reminder = agenda.getByRole("listitem").filter({ hasText: title });
  await expect(reminder.getByRole("link", { name: /Pending Evidence Tower · 110/ }))
    .toHaveAttribute("href", `/properties/${pendingEvidencePropertyId}`);
  await expect(page.getByRole("region", { name: "Month grid" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expectNoSeriousA11yViolations(page);

  const auditor = await browser.newPage({ baseURL, storageState: authState.auditor });
  await auditor.goto("/calendar?month=2040-02&entry=new");
  const main = auditor.getByRole("main");
  await main.getByRole("link", { name: /29 Feb 2040/ }).click();
  await expect(auditor).toHaveURL(/#day-2040-02-29$/);
  await expect(main.getByRole("region", { name: "Agenda" })).toContainText(title);
  await expect(main.getByText("Add entry", { exact: true })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Mark done" })).toHaveCount(0);
  await auditor.close();

  await reminder.getByRole("button", { name: "Mark done" }).click();
  await expect(page).toHaveURL(/month=2040-02#calendar-entries$/);
  await expect(page.getByText("No deadlines this month.")).toBeVisible();
  await expect(reminder).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "February 2040" })).toBeVisible();
  await expect(reminder).toHaveCount(0);
});

test("managing agents must select an assigned property", async ({ browser, baseURL }) => {
  const agent = await browser.newPage({ baseURL, storageState: authState.managingAgent });
  await agent.goto("/calendar?entry=new");
  const properties = agent.getByRole("combobox", { name: /^Property/ });
  await expect(properties).toHaveAttribute("required", "");
  await expect(properties).toContainText("Bayview Residence");
  await expect(properties).not.toContainText("Pending Evidence Tower");
  await agent.close();
});
