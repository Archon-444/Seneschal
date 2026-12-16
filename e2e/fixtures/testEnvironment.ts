const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const defaultDatabaseUrl = "postgresql://seneschal:seneschal@localhost:5432/seneschal_test";
const defaultAppUrl = "http://127.0.0.1:3000";

function parse(value: string, label: string): URL {
  try {
    return new URL(value);
  } catch {
    // Never print the supplied URL: it may carry credentials.
    throw new Error(`E2E: invalid ${label}.`);
  }
}

/** Resolve the exact datasource and local browser target before starting anything. */
export function resolveE2eEnvironment(env: Readonly<Record<string, string | undefined>>) {
  const databaseUrl = env.TEST_DATABASE_URL ?? defaultDatabaseUrl;
  const db = parse(databaseUrl, "TEST_DATABASE_URL");
  if (
    !["postgres:", "postgresql:"].includes(db.protocol) ||
    !loopbackHosts.has(db.hostname) ||
    db.pathname !== "/seneschal_test" ||
    db.search || db.hash
  ) {
    throw new Error("E2E: TEST_DATABASE_URL must target the local disposable seneschal_test database, without options.");
  }

  if (env.DATABASE_URL !== undefined && env.DATABASE_URL !== databaseUrl) {
    throw new Error("E2E: DATABASE_URL differs from TEST_DATABASE_URL. Unset DATABASE_URL or set both to the same local test URL.");
  }

  const app = parse(env.APP_BASE_URL ?? defaultAppUrl, "APP_BASE_URL");
  if (
    app.protocol !== "http:" ||
    !loopbackHosts.has(app.hostname) ||
    app.username || app.password ||
    app.pathname !== "/" ||
    app.search || app.hash
  ) {
    throw new Error("E2E: APP_BASE_URL must be a local HTTP origin.");
  }
  return { databaseUrl, appBaseUrl: app.origin };
}
