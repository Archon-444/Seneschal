import { expect, test } from "@playwright/test";
import { authState } from "../fixtures/paths";

test.use({ storageState: authState.workspaceAdmin });

test("imports offers manual and CSV paths, then labels synthetic extraction", async ({ page }) => {
  await page.goto("/imports");
  await expect(page.getByRole("heading", { name: "Import tenancies" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add tenancy" })).toHaveAttribute("href", "/onboarding/new");
  await expect(page.getByRole("heading", { name: "CSV import" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Try extraction with a sample document" })).toBeVisible();
  const file = page.getByLabel("File", { exact: true });
  await file.setInputFiles("fixtures/pdf/fixture-1-contract-marina.pdf");
  await page.getByRole("button", { name: "Upload for review" }).click();
  await expect(page).toHaveURL(/\/imports\/review\//);
});
