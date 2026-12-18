import { expect, test, type Locator } from "@playwright/test";
import { authState } from "../fixtures/paths";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";

test.use({ storageState: authState.workspaceAdmin, viewport: { width: 320, height: 640 }, hasTouch: true });

async function focusRing(target: Locator) {
  await expect(target).toBeFocused();
  await expect.poll(() => target.evaluate((node) => {
    const style = getComputedStyle(node);
    return style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
  })).toBe(true);
}

test("mobile header controls are tap-sized and open panels inside the viewport", async ({ page }) => {
  await page.goto("/dashboard");
  const header = page.getByRole("banner");
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 640 });
    const targets = await header.getByRole("button").evaluateAll((els) => els.map((el) => {
      const { width, height } = el.getBoundingClientRect();
      return { name: el.getAttribute("aria-label") || el.textContent, width, height };
    }));
    expect(targets).toHaveLength(5);
    expect(targets.filter(({ width, height }) => width < 44 || height < 44)).toEqual([]);
    for (const name of ["Create new", "Notifications", "Account menu"]) {
      const trigger = header.getByRole("button", { name });
      await trigger.tap();
      const panel = header.getByRole(name === "Notifications" ? "region" : "menu", { name });
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
      expect(box.y + box.height).toBeLessThanOrEqual(640);
      if (width === 320) await expectNoSeriousA11yViolations(page);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
  }
});

test("keyboard menus support arrow keys, Home, End, Tab and focus return", async ({ page }) => {
  await page.goto("/dashboard");
  const trigger = page.getByRole("button", { name: "Create new" });
  await trigger.press("ArrowUp");
  const menu = page.getByRole("menu", { name: "Create new" });
  const first = menu.getByRole("menuitem").first();
  const last = menu.getByRole("menuitem").last();
  await focusRing(last);
  await page.keyboard.press("ArrowDown");
  await focusRing(first);
  await page.keyboard.press("End");
  await focusRing(last);
  await page.keyboard.press("Home");
  await focusRing(first);
  await page.keyboard.press("Shift+Tab");
  await focusRing(trigger);
  await expect(menu).toHaveCount(0);
  await trigger.press("ArrowDown");
  await focusRing(first);
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await focusRing(page.getByRole("button", { name: "Notifications" }));
});

test("short-screen search announces results, reveals the selection, and has a touch exit", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 330 });
  await page.goto("/dashboard");
  const trigger = page.getByRole("button", { name: "Search" });
  await trigger.tap();
  const dialog = page.getByRole("dialog", { name: "Search records" });
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS("font-size", "16px");
  await input.fill("Marina");
  await expect(dialog.getByRole("status")).toContainText(/\d+ results/);
  const last = dialog.getByRole("option").last();
  await input.press("ArrowUp");
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAttribute("aria-activedescendant", (await last.getAttribute("id"))!);
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await expectNoSeriousA11yViolations(page);
  await input.press("Tab");
  const close = dialog.getByRole("button", { name: "Close search" });
  await focusRing(close);
  await close.tap();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("a delayed search cannot restore a cleared selection or open a previous record", async ({ page }) => {
  await page.goto("/dashboard");
  const trigger = page.getByRole("button", { name: "Search" });
  await trigger.click();
  const input = page.getByRole("combobox");
  await input.fill("Marina");
  await expect(page.getByRole("option").first()).toBeVisible();
  let release!: () => void;
  const delay = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/dashboard", async (route) => {
    if (route.request().method() === "POST") await delay;
    await route.continue();
  });
  const request = page.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/dashboard"));
  try {
    await input.fill("Bay");
    await input.press("Enter");
    await expect(page).toHaveURL(/\/dashboard$/);
    await request;
    await input.fill("B");
    await expect(page.getByRole("option")).toHaveCount(0);
  } finally {
    release();
  }
  await (await request).response();
  await input.fill("No results for this example");
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("No matches");
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await input.press("Escape");
  await focusRing(trigger);
});

test("search opened from a menu retains a keyboard return point", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Create new" }).press("ArrowDown");
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await focusRing(page.getByRole("button", { name: "Search" }));
});

test("marking all notifications read returns focus to the bell", async ({ page }) => {
  let count = 1;
  await page.route("**/api/v1/notifications/unread-count", (route) => route.fulfill({ json: { count } }));
  await page.route("**/api/v1/notifications/read-all", (route) => {
    count = 0;
    return route.fulfill({ json: {} });
  });
  await page.goto("/dashboard");
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await bell.press("Enter");
  const panel = page.getByRole("region", { name: /Notifications, 1 unread/ });
  await expect(panel).toBeFocused();
  await panel.getByRole("button", { name: "Mark all read" }).press("Enter");
  await expect(panel).toHaveCount(0);
  await focusRing(bell);
  await expect(bell).toHaveAccessibleName("Notifications");
  await expect.poll(() => count).toBe(0);
});

test("More can collapse and reopen on a page inside that group", async ({ page }) => {
  await page.goto("/imports");
  await page.getByRole("button", { name: "Open navigation menu" }).tap();
  const drawer = page.getByRole("dialog", { name: "Navigation menu" });
  const toggle = drawer.getByRole("button", { name: "More" });
  const active = drawer.getByRole("link", { name: "Import tenancies" });
  await expect(active).toHaveAttribute("aria-current", "page");
  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(active).toBeHidden();
  await toggle.press("Enter");
  await expect(active).toBeVisible();
});
