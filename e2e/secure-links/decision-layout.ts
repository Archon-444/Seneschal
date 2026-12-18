import { expect, type Page } from "@playwright/test";

/** Check the full page and the language and decision controls. End at the
 * narrowest width so keyboard and submission checks run there too. */
export async function checkDecisionLayout(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  for (const width of [430, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const tooSmall = await page.locator("nav a, main button, main label:has(input[type=checkbox])").evaluateAll((targets) =>
      targets.filter((target) => {
        const box = target.getBoundingClientRect();
        return box.width < 44 || box.height < 44;
      }).map((target) => target.textContent),
    );
    expect(tooSmall, `Decision controls at ${width}px`).toEqual([]);
  }
}
