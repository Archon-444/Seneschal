import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { extractionModeForWorkspace } from "@/server/config/extractionAvailability";
import { matchesDemoDocument } from "@/server/extraction/mock";

it("does not advertise mock in ordinary production or by default", () => {
  expect(extractionModeForWorkspace("a", { NODE_ENV: "production", EXTRACTION_PROVIDER: "mock", EXTRACTION_DEMO_FIXTURES: "true" })).toBe("disabled");
  expect(extractionModeForWorkspace("a", { NODE_ENV: "development", EXTRACTION_PROVIDER: "mock" })).toBe("disabled");
  expect(extractionModeForWorkspace("a", { NODE_ENV: "test" })).toBe("disabled");
});

it("enables mock only in an explicit development demo or test runtime", () => {
  expect(extractionModeForWorkspace("a", { NODE_ENV: "development", EXTRACTION_PROVIDER: "mock", EXTRACTION_DEMO_FIXTURES: "true" })).toBe("mock");
  expect(extractionModeForWorkspace("a", { NODE_ENV: "production", E2E: "1", EXTRACTION_PROVIDER: "mock" })).toBe("mock");
});

it("requires an approved exact workspace, enabled provider, and configured credential", () => {
  const env = { NODE_ENV: "production", EXTRACTION_PROVIDER: "gemini", GEMINI_API_KEY: "test-credential",
    EXTRACTION_EXTERNAL_ENABLED: "true", EXTRACTION_APPROVED_WORKSPACE_IDS: "alpha, bravo" } as const;
  expect(extractionModeForWorkspace("alpha", env)).toBe("gemini");
  expect(extractionModeForWorkspace("bravo", env)).toBe("gemini");
  expect(extractionModeForWorkspace("alp", env)).toBe("disabled");
  expect(extractionModeForWorkspace("alpha", { ...env, GEMINI_API_KEY: "" })).toBe("disabled");
  expect(extractionModeForWorkspace("alpha", { ...env, EXTRACTION_EXTERNAL_ENABLED: "false" })).toBe("disabled");
});

it("accepts only a shipped demo file with its original bytes", async () => {
  const file = "fixture-1-contract-marina.pdf";
  const bytes = await readFile(`fixtures/pdf/${file}`);
  expect(await matchesDemoDocument(file, bytes)).toBe(true);
  expect(await matchesDemoDocument(file, Buffer.from("different document"))).toBe(false);
});
