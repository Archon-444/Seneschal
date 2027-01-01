import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test.describe("Renewal list", () => {
  test.use({ storageState: authState.workspaceAdmin });

  test("keyboard disclosure, case links and rent comparison retain the selected queue", async ({ page }) => {
    const { pendingEvidenceTenancyId } = await readManifest();
    await page.goto("/renewals");
    const evidence = page.getByRole("link", { name: "Awaiting evidence" });
    await evidence.click();
    await expect(evidence).toHaveAttribute("aria-current", "page");
    await page.getByLabel("Sort by").selectOption("property");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/view=awaiting-evidence&sort=property/);
    await page.getByRole("link", { name: "Compare rents" }).click();
    await expect(page).toHaveURL(/view=awaiting-evidence&sort=property&mode=rents/);
    const list = page.getByRole("list", { name: "Rent comparison" });
    const row = list.getByRole("listitem").filter({ hasText: "Pending Evidence Tower" });
    await expect(row.getByText("AED 80,000", { exact: true })).toBeVisible();
    await expect(row.getByText("AED 4,000", { exact: true })).toBeVisible();
    const toggle = row.getByRole("button", { name: /Details for/ });
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(row.getByText("Owner", { exact: true })).toBeVisible();
    await expect(row.getByRole("link", { name: "Attach proof of notice delivery" })).toHaveAttribute(
      "href", `/renewals/${pendingEvidenceTenancyId}?view=case#active-task`,
    );
    await toggle.press("Tab");
    await expect(row.getByRole("link", { name: "Attach proof of notice delivery" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(toggle).toBeFocused();
    await expectNoSeriousA11yViolations(page);
    await toggle.press("Space");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("link", { name: "Next actions" }).click();
    await expect(page).toHaveURL(/view=awaiting-evidence&sort=property$/);
    await expect(page.getByLabel("Sort by")).toHaveValue("property");
    await page.getByRole("link", { name: "Add service evidence" }).first().click();
    await expect(page).toHaveURL(/view=case#active-task/);
    await page.goBack();
    await expect(page).toHaveURL(/view=awaiting-evidence&sort=property$/);
  });

  test("proof and offer labels remain readable on a phone", async ({ page }) => {
    const { pendingEvidenceTenancyId, awaitingTenantTenancyId } = await readManifest();
    for (const view of ["case", "details"]) {
      const id = view === "case" ? pendingEvidenceTenancyId : awaitingTenantTenancyId;
      await page.goto(`/renewals/${id}?view=${view}`);
      const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
      await expect(breadcrumb).toBeVisible();
      if (view === "case") await expect(page.getByLabel(/Service document/)).toBeVisible();
      if (view === "details") {
        const offers = page.getByRole("list", { name: "Renewal offers" });
        await expect(offers).toContainText("Landlord offer");
        await expect(offers).toContainText("AED 84,000");
      }
      for (const width of [430, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBe(width);
        for (const link of await breadcrumb.getByRole("link").all()) {
          expect(await link.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        }
      }
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("mobile keeps the relevant date, exposes source quality and fits both views", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/renewals");
    const queue = page.getByRole("list", { name: "Renewal actions" });
    const awaiting = queue.getByRole("listitem").filter({ hasText: "Awaiting Tenant Tower" });
    await expect(awaiting.getByText(/^Renewal \d{1,2} \w+ \d{4}$/)).toBeVisible();
    await expect(queue.getByRole("listitem").filter({ hasText: "Pending Evidence Tower" }).getByText(/^In \d+ days$/)).toBeVisible();
    for (const mode of ["Next actions", "Compare rents"]) {
      const switcher = page.getByRole("link", { name: mode });
      await switcher.click();
      await expect(switcher).toHaveAttribute("aria-current", "page");
      const row = page.getByRole("listitem").filter({ hasText: "Provisional Tower" });
      const button = row.getByRole("button", { name: /Details for .*Provisional Tower/ });
      await button.click();
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByText("Provisional", { exact: true }).last()).toBeVisible();
      for (const width of [320, 390, 430, 768, 1024]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        if (width <= 430) {
          const links = row.getByRole("link", { name: /Provisional Tower/ });
          await expect(links).toHaveCount(mode === "Next actions" ? 2 : 1);
          for (const link of await links.all()) {
            expect(await link.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
          }
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("completed");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("list", { name: "Rent comparison" })).toContainText("Completed Tower");
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("link", { name: "Next actions" }).click();
    await expect(page.getByRole("list", { name: "Renewal actions" }).getByText("Renewed", { exact: true }).first()).toBeVisible();
  });
});

test("read-only renewal comparison does not expose benchmark editing", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: authState.auditor });
  const page = await context.newPage();
  await page.goto("/renewals?view=benchmarks&mode=rents");
  await expect(page.getByRole("list", { name: "Rent comparison" })).toBeVisible();
  await expect(page.getByText("Community benchmarks")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save benchmark" })).toHaveCount(0);
  await context.close();
});

test("agent comparison excludes unassigned units, including expanded details", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: authState.managingAgent });
  const page = await context.newPage();
  await page.goto("/renewals?mode=rents");
  const list = page.getByRole("list", { name: "Rent comparison" });
  await expect(list.getByRole("link", { name: /Bayview Residence/ })).toBeVisible();
  await expect(list).not.toContainText("Pending Evidence Tower");
  await expect(list).not.toContainText("Source Missing Tower");
  await list.getByRole("button", { name: /Details for .*Bayview Residence/ }).click();
  await expect(list.getByRole("link", { name: "View next step" })).toBeVisible();
  await expect(page.getByText("Community benchmarks")).toHaveCount(0);
  await context.close();
});
