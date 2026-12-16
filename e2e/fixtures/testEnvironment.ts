import { resolveTestDatabase } from "../../scripts/testDatabase";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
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
  const databaseUrl = resolveTestDatabase(env, "E2E");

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
