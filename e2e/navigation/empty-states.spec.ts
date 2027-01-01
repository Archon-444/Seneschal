import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { authState } from "../fixtures/paths";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";

test.use({ storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 } });

for (const role of ["WORKSPACE_ADMIN", "AUDITOR"] as const) {
  test(`empty lists distinguish setup and filtered results for ${role}`, async ({ page, baseURL }) => {
    const db = new PrismaClient();
    const user = await db.user.findUniqueOrThrow({ where: { email: "operator@example.com" } });
    const workspace = await db.workspace.create({
      data: { name: "Empty portfolio", type: "FIDUCIARY", memberships: { create: { userId: user.id, role } } },
    });
    const main = page.getByRole("main");
    const writer = role === "WORKSPACE_ADMIN";
    const onboard = main.getByRole("link", { name: "Onboard tenancy" });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    try {
      await page.context().addCookies([{ name: "seneschal_workspace", value: workspace.id, url: baseURL! }]);
      await page.goto("/dashboard");
      await expect(main.getByRole("heading", { name: writer ? "Set up your workspace" : "No outstanding tasks" })).toBeVisible();
      await expect(main.getByRole("link", { name: "Add tenancy" })).toHaveCount(writer ? 1 : 0);
      if (writer) {
        await expect(main.getByRole("heading", { name: "No outstanding tasks" })).toHaveCount(0);
        await fits();
        await page.goto("/dashboard?scope=mine");
        await expect(main.getByRole("heading", { name: "No tasks assigned to you" })).toBeVisible();
        await expect(main.getByRole("link", { name: "View team tasks" })).toHaveAttribute("href", "/dashboard");
      }

      for (const path of ["properties", "clients"]) {
        await page.goto("/" + path);
        await expect(main.getByRole("heading", { name: writer ? `No ${path} yet` : `No ${path} in your view` })).toBeVisible();
        await expect(main.getByRole("searchbox")).toHaveCount(0);
        await expect(onboard).toHaveCount(writer && path === "properties" ? 1 : 0);
        await fits();
      }

      await page.goto("/renewals?view=awaiting-tenant&sort=property&mode=rents");
      await expect(main.getByRole("heading", { name: "No matching renewals" })).toBeVisible();
      await expect(onboard).toHaveCount(0);
      await main.getByRole("link", { name: "Show all renewals" }).click();
      await expect(page).toHaveURL(/\/renewals\?sort=property&mode=rents$/);
      await expect(main.getByRole("heading", { name: writer ? "No tenancies on file" : "No renewals due" })).toBeVisible();
      await expect(onboard).toHaveCount(writer ? 1 : 0);
      await fits();

      await page.goto("/payments?status=problem");
      await expect(main.getByRole("heading", { name: "No late or bounced payments" })).toBeVisible();
      await main.getByRole("link", { name: "Show all payments" }).click();
      await expect(main.getByRole("heading", { name: writer ? "No tenancies on file" : "No payments to display" })).toBeVisible();
      await expect(onboard).toHaveCount(writer ? 1 : 0);
      await expect(main.getByRole("link", { name: "View properties" })).toHaveCount(writer ? 0 : 1);
      await fits();
      await expectNoSeriousA11yViolations(page);
    } finally {
      await db.membership.updateMany({ where: { workspaceId: workspace.id }, data: { revokedAt: new Date() } });
      await db.workspace.update({ where: { id: workspace.id }, data: { archivedAt: new Date() } });
      await db.$disconnect();
    }
  });
}
