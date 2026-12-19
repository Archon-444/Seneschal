import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Deliberately outside the regular suite. Reuse its loopback checks, test
// database reset and fake providers. Never attach to an existing server.
const task = process.env.STUDY_TASK;
if (!task || !["setup", "renewal", "owner", "tenant", "check"].includes(task)) {
  throw new Error("Choose STUDY_TASK=setup, renewal, owner, tenant or check. See docs/ux-validation.md.");
}
const check = task === "check";
const port = new URL(process.env.APP_BASE_URL!).port || "80";
export default defineConfig({
  ...base,
  testMatch: "**/study/session.manual.ts",
  retries: 0,
  reporter: "list",
  use: {
    ...base.use,
    headless: check,
    screenshot: "off", trace: "off", video: "off",
    viewport: { width: 390, height: 844 },
  },
  webServer: {
    ...base.webServer,
    command: `pnpm start --hostname 127.0.0.1 --port ${port}`,
    url: `${process.env.APP_BASE_URL}/login`,
    reuseExistingServer: false,
  },
});
