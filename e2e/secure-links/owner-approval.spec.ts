import { expect, test } from "@playwright/test";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test("owner signs the current offer and the operator sees the receipt on return", async ({ browser, baseURL }) => {
  const { awaitingTenantTenancyId } = await readManifest();
  const context = await browser.newContext({ baseURL, storageState: authState.workspaceAdmin });
  const page = await context.newPage();
  await page.goto(`/renewals/${awaitingTenantTenancyId}?view=terms`);
  await expect(page.getByText("Owner sign-off · v1 · Not requested")).toBeVisible();
  await page.getByRole("button", { name: "Request owner sign-off" }).click();
  await expect(page.getByText("Owner sign-off · v1 · Pending")).toBeVisible();
  const link = await page.locator("code").filter({ hasText: "/link/" }).innerText();
  const owner = await browser.newContext({ baseURL });
  const signedOut = await owner.newPage();
  await signedOut.goto(new URL(link).pathname);
  await signedOut.locator('button[value="APPROVED"]').click();
  await expect(signedOut.getByText("Your approval has been recorded.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Owner sign-off · v1 · Approved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request owner sign-off" })).toHaveCount(0);
  await owner.close();
  await context.close();
});
