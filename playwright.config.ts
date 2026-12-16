import { defineConfig, devices } from "@playwright/test";
import { resolveE2eEnvironment } from "./e2e/fixtures/testEnvironment";

const ci = Boolean(process.env.CI);
const { databaseUrl, appBaseUrl } = resolveE2eEnvironment(process.env);
process.env.TEST_DATABASE_URL = databaseUrl;
process.env.DATABASE_URL = databaseUrl;
process.env.APP_BASE_URL = appBaseUrl;
process.env.APP_SECRET ??= "e2e-local-secret";
// Keep even a developer with live provider credentials on disposable adapters.
process.env.EMAIL_PROVIDER = "console";
process.env.WHATSAPP_PROVIDER = "console";
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_DIR = ".storage-e2e";
process.env.EXTRACTION_PROVIDER = "mock";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/fixtures/globalSetup.ts",
  fullyParallel: false,
  workers: 1,
  retries: ci ? 1 : 0,
  forbidOnly: ci,
  timeout: 45_000,
  expect: {
    timeout: 8_000,
    toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: 0.01 },
  },
  reporter: ci
    ? [["list"], ["github"], ["html", { outputFolder: "playwright-report", open: "never" }]]
    : [["line"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  outputDir: "test-results",
  use: {
    baseURL: appBaseUrl,
    locale: "en-AE",
    timezoneId: "Asia/Dubai",
    colorScheme: "light",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: process.env.E2E_WEB_SERVER_COMMAND ?? "corepack pnpm dev",
    url: `${appBaseUrl}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      TEST_DATABASE_URL: databaseUrl,
      APP_BASE_URL: appBaseUrl,
      PORT: new URL(appBaseUrl).port || "80",
      E2E: "1",
      TZ: "Asia/Dubai",
    },
  },
});
