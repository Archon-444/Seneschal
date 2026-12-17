import { expect, test, type Page } from "@playwright/test";
import { authState } from "../fixtures/paths";

test.use({ viewport: { width: 320, height: 844 } });

async function fitsPhone(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
}

test.describe("workspace administration", () => {
  test.use({ storageState: authState.workspaceAdmin });

  test("settings, member removal cancellation and assignment controls work by keyboard on a phone", async ({ page }) => {
    await page.goto("/settings#renewal-approval");
    await expect(page.getByRole("group", { name: "Owner sign-off" })).toBeVisible();
    await page.getByRole("checkbox", { name: "In-app alerts for Renewals" }).press("Tab");
    await expect(page.getByRole("combobox", { name: "Email frequency for Renewals" })).toBeFocused();
    await fitsPhone(page);

    await page.goto("/members");
    const remove = page.getByRole("button", { name: /Remove.*manager@example\.com/ });
    await expect(remove).toBeVisible();
    await fitsPhone(page);
    await remove.press("Enter");
    const dialog = page.getByRole("alertdialog", { name: "Remove member?" });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeFocused();
    await cancel.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(remove).toBeFocused();

    await page.getByRole("link", { name: "Assignments", exact: true }).press("Enter");
    await expect(page.getByRole("heading", { name: "Delegate assignments" })).toBeVisible();
    const agent = page.getByRole("combobox", { name: /^Agent for / }).first();
    await expect(agent).toBeVisible();
    await agent.press("Tab");
    await expect(page.getByRole("button", { name: /^Assign\s*to / }).first()).toBeFocused();
    await fitsPhone(page);
  });
});

test.describe("auditor", () => {
  test.use({ storageState: authState.auditor });

  test("personal settings remain available without workspace policy or membership controls", async ({ page }) => {
    await page.goto("/settings#notifications");
    await expect(page.getByRole("combobox", { name: "Email frequency for Renewals" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Owner sign-off" })).toHaveCount(0);
    for (const path of ["/members", "/members/assignments"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/dashboard$/);
    }
  });
});
