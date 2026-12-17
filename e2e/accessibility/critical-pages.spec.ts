import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test("public sign-in has no serious accessibility violations", async ({ page }) => {
  await page.goto("/login");
  await expectNoSeriousA11yViolations(page);
});

test("operator pilot pages have no serious accessibility violations", async ({ browser, baseURL }) => {
  const manifest = await readManifest();
  const context = await browser.newContext({ storageState: authState.workspaceAdmin, baseURL });
  const page = await context.newPage();
  for (const href of [
    "/dashboard",
    "/renewals",
    `/renewals/${manifest.pendingEvidenceTenancyId}`,
    `/renewals/${manifest.readyToCompleteTenancyId}?view=terms`,
    `/properties/${manifest.pendingEvidencePropertyId}`,
    `/properties/${manifest.pendingEvidencePropertyId}?tab=payments`,
    "/evidence",
    "/proofs",
    "/imports",
    "/onboarding/new",
    "/reports",
    "/members",
    "/members/assignments",
    "/settings",
  ]) {
    await page.goto(href);
    await expectNoSeriousA11yViolations(page);
  }
  await context.close();
});

for (const [name, storageState, href] of [
  ["tenant portal", authState.tenant, "/portal"],
  ["landlord portal", authState.landlord, "/portal"],
  ["platform console", authState.platformAdmin, "/admin"],
] as const) {
  test(`${name} has no serious accessibility violations`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ storageState, baseURL });
    const page = await context.newPage();
    await page.goto(href);
    await expectNoSeriousA11yViolations(page);
    await context.close();
  });
}

test("open mobile navigation has no serious accessibility violations", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    storageState: authState.workspaceAdmin,
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expectNoSeriousA11yViolations(page);
  await context.close();
});

test.describe("Operator controls on narrow screens", () => {
  test.use({ storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 } });

  test("the current action precedes the download and the offer table scrolls by keyboard", async ({ page }) => {
    const data = await readManifest();
    for (const [href, name] of [
      [`/properties/${data.pendingEvidencePropertyId}`, "Open renewal case"],
      [`/renewals/${data.readyToCompleteTenancyId}?view=terms`, "Create successor tenancy"],
    ]) {
      await page.goto(href);
      const header = name === "Create successor tenancy"
        ? page.getByRole("region", { name: "Next step" })
        : page.locator("main header").first();
      const action = header.getByRole("link", { name });
      await expect(action).toBeVisible();
      for (const width of [320, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        const box = (await action.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.y + box.height).toBeLessThanOrEqual((await header.getByText("Download evidence pack").boundingBox())!.y);
      }
      await page.setViewportSize({ width: 320, height: 844 });
      await expectNoSeriousA11yViolations(page);
    }
    const table = page.getByRole("region", { name: "Renewal offer history" });
    await table.focus();
    await expect(table).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  });

  test("each email frequency names its alert category", async ({ page }) => {
    await page.goto("/settings");
    const controls = page.getByRole("combobox", { name: /^Email frequency for .+/ });
    await expect(controls).toHaveCount(6);
    const names = await controls.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    expect(new Set(names).size).toBe(names.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expectNoSeriousA11yViolations(page);
  });
});
