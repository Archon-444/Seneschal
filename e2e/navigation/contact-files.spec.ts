import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

async function checkLayout(page: Page) {
  const controls = page.locator("main :is(a, button, input, select):visible");
  for (const width of [1024, 430, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width < 640) {
      expect(await controls.evaluateAll((items) => items.filter((item) => item.getBoundingClientRect().height < 44)
        .map((item) => item.outerHTML.slice(0, 120)))).toEqual([]);
    }
  }
  await expectNoSeriousA11yViolations(page);
}

test.describe("Contact files and standalone forms", () => {
  test.use({ storageState: authState.workspaceAdmin });

  test("an operator can resume contact search and open the selected contract", async ({ page }) => {
    const { pendingEvidencePropertyId, pendingEvidenceTenancyId } = await readManifest();
    await page.goto("/contacts");
    const search = page.getByRole("searchbox", { name: "Search contacts" });
    await search.fill("Fernandes");
    await search.press("Enter");
    await expect(page).toHaveURL("/contacts?q=Fernandes");
    await checkLayout(page);
    await page.getByRole("link", { name: "Add contact" }).click();
    await expect(page.getByRole("region", { name: "Add contact" })).toBeInViewport();
    await page.getByRole("link", { name: /Ricardo Fernandes/ }).press("Enter");
    await expect(page.getByRole("heading", { name: "Ricardo Fernandes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "WhatsApp messaging" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Landlord verification" })).toHaveCount(0);
    const contract = page.getByRole("list", { name: "Contracts" }).getByRole("link", { name: /Pending Evidence Tower/ });
    await expect(contract).toHaveAttribute("href", `/properties/${pendingEvidencePropertyId}?tab=tenancy&tenancyId=${pendingEvidenceTenancyId}`);
    await expect(contract).toContainText("AED 80,000");
    await checkLayout(page);
    await page.getByRole("link", { name: "Back to contact search" }).press("Enter");
    await expect(search).toHaveValue("Fernandes");
    await search.fill("missing-e2e-contact");
    await search.press("Enter");
    await expect(page.getByRole("heading", { name: "No matching contacts" })).toBeVisible();
    await page.getByRole("link", { name: "Clear search" }).click();
    await expect(page).toHaveURL("/contacts");
    await expect(search).toHaveValue("");
    await page.getByRole("link", { name: /Yusuf Haddad/ }).click();
    await expect(page.getByRole("heading", { name: "Landlord verification" })).toBeVisible();
    await contract.click();
    await expect(page.getByRole("heading", { name: /Pending Evidence Tower/ })).toBeVisible();
  });

  test("a fresh workspace can go from an empty client picker to a saved tenancy", async ({ page, baseURL }) => {
    const db = new PrismaClient();
    const user = await db.user.findUniqueOrThrow({ where: { email: "operator@example.com" } });
    const workspace = await db.workspace.create({
      data: { name: "Standalone forms", type: "FIDUCIARY", memberships: { create: { userId: user.id, role: "WORKSPACE_ADMIN" } } },
    });
    try {
      await page.context().addCookies([{ name: "seneschal_workspace", value: workspace.id, url: baseURL! }]);
      await page.goto("/tenancies/new");
      await expect(page.getByRole("link", { name: "View properties" })).toHaveAttribute("href", "/properties");
      await page.goto("/properties/new");
      await expect(page.getByRole("button", { name: "Create property" })).toHaveCount(0);
      await page.getByRole("link", { name: "Add client" }).click();
      await page.getByLabel(/^Display name/).fill("Coastal Estates");
      await page.getByRole("button", { name: "Add client" }).click();
      await expect(page.getByRole("link", { name: /Coastal Estates/ })).toBeVisible();

      await page.goto("/properties/new");
      await page.getByRole("combobox", { name: /^Client/ }).selectOption({ label: "Coastal Estates" });
      await page.getByLabel(/^Community/).fill("Port Rashid");
      await checkLayout(page);
      await page.getByRole("button", { name: "Create property" }).click();
      await page.getByRole("link", { name: "Add tenancy" }).click();
      await expect(page.getByRole("combobox", { name: "Tenant contact" })).toBeDisabled();
      await expect(page.getByRole("link", { name: "Add contact" })).toHaveAttribute("href", "/contacts#add-contact");
      await page.getByLabel(/^Start date/).fill("2032-01-01");
      await page.getByLabel(/^End date/).fill("2032-12-31");
      await page.getByLabel(/^Annual rent/).fill("90000");
      await expect(page.getByLabel(/^Notice period/)).toHaveValue("90");
      await checkLayout(page);
      await page.getByRole("button", { name: /Create tenancy/ }).click();
      await expect(page.getByRole("heading", { name: "Port Rashid" })).toBeVisible();
      await expect(page.getByRole("main")).toContainText("AED 90,000");
    } finally {
      await db.membership.updateMany({ where: { workspaceId: workspace.id }, data: { revokedAt: new Date() } });
      await db.workspace.update({ where: { id: workspace.id }, data: { archivedAt: new Date() } });
      await db.$disconnect();
    }
  });
});

for (const role of ["auditor", "managingAgent"] as const) {
  test.describe(role, () => {
    test.use({ storageState: authState[role] });

    test("does not offer contact creation or a property form requiring client access", async ({ page }) => {
      await page.goto("/contacts");
      await expect(page.getByRole("heading", { name: "Contacts", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Create new" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Add contact" })).toHaveCount(0);
      if (role === "auditor") {
        await page.getByRole("link", { name: /Yusuf Haddad/ }).click();
        await expect(page.getByRole("heading", { name: "Yusuf Haddad" })).toBeVisible();
        await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
      }
      for (const path of ["/properties/new", "/tenancies/new"]) {
        if (path === "/tenancies/new" && role === "managingAgent") continue;
        await page.goto(path);
        await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      }
    });
  });
}
