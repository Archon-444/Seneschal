import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    // Serial integration fixtures can be slow on contended runners. Let a DB
    // test finish before starting the next one, which resets the same fixture DB.
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      include: ["src/server/calculators/**"],
    },
  },
});
