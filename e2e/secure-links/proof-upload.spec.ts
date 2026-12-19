import { expect, test } from "@playwright/test";
import { readManifest } from "../fixtures/manifest";
import { MAX_FILES_PER_REQUEST } from "../../src/lib/uploadLimits";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";

// Runs before the upload test below, which uses up the same link.
test("proof link is bilingual by default and fully right-to-left in Arabic", async ({ page }) => {
  const manifest = await readManifest();
  await page.goto(manifest.links.validProof);
  await expect(page.getByRole("heading", { name: "E2E proof of delivery" })).toBeVisible();
  await expect(page.getByLabel("Photo or document")).toBeVisible();
  await expect(page.getByText("صورة أو مستند")).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  await page.getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(/lang=ar/);
  await expect(page.locator('div[lang="ar"][dir="rtl"]').first()).toBeVisible();
  const files = page.getByLabel("صورة أو مستند");
  const upload = page.getByRole("button", { name: "إرسال الإثبات" });
  await expect(files).toBeEnabled();
  await files.setInputFiles(Array.from({ length: MAX_FILES_PER_REQUEST + 1 }, (_, i) => ({
    name: `receipt-${i}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4"),
  })));
  await expect(files).toHaveAttribute("aria-invalid", "true");
  await expect(files).toHaveAccessibleDescription(/كحد أقصى في كل مرة/);
  await expect(upload).toBeDisabled();
  await files.setInputFiles([]);
  await expect(upload).toBeEnabled();
  await expect(page.locator("form").getByRole("alert")).toHaveCount(0);
  await expect(page.getByText("Photo or document")).toHaveCount(0);
  await expectNoSeriousA11yViolations(page);
});

test("valid proof link records a user-visible receipt without exposing its token", async ({ page }) => {
  const manifest = await readManifest();
  await page.goto(manifest.links.validProof);
  await expect(page.getByRole("heading", { name: "E2E proof of delivery" })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  const files = page.getByLabel("Photo or document");
  const note = page.getByLabel("Note (optional)");
  const submit = page.getByRole("button", { name: "Submit proof" });
  await expect(files).toBeEnabled();
  await files.setInputFiles({
    name: "delivery-receipt.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 E2E proof fixture"),
  });
  await note.fill("Received by the concierge desk");
  let posts = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/link/**", async (route) => {
    if (route.request().method() === "POST" && ++posts === 1) {
      await hold;
      return route.abort("failed");
    }
    await route.continue();
  });
  try {
    await submit.press("Enter");
    await expect(page.locator("form").getByRole("status")).toContainText("Keep this page open");
    await expect(page.getByRole("button", { name: /Uploading/ })).toBeDisabled();
    await expect(files).toBeDisabled();
    await expect(note).not.toBeEditable();
    await page.keyboard.press("Enter");
    await expect.poll(() => posts).toBe(1);
  } finally {
    release();
  }
  const error = page.locator("form").getByRole("alert");
  await expect(error).toBeFocused();
  await expect(error).toContainText("Check with the person who requested the files");
  await expect(error).toContainText("تعذّر تأكيد رفع الملفات");
  await expect(files).toHaveValue(/delivery-receipt\.pdf$/);
  await expect(note).toHaveValue("Received by the concierge desk");
  await expect(submit).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(posts).toBe(1);
  // The interrupted POST was blocked before it reached the sample service.
  await submit.press("Enter");
  await expect(page.getByRole("heading", { name: /file was received and recorded/i })).toBeFocused();
  expect(posts).toBe(2);
  await expect(page.getByText("delivery-receipt.pdf")).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain("e2e-valid-proof-token-release-gate");
});

test("expired, exhausted, and stale links fail with the same calm message", async ({ page }) => {
  const manifest = await readManifest();
  for (const href of [manifest.links.expiredProof, manifest.links.exhaustedProof, manifest.links.staleOffer]) {
    await page.goto(href);
    await expect(page.getByRole("heading", { name: "This link is no longer available" })).toBeVisible();
    await expect(page.getByText(/expired, been used already, or been withdrawn/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit proof" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  }
});
