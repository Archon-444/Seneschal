import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test.describe("Portfolio lists", () => {
  test.use({ storageState: authState.workspaceAdmin });

  test("a payment opens its own tenancy and returns to the selected register after switching tabs", async ({ page }) => {
    const { workspaceId, pendingEvidencePropertyId: propertyId, sourceMissingTenancyId } = await readManifest();
    const prisma = new PrismaClient();
    // An earlier contract on a property that already has a more recent schedule.
    const previous = await prisma.tenancy.create({
      data: {
        workspaceId, propertyId, status: "RENEWED", annualRent: 80_000,
        startDate: new Date("2020-01-01"), endDate: new Date("2020-12-31"),
        paymentItems: { create: [
          { workspaceId, seq: 1, dueDate: new Date("2020-01-01"), amount: 40_000, status: "LATE", chequeNo: "E2E-OLD-LATE" },
          { workspaceId, seq: 2, dueDate: new Date("2020-07-01"), amount: 40_000, status: "BOUNCED", chequeNo: "E2E-OLD-BOUNCE" },
        ] },
      },
    });
    try {
      await page.goto("/payments");
      const filter = page.getByRole("link", { name: /Late & bounced/ });
      const list = page.getByRole("list", { name: "Payment items" });
      await expect(list).toContainText("E2E-PE-1");
      await filter.press("Enter");
      await expect(filter).toHaveAttribute("aria-current", "page");
      await expect(list).not.toContainText("E2E-PE-1");
      await expect(list).toContainText("E2E-OLD-LATE");
      await list.getByRole("link", { name: /E2E-OLD-BOUNCE/ }).press("Enter");
      const schedule = page.getByRole("region", { name: "Payment schedule" });
      await expect(schedule).toContainText("E2E-OLD-BOUNCE");
      await expect(schedule).not.toContainText("E2E-PE-1");

      const tabs = page.getByRole("navigation", { name: "Property file views" });
      await tabs.getByRole("link", { name: "Tenancy" }).click();
      await tabs.getByRole("link", { name: "Payments" }).click();
      await expect(schedule).toContainText("E2E-OLD-BOUNCE");
      await page.getByRole("link", { name: "View latest tenancy" }).click();
      await expect(schedule).toContainText("E2E-PE-1");
      await page.getByRole("link", { name: "Back to late & bounced" }).press("Enter");
      await expect(page).toHaveURL(/\/payments\?status=problem$/);
      await expect(filter).toHaveAttribute("aria-current", "page");

      // A valid tenancy on another unit and an archived tenancy must both fail closed.
      await prisma.tenancy.update({ where: { id: previous.id }, data: { archivedAt: new Date(), status: "ARCHIVED" } });
      for (const tenancyId of [sourceMissingTenancyId, previous.id]) {
        await page.goto(`/properties/${propertyId}?tab=payments&tenancyId=${tenancyId}`);
        await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
        await expect(schedule).toHaveCount(0);
      }
    } finally {
      await prisma.paymentItem.deleteMany({ where: { tenancyId: previous.id } });
      await prisma.tenancy.delete({ where: { id: previous.id } });
      await prisma.$disconnect();
    }
  });

  test("phone property files keep contacts, payment actions and uploads reachable", async ({ page }) => {
    const { pendingEvidencePropertyId } = await readManifest();
    for (const tab of ["tenancy", "payments", "documents"]) {
      await page.goto(`/properties/${pendingEvidencePropertyId}?tab=${tab}`);
      const target = tab === "tenancy" ? page.locator('a[href^="/contacts/"]').first()
        : tab === "payments" ? page.getByRole("button", { name: "Mark received for payment 4" })
        : page.getByLabel(/^File/);
      await expect(target).toBeVisible();
      for (const width of [430, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBe(width);
        expect(await target.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      }
      if (tab === "payments") {
        const schedule = page.getByRole("region", { name: "Payment schedule" });
        await schedule.press("ArrowRight");
        await expect.poll(() => schedule.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
        await page.keyboard.press("Tab");
        await expect(target).toBeFocused();
        await expect(target).toBeInViewport();
      }
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("property and client search can be resumed and cleared", async ({ page }) => {
    for (const [path, query, result, back] of [
      ["properties", "1204", "Marina Heights Tower", "Back to property search"],
      ["clients", "Noor", "Al Noor Family Office", "Back to client search"],
    ]) {
      await page.goto(`/${path}`);
      const input = page.getByRole("searchbox", { name: `Search ${path}` });
      await input.fill(query);
      await input.press("Enter");
      await expect(page).toHaveURL(`/${path}?q=${query}`);
      await page.getByRole("list").getByRole("link", { name: new RegExp(result) }).first().press("Enter");
      await page.getByRole("link", { name: back }).click();
      await expect(input).toHaveValue(query);
      await input.fill("no-matching-record-e2e");
      await input.press("Enter");
      await expect(page.getByRole("heading", { name: `No matching ${path}` })).toBeVisible();
      await page.getByRole("link", { name: "Clear search" }).click();
      await expect(input).toHaveValue("");
      await expect(page.getByRole("list").getByText(result, { exact: false }).first()).toBeVisible();
    }
  });

  test("lists and the client dashboard reflow at narrow widths", async ({ page }) => {
    for (const path of ["/properties", "/payments", "/clients", "client detail"]) {
      if (path === "client detail") {
        await page.getByRole("link", { name: /Al Noor Family Office/ }).first().click();
        await expect(page.getByRole("heading", { name: "Al Noor Family Office" })).toBeVisible();
      } else {
        await page.goto(path);
      }
      const row = page.getByRole("main").getByRole("listitem").getByRole("link").first();
      await expect(row).toBeVisible();
      for (const width of [320, 390, 430, 768, 1024]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(width);
        if (width <= 430) expect(await row.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      }
      await expectNoSeriousA11yViolations(page);
    }
  });
});

test.describe("Read-only portfolio", () => {
  test.use({ storageState: authState.clientViewer });

  test("client viewers only see their client and no creation, reporting or payment controls", async ({ page }) => {
    await page.goto("/clients");
    const clients = page.getByRole("list", { name: "Clients" });
    await expect(clients.getByRole("listitem")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /Add client|Generate report/ })).toHaveCount(0);
    await clients.getByRole("link", { name: /Al Noor Family Office/ }).click();
    await expect(page.getByRole("heading", { name: "Al Noor Family Office" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Export CSV" })).toHaveCount(0);
    await page.goto("/properties");
    await expect(page.getByRole("list", { name: "Properties" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add property|Onboard tenancy/ })).toHaveCount(0);
    await page.goto("/payments");
    await page.getByRole("link", { name: /E2E-PE-4/ }).click();
    const schedule = page.getByRole("region", { name: "Payment schedule" });
    await expect(schedule).toContainText("E2E-PE-4");
    await expect(schedule.getByRole("button")).toHaveCount(0);
    await page.getByRole("link", { name: "Back to payments" }).click();
    await expect(page).toHaveURL(/\/payments$/);
  });
});

test.describe("Property access without payment access", () => {
  test.use({ storageState: authState.agent });

  test("a direct payment link cannot reveal the schedule", async ({ page }) => {
    const { pendingEvidencePropertyId } = await readManifest();
    await page.goto(`/properties/${pendingEvidencePropertyId}?tab=payments&from=problem`);
    const tabs = page.getByRole("navigation", { name: "Property file views" });
    await expect(tabs.getByRole("link", { name: "Tenancy" })).toHaveAttribute("aria-current", "page");
    await expect(tabs.getByRole("link", { name: "Payments" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Payment schedule" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Back to late & bounced" })).toHaveCount(0);
  });
});
