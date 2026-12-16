import { describe, expect, it } from "vitest";
import { resolveE2eEnvironment } from "../../e2e/fixtures/testEnvironment";

const local = "postgresql://runner:password@127.0.0.1:5432/seneschal_test";

describe("Playwright disposable environment", () => {
  it("uses a local default and accepts a matching explicit pair", () => {
    expect(resolveE2eEnvironment({}).databaseUrl).toMatch(/localhost:5432\/seneschal_test$/);
    expect(resolveE2eEnvironment({ DATABASE_URL: local, TEST_DATABASE_URL: local })).toEqual({
      databaseUrl: local,
      appBaseUrl: "http://127.0.0.1:3000",
    });
  });
  it("rejects a conflicting application database without printing credentials", () => {
    expect(() => resolveE2eEnvironment({
      DATABASE_URL: "postgresql://runner:do-not-log@database.example/seneschal",
      TEST_DATABASE_URL: local,
    })).toThrow(/^E2E: DATABASE_URL differs from TEST_DATABASE_URL\. Unset DATABASE_URL or set both to the same local test URL\.$/);
  });
  it.each([
    "postgresql://runner@database.example/seneschal_test",
    "postgresql://runner@localhost/seneschal",
    "postgresql://runner@localhost:5432/seneschal_test?schema=public",
  ])("rejects non-disposable targets or additional connection options", (databaseUrl) => {
    expect(() => resolveE2eEnvironment({ TEST_DATABASE_URL: databaseUrl })).toThrow(/local disposable/);
  });
  it("rejects a remote browser target", () => {
    expect(() => resolveE2eEnvironment({ APP_BASE_URL: "https://preview.example" })).toThrow(/local HTTP origin/);
  });
});

describe("shared destructive test database policy", () => {
  it("allows an explicit loopback database on a non-default port", async () => {
    const { resolveTestDatabase } = await import("../../scripts/testDatabase");
    expect(resolveTestDatabase({
      TEST_DATABASE_URL: "postgresql://tests@127.0.0.1:5544/seneschal_test",
    })).toBe("postgresql://tests@127.0.0.1:5544/seneschal_test");
  });

  it("refuses a non-test datasource for the Vitest harness", async () => {
    const { resolveTestDatabase } = await import("../../scripts/testDatabase");
    expect(() => resolveTestDatabase({ DATABASE_URL: "postgresql://localhost/other_db" }))
      .toThrow("Vitest: DATABASE_URL differs from TEST_DATABASE_URL.");
  });
});
