import { expect, test } from "@playwright/test";

test("an interrupted reset request keeps the form available for one deliberate retry", async ({ page }) => {
  await page.goto("/login/forgot");
  const email = page.getByLabel("Email address");
  const submit = page.getByRole("button", { name: "Send reset link" });
  const address = "recovery-test@example.invalid";
  await email.fill(address);

  let submissions = 0;
  await page.route("**/login/forgot", async (route) => {
    if (route.request().method() === "POST" && ++submissions === 1) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await submit.click();
  await expect(page.locator("#reset-request-error")).toContainText("couldn’t confirm your request");
  await expect(email).toHaveValue(address);
  await expect(submit).toBeEnabled();
  expect(submissions).toBe(1);

  await submit.click();
  await expect(page.locator("#reset-request-status")).toBeVisible();
  await expect(page.locator("#reset-request-error")).toHaveCount(0);
  expect(submissions).toBe(2);
});
