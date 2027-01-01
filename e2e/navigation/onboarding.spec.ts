import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin });

async function verifyPhoneLayout(page: Page) {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
}

async function fillContract(page: Page, year: number) {
  await page.getByLabel("Start date").fill(year + "-01-01");
  await page.getByLabel("End date").fill(year + "-12-31");
  await page.getByLabel("Annual rent (AED)").fill("95000");
}

test("first tenancy in an empty workspace, then reuse the same records without duplicates", async ({ page, baseURL }) => {
  // Isolate this write from the seeded portfolio and the visual baselines.
  const db = new PrismaClient();
  const operator = await db.user.findUniqueOrThrow({ where: { email: "operator@example.com" } });
  const workspace = await db.workspace.create({
    data: { name: "Onboarding", type: "FIDUCIARY", memberships: { create: { userId: operator.id, role: "WORKSPACE_ADMIN" } } },
  });
  const where = { workspaceId: workspace.id };
  try {
    await page.context().addCookies([{ name: "seneschal_workspace", value: workspace.id, url: baseURL! }]);
    await page.goto("/onboarding/new");
    await page.getByLabel("New client name").fill("Horizon Estates");
    await page.getByLabel("Community or location").fill("Marina");
    await page.getByLabel("Unit number").fill("41B");
    await verifyPhoneLayout(page);
    const next = page.getByRole("button", { name: "Continue", exact: true });
    await next.click();
    await expect(page.getByRole("heading", { name: /Landlord and tenant/ })).toBeFocused();
    await page.getByRole("combobox", { name: "Landlord" }).selectOption("new");
    await page.getByLabel("Landlord name").fill("Aisha");
    await page.getByRole("combobox", { name: "Tenant" }).selectOption("new");
    await page.getByLabel("Tenant name").fill("Alia");
    await expect(page.getByRole("textbox", { name: "Landlord Email" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Tenant Email" })).toBeVisible();
    await verifyPhoneLayout(page);
    await next.click();
    await fillContract(page, 2035);
    const terms = page.getByLabel("Payment terms");
    const count = page.getByLabel("Number of cheques");
    const review = page.getByRole("button", { name: "Review tenancy" });
    await expect(terms).toHaveAccessibleDescription(/notes only.*Number of cheques/);
    await terms.fill("4 cheques");
    await verifyPhoneLayout(page);
    await review.click();
    await expect(page.getByText("No schedule", { exact: true })).toBeVisible();
    const guidance = page.locator("dd").getByText(/select Back and fill in Number of cheques/);
    await expect(guidance).toBeVisible();
    await expect(page.getByRole("button", { name: "Create tenancy" })).toBeEnabled();
    await verifyPhoneLayout(page);
    await page.getByRole("button", { name: "Back", exact: true }).press("Enter");
    await expect(terms).toHaveValue("4 cheques");
    await expect(count).toHaveValue("");
    await count.fill("4");
    await review.click();
    await expect(page.getByText("4 across the term", { exact: true })).toBeVisible();
    await expect(guidance).toHaveCount(0);
    await expect(page.getByText("AED 95,000", { exact: true })).toBeVisible();
    await verifyPhoneLayout(page);
    await expectNoSeriousA11yViolations(page);
    expect(await db.clientPrincipal.count({ where })).toBe(0);
    const create = page.getByRole("button", { name: "Create tenancy" });
    // A workspace change in another tab must not redirect a wholly new draft.
    const { workspaceId } = await readManifest();
    await page.context().addCookies([{ name: "seneschal_workspace", value: workspaceId, url: baseURL! }]);
    await create.click();
    await expect(page.locator("form").getByRole("alert")).toContainText("workspace changed");
    expect(await db.clientPrincipal.count({ where: { workspaceId, displayName: "Horizon Estates" } })).toBe(0);
    expect(await db.clientPrincipal.count({ where })).toBe(0);
    await page.context().addCookies([{ name: "seneschal_workspace", value: workspace.id, url: baseURL! }]);
    await create.click();
    await expect(page).toHaveURL(/\/properties\/[^/]+$/);
    const property = await db.property.findFirstOrThrow({ where });
    const original = await db.tenancy.findFirstOrThrow({ where });
    expect(await db.paymentItem.count({ where: { tenancyId: original.id, amount: 23_750 } })).toBe(4);

    await page.goto("/onboarding/new");
    const propertyChoice = page.getByRole("combobox", { name: "Property", exact: true });
    await propertyChoice.selectOption("new");
    await page.getByLabel("Community or location").fill("Discarded draft");
    await propertyChoice.selectOption(property.id);
    await expect(page.getByLabel("Community or location")).toBeHidden();
    await expect(page.locator("p").filter({ hasText: "Horizon Estates" })).toBeVisible();
    await next.click();
    const tenant = page.getByRole("combobox", { name: "Tenant" });
    await tenant.selectOption("new");
    await page.getByLabel("Tenant name").fill("Ignored draft");
    await tenant.selectOption(original.tenantContactId!);
    await expect(page.getByLabel("Tenant name")).toBeHidden();
    await page.getByRole("combobox", { name: "Landlord" }).selectOption(original.landlordContactId!);
    await next.click();
    await fillContract(page, 2036);
    await page.getByRole("button", { name: "Review tenancy" }).click();
    await expect(page.locator("dd").filter({ hasText: "Alia" })).toBeVisible();
    await create.click();
    await expect(page).toHaveURL("/properties/" + property.id);
    expect(await db.clientPrincipal.count({ where })).toBe(1);
    expect(await db.contact.count({ where })).toBe(2);
    expect(await db.property.count({ where })).toBe(1);
    expect(await db.tenancy.count({ where: {
      ...where, propertyId: property.id, tenantContactId: original.tenantContactId, landlordContactId: original.landlordContactId,
    } })).toBe(2);
  } finally {
    await db.membership.updateMany({ where, data: { revokedAt: new Date() } });
    await db.workspace.update({ where: { id: workspace.id }, data: { archivedAt: new Date() } });
    await db.$disconnect();
  }
});

test("editing after invalid dates or a server conflict keeps the draft intact", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/onboarding/new");
  await page.getByRole("combobox", { name: "Property", exact: true }).selectOption("new");
  await page.getByRole("combobox", { name: "Client", exact: true }).selectOption("new");
  await page.getByLabel("New client name").fill("Al Noor Family Office");
  await page.getByLabel("Community or location").fill("Dubai Hills");
  const next = page.getByRole("button", { name: "Continue", exact: true });
  const details = page.getByText("Property details and reference numbers");
  await details.press("Enter");
  await page.getByLabel("Bedrooms").fill("-1");
  await details.press("Enter");
  await next.press("Enter");
  await expect(page.getByLabel("Bedrooms")).toBeFocused();
  await page.getByLabel("Bedrooms").fill("2");
  await next.press("Enter");
  await page.getByRole("combobox", { name: "Tenant" }).selectOption("new");
  await page.getByLabel("Tenant name").fill("Draft tenant");
  await next.click();
  await fillContract(page, 2035);
  await page.getByLabel("End date").fill("2034-12-31");
  const review = page.getByRole("button", { name: "Review tenancy" });
  await review.press("Enter");
  await expect(page.locator("form").getByRole("alert")).toContainText("after the start date");
  const endDate = page.getByLabel("End date");
  await expect(endDate).toBeFocused();
  await expect(endDate).toHaveAttribute("aria-invalid", "true");
  await expect(endDate).toHaveAccessibleDescription(/after the start date/);
  await expect(page.getByLabel("Number of cheques")).toHaveAccessibleDescription(/up to 12 cheques/);
  await expect(page.getByLabel("Annual rent (AED)")).toHaveValue("95000");
  await endDate.fill("2035-12-31");
  await expect(endDate).not.toHaveAttribute("aria-invalid", "true");
  await review.click();
  await page.getByRole("button", { name: "Create tenancy" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("already exists");
  await expect(page.locator("form").getByRole("alert")).toBeFocused();
  await page.getByRole("button", { name: "Edit Property" }).press("Enter");
  await expect(page.getByLabel("New client name")).toHaveValue("Al Noor Family Office");
  await expect(page.getByLabel("Community or location")).toHaveValue("Dubai Hills");
  await page.getByRole("combobox", { name: "Client", exact: true }).selectOption({ label: "Al Noor Family Office" });
  await expect(page.getByLabel("New client name")).toBeHidden();
  await next.click();
  await expect(page.getByLabel("Tenant name")).toHaveValue("Draft tenant");
  await next.click();
  await expect(page.getByLabel("End date")).toHaveValue("2035-12-31");
  await review.click();
  await expect(page.locator("dd").filter({ hasText: "Al Noor Family Office" })).toBeVisible();
});
