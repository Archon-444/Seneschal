import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { readManifest } from "../fixtures/manifest";
import { authState } from "../fixtures/paths";
import { resolveE2eEnvironment } from "../fixtures/testEnvironment";
import { todayInDubai } from "../../src/server/calculators/dates";

const { databaseUrl, appBaseUrl } = resolveE2eEnvironment(process.env);
const task = process.env.STUDY_TASK;
const check = task === "check";

test.beforeAll(async () => {
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const { workspaceId, pendingEvidenceTenancyId: bay, awaitingTenantTenancyId: marina } = await readManifest();
    const lease = await db.tenancy.findUniqueOrThrow({ where: { id: marina } });
    if (!lease.tenantContactId) throw new Error("Missing sample tenant");
    const unit = await db.tenancy.findUniqueOrThrow({ where: { id: bay } });
    // Remove answer cues from test seed names. Keep the scenario identical
    // across both builds, including the unrelated lease in the tenant portal.
    await db.$transaction([
      db.workspace.update({ where: { id: workspaceId }, data: { name: "Al Noor Properties" } }),
      db.user.updateMany({ where: { email: "operator@example.com" }, data: { name: "Al Noor Properties" } }),
      db.user.updateMany({ where: { email: "tenant-e2e@example.com" }, data: { name: "Ricardo Fernandes" } }),
      db.tenancy.updateMany({
        where: { workspaceId, tenantContactId: lease.tenantContactId, id: { notIn: [bay, marina] } },
        data: { tenantContactId: null },
      }),
      db.property.update({ where: { id: unit.propertyId }, data: { building: "Bay View", unitNo: "805", community: "Business Bay" } }),
      db.property.update({ where: { id: lease.propertyId }, data: { building: "Marina Court", unitNo: "1204" } }),
      db.tenancy.update({ where: { id: bay }, data: { ejariNo: "2026-385027" } }),
      db.tenancy.update({ where: { id: marina }, data: { ejariNo: "2026-480312" } }),
      ...[1, 2, 3, 4].map((seq) => db.paymentItem.updateMany({
        where: { workspaceId, tenancyId: bay, seq },
        data: {
          chequeNo: `47502${seq}`,
          ...(seq === 4 ? { status: "DEPOSITED" as const, dueDate: new Date(todayInDubai().getTime() - 2 * 86_400_000) } : {}),
        },
      })),
    ]);
  } finally {
    await db.$disconnect();
  }
});

async function localPage(browser: Browser, storageState?: string) {
  const page = await browser.newPage({ storageState });
  await page.context().route("**/*", (route) =>
    new URL(route.request().url()).origin === appBaseUrl ? route.continue() : route.abort());
  return page;
}

async function prepareOwner(browser: Browser, tenancyId: string) {
  // Issue the sample in a separate context. Never give an owner the operator session.
  const operator = await localPage(browser, authState.workspaceAdmin);
  try {
    await operator.goto(`/renewals/${tenancyId}?view=terms`);
    await operator.getByRole("button", { name: "Request owner sign-off" }).click();
    const url = new URL(await operator.locator("code").filter({ hasText: "/link/" }).innerText());
    const lang = process.env.STUDY_LANG === "ar" ? "ar" : process.env.STUDY_LANG === "both" ? "both" : "en";
    return `${url.pathname}?lang=${lang}`;
  } finally {
    await operator.context().close();
  }
}

async function prepare(browser: Browser, name: string): Promise<Page> {
  const { awaitingTenantTenancyId } = await readManifest();
  const path = name === "owner" ? await prepareOwner(browser, awaitingTenantTenancyId)
    : name === "tenant" ? "/portal" : name === "setup" ? "/onboarding/new" : "/renewals?view=awaiting-evidence";
  const page = await localPage(browser, name === "owner" ? undefined : name === "tenant" ? authState.tenant : authState.workspaceAdmin);
  await page.goto(path);
  if (name === "owner") await expect(page.locator('button[value="APPROVED"]')).toBeEnabled();
  else if (name === "setup") await expect(page.locator('select[name="propertyId"]')).toBeVisible();
  else await expect(page.getByText(/Bay View/).first()).toBeVisible();
  return page;
}

for (const name of ["setup", "renewal", "owner", "tenant"]) {
  if (!check && name !== task) continue;
  test(`${name} study starting screen`, async ({ browser }) => {
    const page = await prepare(browser, name);
    if (check) {
      await page.context().close();
      return;
    }
    test.setTimeout(0);
    console.log("Sample ready. Close the task tab when the participant finishes.");
    await page.waitForEvent("close", { timeout: 0 });
  });
}
