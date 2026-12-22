import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { expectNoSeriousA11yViolations } from "../fixtures/a11y";
import { resetAndSeedE2E } from "../fixtures/globalSetup";
import { readManifest } from "../fixtures/manifest";
import { checkDecisionLayout } from "./decision-layout";

test("a tenant can review terms, ask by keyboard and counter with fils", async ({ page, baseURL }) => {
  const origin = baseURL ?? "http://127.0.0.1:3000";
  await resetAndSeedE2E(origin);
  const db = new PrismaClient();
  try {
    const { workspaceId, awaitingTenantTenancyId: tenancyId } = await readManifest();
    const offer = await db.offer.findFirstOrThrow({
      where: { workspaceId, tenancyId, status: "SENT", party: "LANDLORD" }, select: { id: true },
    });
    const message = await db.notificationMessage.findFirstOrThrow({
      where: { workspaceId, relatedType: "OFFER", relatedId: offer.id, templateCode: "renewal_offer_v1", status: "QUEUED" },
      select: { id: true },
    });
    const job = await db.outbox.findFirstOrThrow({ where: { idempotencyKey: `notification.send:${message.id}` } });
    const path = (job.payload as { body: string }).body.match(/\/link\/[A-Za-z0-9_-]+/)?.[0];
    if (!path) throw new Error("Missing local tenant proposal");
    const uses = async () => (await db.secureLink.findFirstOrThrow({
      where: { workspaceId, scopeId: offer.id, purpose: "TENANT_OFFER" }, select: { useCount: true },
    })).useCount;

    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(path);
    await expect(page.getByText("Proposed annual rent", { exact: true })).toBeVisible();
    await expect(page.getByText("4 cheques", { exact: true })).toBeVisible();
    await expect(page.getByText("4 شيكات", { exact: true })).toBeVisible();
    await expect(page.getByText(/review official sources before you answer/)).toBeVisible();
    await checkDecisionLayout(page);
    const accept = page.getByRole("button", { name: /Accept offer/ });
    await expect(accept).toBeEnabled();
    await accept.press("Enter");
    await expect(page.getByRole("heading", { name: /Accept offer/ })).toBeFocused();
    const confirmation = page.getByRole("form", { name: /Accept offer/ });
    await expect(confirmation).toContainText("4 cheques");
    await expect(confirmation).toContainText("4 شيكات");
    // This version has no agreed start. The projected date needs its
    // qualification at the final decision, even when the review is offscreen.
    await expect(confirmation.getByText("Expected start based on the current tenancy end date.")).toBeVisible();
    await expect(confirmation.getByText("تاريخ البدء المتوقع بناءً على تاريخ انتهاء عقد الإيجار الحالي.")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("checkbox", { name: /WhatsApp/ })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: /Confirm acceptance/ })).toBeFocused();
    await checkDecisionLayout(page);
    await page.getByRole("button", { name: /Back/ }).press("Enter");
    await expect(accept).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: /Propose other terms/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: /Propose other terms/ })).toBeFocused();
    await page.keyboard.press("Tab");
    const rent = page.getByRole("spinbutton", { name: /Your proposed annual rent/ });
    await expect(rent).toBeFocused();
    await expect(rent).toHaveAttribute("inputmode", "decimal");
    await rent.fill("82000.555");
    await page.getByLabel(/Payment schedule/).fill("3 cheques");
    expect(await rent.evaluate((field) => (field as HTMLInputElement).validity.stepMismatch)).toBe(true);
    // Bypass native validation once. The server must not round the proposal
    // or consume a link use, even when the browser accepts the wrong precision.
    await page.getByRole("form").evaluate((form) => {
      const element = form as HTMLFormElement;
      element.noValidate = true;
      element.requestSubmit();
      element.noValidate = false;
    });
    await expect(rent).toHaveAttribute("aria-invalid", "true");
    await expect(rent).toBeFocused();
    await expect(rent).toHaveAccessibleDescription(/up to two decimal places/);
    expect(await uses()).toBe(0);
    await rent.fill("82000.50");
    await expect(rent).not.toHaveAttribute("aria-invalid", "true");
    expect(await rent.evaluate((field) => (field as HTMLInputElement).validity.valid)).toBe(true);
    await checkDecisionLayout(page);
    await page.getByRole("button", { name: /Back/ }).press("Enter");
    expect(await uses()).toBe(0);

    await page.getByRole("link", { name: "العربية" }).click();
    await expect(page.getByText("4 شيكات", { exact: true })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/cheques?/i);
    const ask = page.getByRole("button", { name: "طرح سؤال" });
    await expect(ask).toBeEnabled();
    await ask.press("Enter");
    await expect(page.getByRole("heading", { name: "طرح سؤال" })).toBeFocused();
    await page.keyboard.press("Tab");
    const question = page.getByRole("textbox", { name: "سؤالك" });
    await expect(question).toBeFocused();
    await question.fill("   ");
    await page.getByRole("button", { name: "إرسال السؤال" }).press("Enter");
    await expect(question).toHaveAttribute("aria-invalid", "true");
    await expect(question).toBeFocused();
    await expect(question).toHaveAccessibleDescription("اكتب سؤالك قبل الإرسال.");
    expect(await uses()).toBe(0);
    await question.fill("هل يمكن دفع الإيجار على أربع دفعات؟");
    await expect(question).toHaveCSS("direction", "rtl");
    await expect(question).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("form").getByRole("alert")).toHaveCount(0);
    await checkDecisionLayout(page);
    await expectNoSeriousA11yViolations(page);

    // An interrupted response does not establish whether a decision was saved.
    // Hold the first request, then drop it before it reaches this sample link.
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
    const send = page.getByRole("button", { name: "إرسال السؤال" });
    const form = page.getByRole("form");
    const consent = form.getByRole("checkbox");
    await consent.check();
    try {
      await send.press("Enter");
      await expect(form.getByRole("status")).toContainText("بانتظار التأكيد");
      await expect(question).not.toBeEditable();
      await expect(form.getByRole("button", { name: "جارٍ الإرسال…" })).toBeDisabled();
      await expect(form.getByRole("button", { name: "رجوع" })).toBeDisabled();
      await page.keyboard.press("Enter");
      await expect.poll(() => posts).toBe(1);
    } finally {
      release();
    }
    const alert = form.getByRole("alert");
    await expect(alert).toBeFocused();
    await expect(alert).toContainText("تحقّق من ذلك مع مكتب الإدارة قبل إرسال ردّ آخر");
    await expect(send).toHaveAccessibleDescription(/مكتب الإدارة/);
    await expect(question).toHaveValue("هل يمكن دفع الإيجار على أربع دفعات؟");
    await expect(question).toBeEditable();
    await expect(consent).toBeChecked();
    await consent.uncheck();
    await checkDecisionLayout(page);
    expect(await uses()).toBe(0);
    expect(posts).toBe(1);
    await send.press("Enter");
    await expect(page.getByRole("heading", { name: "تم إرسال سؤالك إلى مكتب الإدارة." })).toBeFocused();
    await expect(page.getByText("هل يمكن دفع الإيجار على أربع دفعات؟")).toBeVisible();
    await checkDecisionLayout(page);
    expect(posts).toBe(2);
    expect(await uses()).toBe(1);
    expect(await db.offer.count({ where: { id: offer.id, status: "SENT" } })).toBe(1);

    await page.reload();
    await page.getByRole("button", { name: "اقتراح شروط أخرى" }).click();
    const arabicRent = page.getByRole("spinbutton");
    await expect(arabicRent).toHaveCSS("direction", "ltr");
    await arabicRent.fill("82000.55");
    await page.getByLabel("جدول الدفع").fill("ثلاثة شيكات");
    await page.getByRole("button", { name: "إرسال شروطي" }).press("Enter");
    await expect(page.getByRole("heading", { name: "تم إرسال الشروط التي اقترحتها وتسجيلها." })).toBeFocused();
    await expect(page.getByText("82,000.55 درهم")).toBeVisible();
    expect(await uses()).toBe(2);
    expect(await db.offer.count({ where: { workspaceId, tenancyId, party: "TENANT", annualRent: 82000.55 } })).toBe(1);
  } finally {
    await db.$disconnect();
    await resetAndSeedE2E(origin);
  }
});
