import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { authState } from "../fixtures/paths";
import { readManifest } from "../fixtures/manifest";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";

test.use({ storageState: authState.workspaceAdmin });

// Generate pixels, then embed just that image. No text layer, recorded
// extraction or matching fixture filename is available to the app.
async function certificateImage() {
  const lines = [
    "EJARI - Tenancy Contract Registration Certificate",
    "Certificate No: 2033/784265",
    "Contract Start: 16/09/2033    Contract End: 15/09/2034",
    "Annual Rent: AED 92,000   Contract Value: AED 92,000",
    "Property: Crescent Tower, Unit 1604, Dubai Marina",
    "Landlord: SAMPLE ESTATES",
    "Tenant: ALAN KENT",
  ];
  const image = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="2100">
    <rect width="100%" height="100%" fill="white"/>
    ${lines.map((line, i) => `<text x="80" y="${240 + i * 95}" font-size="42" font-family="sans-serif">${line}</text>`).join("")}
  </svg>`)).png().toBuffer();
  return image;
}

async function scan() {
  const image = await certificateImage();
  const pdf = new PDFDocument({ size: [500, 700] });
  const chunks: Buffer[] = [];
  pdf.on("data", chunk => chunks.push(chunk));
  const done = new Promise<Buffer>(resolve => pdf.on("end", () => resolve(Buffer.concat(chunks))));
  pdf.image(image, 0, 0, { width: 500 });
  pdf.end();
  return done;
}

test("an image-only Ejari opens a real editable review before creating a tenancy", async ({ page }) => {
  const { workspaceId } = await readManifest();
  const db = new PrismaClient();
  const count = () => db.tenancy.count({ where: { workspaceId } });
  try {
    const before = await count();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/onboarding/new");
    await page.getByText("Scan an Ejari certificate", { exact: true }).click();
    const form = page.getByRole("form", { name: "Ejari scan" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await form.getByLabel(/Ejari certificate/).setInputFiles({ name: "photo-scan.pdf", mimeType: "application/pdf", buffer: await scan() });
    await form.getByRole("button", { name: "Scan Ejari" }).click();
    await expect(page).toHaveURL(/\/imports\/review\//, { timeout: 35000 });
    await expect(page.getByRole("heading", { name: "Review extracted tenancy" })).toBeVisible();
    await expect(page.locator('[name="ejariNo"]')).toHaveValue("2033/784265");
    await expect(page.locator('[name="annualRent"]')).toHaveValue("92000");
    await expect(page.locator('[name="startDate"]')).toHaveValue("2033-09-16");
    await expect(page.locator('[name="endDate"]')).toHaveValue("2034-09-15");
    await expect(page.locator('[name="community"]')).toHaveValue("Dubai Marina");
    await expect(page.locator('[name="unitNo"]')).toHaveValue("1604");
    await expect(page.locator('[name="tn_name"]')).toHaveValue("ALAN KENT");
    expect(await count()).toBe(before);
    await expectNoSeriousA11yViolations(page);
    await page.locator('[name="unitNo"]').fill("1604A");
    await page.getByRole("button", { name: "Confirm & create tenancy" }).click();
    await expect(page).toHaveURL(/\/properties\/[^/]+$/);
    expect(await count()).toBe(before + 1);
    expect(await db.tenancy.count({ where: { workspaceId, ejariNo: "2033/784265", property: { unitNo: "1604A" } } })).toBe(1);
  } finally {
    await db.$disconnect();
  }
});

test("an unreadable scan keeps its source and offers a manual path", async ({ page }) => {
  await page.goto("/imports");
  await page.getByText("Scan an Ejari certificate", { exact: true }).click();
  const form = page.getByRole("form", { name: "Ejari scan" });
  await form.getByLabel(/Ejari certificate/).setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 broken") });
  await form.getByRole("button", { name: "Scan Ejari" }).click();
  await expect(page.getByRole("heading", { name: /couldn’t read this certificate/ })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("link", { name: "Enter tenancy manually" })).toHaveAttribute("href", "/onboarding/new");
  await page.getByRole("link", { name: "Check original file" }).click();
  await expect(page.getByRole("button", { name: "Scan Ejari" })).toBeVisible();
});

test("a PNG can be scanned again from the vault without uploading a second file", async ({ page }) => {
  await page.goto("/imports");
  await page.getByText("Scan an Ejari certificate", { exact: true }).click();
  const form = page.getByRole("form", { name: "Ejari scan" });
  await form.getByLabel(/Ejari certificate/).setInputFiles({ name: "rental.png", mimeType: "image/png", buffer: await certificateImage() });
  await form.getByRole("button", { name: "Scan Ejari" }).click();
  const file = page.getByRole("link", { name: /rental.png/ });
  await expect(file).toBeVisible({ timeout: 20000 });
  const vault = await file.getAttribute("href");
  await page.getByRole("button", { name: "Reject extraction" }).click();
  await expect(page).toHaveURL(/\/imports$/);
  await page.goto(vault!);
  await page.getByRole("button", { name: "Scan Ejari" }).click();
  await expect(page.locator('[name="annualRent"]')).toHaveValue("92000", { timeout: 20000 });
  await expect(file).toHaveAttribute("href", vault!);
  await page.getByRole("button", { name: "Reject extraction" }).click();
  await expect(page).toHaveURL(/\/imports$/);
});
