import { expect, test } from "@playwright/test";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test("workspace approval policy applies to open cases and only administrators can change it", async ({ browser, baseURL }) => {
  const { readyToCompleteTenancyId } = await readManifest();
  const admin = await browser.newContext({ baseURL, storageState: authState.workspaceAdmin });
  const manager = await browser.newContext({ baseURL, storageState: authState.manager });
  const settings = await admin.newPage();
  const terms = await manager.newPage();
  const setPolicy = async (enabled: boolean) => {
    await settings.goto("/settings#renewal-approval");
    await settings.getByRole("radio", { name: enabled ? "Required for every renewal" : "Optional" }).check();
    await settings.getByRole("button", { name: "Save renewal policy" }).click();
    await expect(settings.getByText(`Saved. Owner sign-off is ${enabled ? "required" : "optional"}.`)).toBeVisible();
  };
  try {
    await terms.goto("/settings");
    await expect(terms.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await expect(terms.getByRole("button", { name: "Save renewal policy" })).toHaveCount(0);
    await setPolicy(true);
    const caseLink = `a[href^="/renewals/${readyToCompleteTenancyId}"]`;
    await terms.goto("/renewals?view=ready-to-complete");
    await expect(terms.locator(caseLink)).toHaveCount(0);
    await terms.goto("/dashboard");
    const entry = terms.locator(caseLink).filter({ hasText: "Review owner sign-off" });
    await expect(entry).toHaveCount(1);
    await entry.click();
    await expect(terms).toHaveURL(`/renewals/${readyToCompleteTenancyId}?view=terms#active-task`);
    await expect(terms.getByRole("link", { name: "Review owner sign-off" })).toBeVisible();
    await expect(terms.getByText(/Owner approval of the accepted version/)).toBeVisible();
    await expect(terms.getByRole("button", { name: "Create successor tenancy" })).toHaveCount(0);
    await terms.getByRole("button", { name: "Request owner sign-off" }).click();
    const link = await terms.locator("code").filter({ hasText: "/link/" }).innerText();
    const owner = await browser.newContext({ baseURL });
    const page = await owner.newPage();
    await page.goto(new URL(link).pathname);
    await page.locator('button[value="APPROVED"]').click();
    await page.getByRole("button", { name: /Confirm approval/ }).click();
    await expect(page.getByText("Your approval has been recorded.")).toBeVisible();
    await owner.close();
    await terms.reload();
    await expect(terms.getByRole("button", { name: "Create successor tenancy" })).toBeVisible();
    await terms.goto("/renewals?view=ready-to-complete");
    await expect(terms.locator(caseLink).first()).toBeVisible();
  } finally {
    await setPolicy(false);
    await manager.close();
    await admin.close();
  }
});
