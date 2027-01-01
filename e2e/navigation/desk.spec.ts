import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";

test("Desk keeps mixed work and the assignment filter when expanding on mobile", async ({ browser, baseURL }) => {
  const { workspaceId, proofRequestId } = await readManifest();
  const db = new PrismaClient();
  const context = await browser.newContext({ baseURL, storageState: authState.workspaceAdmin, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const source = await db.proofRequest.findUniqueOrThrow({ where: { id: proofRequestId } });
  const deadlines = await db.deadline.createManyAndReturn({
    data: Array.from({ length: 12 }, (_, index) => ({
      workspaceId, kind: "CUSTOM" as const, dueAt: new Date("2020-01-01"),
      computedFrom: { rule: "manual", title: `Desk follow-up ${index}` },
    })),
  });
  const proof = await db.proofRequest.create({
    data: {
      workspaceId, scopeType: "WORKSPACE", title: "Desk evidence", status: "SUBMITTED",
      createdById: source.createdById, assignedContactId: source.assignedContactId, requiredEvidence: "Receipt",
    },
  });
  try {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /^Unassigned \d+/ }).click();
    const sheet = page.getByRole("region", { name: "Unassigned steps" });
    const review = sheet.getByRole("link", { name: "Review proof: Desk evidence", includeHidden: true });
    await expect(sheet.locator("li:visible")).toHaveCount(12);
    await expect(review).toBeHidden();
    await sheet.locator("summary").press("Enter");
    await expect(review).toBeVisible();
    await expect(sheet.getByText("Review desk follow-up 0", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/dashboard\?scope=unassigned/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await sheet.locator("summary").press("Enter");
    await expect(review).toBeHidden();
    await page.getByRole("link", { name: /^Mine \d+/ }).click();
    await expect(page.getByRole("region", { name: "On my desk" })).toBeVisible();
    await expect(page.getByText(/Desk evidence/)).toHaveCount(0);
  } finally {
    await db.deadline.deleteMany({ where: { workspaceId, id: { in: deadlines.map((item) => item.id) } } });
    await db.proofRequest.delete({ where: { id: proof.id } });
    await context.close();
    await db.$disconnect();
  }
});

test("read-only Desk never exposes assignment names or controls", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: authState.auditor });
  const page = await context.newPage();
  await page.goto("/dashboard?scope=mine");
  await expect(page.getByRole("heading", { name: "Desk", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Filter by follow-up assignment" })).toHaveCount(0);
  await expect(page.getByText(/^Follow-up ·/)).toHaveCount(0);
  await context.close();
});

test("a scoped Desk preview survives reload and works inline on a phone", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: authState.workspaceAdmin });
  const page = await context.newPage();
  await page.goto("/dashboard");
  const button = page.getByRole("button", { name: /^Preview / }).nth(1);
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/step=/);
  const panel = page.getByRole("region", { name: "Task preview" });
  const subject = await panel.getByRole("heading").innerText();
  await page.reload();
  await expect(panel.getByRole("heading")).toHaveText(subject);
  const task = button.locator("..").getByRole("link");
  const inline = page.getByRole("region", { name: `Preview for ${subject}` });
  for (const width of [430, 390, 320]) {
    await page.setViewportSize({ width, height: 810 });
    await expect(panel).toBeHidden();
    await expect(inline.getByRole("heading")).toHaveText(subject);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const link = (await task.boundingBox())!;
    const toggle = (await button.boundingBox())!;
    expect(link.height).toBeGreaterThanOrEqual(44);
    expect(toggle.width).toBeGreaterThanOrEqual(44);
    expect(toggle.height).toBeGreaterThanOrEqual(44);
    expect(link.x + link.width).toBeLessThan(toggle.x);
  }
  await task.focus();
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(inline.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button).toBeFocused();
  await button.press("Enter");
  await expect(page).not.toHaveURL(/step=/);
  await expect(button).toBeFocused();
  await expect(inline).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await context.close();
});

test("the Desk lands on the relevant review and returns to the same unit", async ({ browser, baseURL }) => {
  const { readyToCompleteTenancyId } = await readManifest();
  const context = await browser.newContext({ baseURL, storageState: authState.workspaceAdmin });
  const page = await context.newPage();
  await page.goto("/dashboard?scope=unassigned");
  const task = page.locator(`li:has(a[href^="/renewals/${readyToCompleteTenancyId}?"])`);
  await task.getByRole("button", { name: /^Preview / }).click();
  const panel = page.getByRole("region", { name: "Task preview" });
  const property = await panel.getByRole("link", { name: "Property file" }).getAttribute("href");
  await panel.getByRole("link", { name: "Create successor tenancy" }).click();
  await expect(page).toHaveURL(`/renewals/${readyToCompleteTenancyId}?view=terms#active-task`);
  const review = page.getByRole("region", { name: "Renewal review" });
  await expect(review).toContainText("AED 4,000 more per year");
  await expect(review).toContainText("Frozen ceiling estimate");
  await expect(page.getByRole("link", { name: /Property file$/ })).toHaveAttribute("href", property!);
  await page.goBack();
  await expect(page).toHaveURL(/scope=unassigned&step=/);
  await expect(task.getByRole("button")).toHaveAttribute("aria-pressed", "true");
  await context.close();
});
