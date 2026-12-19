import { expect, test } from "@playwright/test";
import { authState } from "../fixtures/paths";
import { readManifest } from "../fixtures/manifest";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";

test.use({ storageState: authState.workspaceAdmin, viewport: { width: 320, height: 844 }, contextOptions: { reducedMotion: "reduce" } });

test("an unavailable search can be retried without retyping or losing focus", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search records" });
  const input = dialog.getByRole("combobox");
  let requests = 0;
  await page.route("**/dashboard", (route) =>
    route.request().method() === "POST" && ++requests === 1 ? route.abort() : route.continue());
  await input.fill("Marina");
  await expect(dialog.getByRole("status")).toContainText("Search is unavailable");
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Retry search" }).press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Marina");
  await expect(dialog.getByRole("option").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Retry search" })).toHaveCount(0);
  expect(requests).toBe(2);
});

for (const mode of ["index", "CSV"] as const) {
  test(`an interrupted ${mode} save keeps the draft and offers a separate record check`, async ({ page }) => {
    const { workflowTenancyId } = await readManifest();
    const index = mode === "index";
    const path = index ? `/renewals/${workflowTenancyId}` : "/imports";
    await page.goto(path);
    const button = page.getByRole("button", { name: index ? "Save index figure" : "Upload CSV" });
    await expect(button).toBeEnabled();
    const field = page.getByLabel(index ? "Index average market rent (AED/yr)" : "CSV file");
    if (index) await field.fill("96000");
    else await field.setInputFiles({
      name: "current-leases.csv", mimeType: "text/csv",
      buffer: Buffer.from("community,building,unitNo,startDate,endDate,annualRent\r\nMarina,Tower,42,2027-01-01,2027-12-31,96000"),
    });

    let requests = 0;
    let release!: () => void;
    const delay = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**" + path, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      requests++;
      await delay;
      await route.abort();
    });
    const form = page.locator("form").filter({ has: field });
    try {
      await button.press("Enter");
      await expect(form.getByRole("status")).toHaveText("Waiting for confirmation…");
      await expect(form.locator('button[type="submit"]')).toBeDisabled();
      await expect(field).toBeDisabled();
      await form.evaluate((node) => (node as HTMLFormElement).requestSubmit());
      await expect.poll(() => requests).toBe(1);
    } finally {
      release();
    }
    const failure = form.getByRole("alert");
    await expect(failure).toBeFocused();
    await expect(failure).toContainText("We couldn’t confirm the save");
    await expect(field).toHaveValue(index ? "96000" : /current-leases\.csv$/);
    await expect(button).toBeEnabled();
    const check = failure.getByRole("link");
    await expect(check).toHaveAttribute("target", "_blank");
    expect(new URL((await check.getAttribute("href"))!, page.url()).pathname).toBe(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expectNoSeriousA11yViolations(page);
    expect(requests).toBe(1);
    if (!index) {
      await page.unroute("**" + path);
      await button.press("Enter");
      await expect(page.getByRole("button", { name: "Import 1 row" })).toBeVisible();
    }
  });
}

test("an interrupted property upload retains its file and links to this document list", async ({ page }) => {
  const { pendingEvidencePropertyId, pendingEvidenceTenancyId } = await readManifest();
  const path = "/properties/" + pendingEvidencePropertyId;
  const documents = `${path}?tab=documents&from=problem&tenancyId=${pendingEvidenceTenancyId}`;
  await page.goto(documents);
  const file = page.getByLabel(/^File/);
  const submit = page.getByRole("button", { name: "Upload", exact: true });
  await expect(submit).toBeEnabled();
  await file.setInputFiles({ name: "lease.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 sample") });
  await page.getByLabel("Kind").selectOption("CHEQUE_IMAGE");
  const sameProperty = (url: URL) => url.pathname === path;
  await page.route(sameProperty, (route) => route.request().method() === "POST" ? route.abort() : route.continue());
  await submit.press("Enter");
  const error = page.getByRole("alert").filter({ hasText: "confirm the upload" });
  await expect(error.getByRole("link")).toHaveAttribute("href", documents);
  await expect(file).toHaveValue(/lease\.pdf$/);
  await expect(page.getByLabel("Kind")).toHaveValue("CHEQUE_IMAGE");
  await expect(submit).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.unroute(sameProperty);
  await submit.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Document uploaded" })).toBeVisible();
  const receipt = page.getByRole("link", { name: "View uploaded document" });
  await expect(receipt).toHaveAttribute("href", /^\/vault\/[a-zA-Z0-9-]+$/);
  const saved = page.getByRole("link", { name: "lease.pdf", exact: true });
  await expect(saved).toBeVisible();
  await expect(saved).toHaveAttribute("href", (await receipt.getAttribute("href"))!);
  await expect(page).toHaveURL(documents);
  await expect(file).toHaveValue("");
  await page.reload();
  await expect(receipt).toHaveCount(0);
  await expect(saved).toBeVisible();
});

test("a vault receipt opens the saved file and cannot confirm it on a different record", async ({ page }) => {
  const { pendingEvidencePropertyId } = await readManifest();
  await page.goto("/vault");
  const file = page.getByLabel(/^File/);
  const upload = page.getByRole("button", { name: "Upload", exact: true });
  await expect(upload).toBeEnabled();
  const name = "workspace-check.pdf";
  await file.setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 workspace only") });
  await upload.click();
  const receipt = page.getByRole("link", { name: "View uploaded document" });
  await expect(receipt).toBeVisible();
  await expect(page).toHaveURL("/vault");
  const href = (await receipt.getAttribute("href"))!;
  await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  await receipt.press("Enter");
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  const id = href.split("/").at(-1)!;
  await page.goto(`/properties/${pendingEvidencePropertyId}?tab=documents&uploaded=${encodeURIComponent(id)}#document-saved`);
  await expect(page.getByRole("heading", { name: "Documents on file" })).toBeVisible();
  await expect(receipt).toHaveCount(0);
  await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
});
