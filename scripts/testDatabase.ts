const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const defaultDatabaseUrl = "postgresql://seneschal:seneschal@localhost:5432/seneschal_test";

export function resolveTestDatabase(
  env: Readonly<Record<string, string | undefined>>,
  label = "Vitest",
): string {
  const databaseUrl = env.TEST_DATABASE_URL ?? defaultDatabaseUrl;
  let db: URL;
  try {
    db = new URL(databaseUrl);
  } catch {
    // The supplied string may contain credentials.
    throw new Error(`${label}: invalid TEST_DATABASE_URL.`);
  }
  if (
    !["postgres:", "postgresql:"].includes(db.protocol) ||
    !loopbackHosts.has(db.hostname) ||
    db.pathname !== "/seneschal_test" ||
    db.search || db.hash ||
    // pg connection parameters cannot be overridden by a DSN query.
    databaseUrl.includes("?") || databaseUrl.includes("#")
  ) {
    throw new Error(`${label}: TEST_DATABASE_URL must target the local disposable seneschal_test database, without options.`);
  }
  if (env.DATABASE_URL !== undefined && env.DATABASE_URL !== databaseUrl) {
    throw new Error(`${label}: DATABASE_URL differs from TEST_DATABASE_URL. Unset DATABASE_URL or set both to the same local test URL.`);
  }
  return databaseUrl;
}

// One statement acquires the fixture table locks consistently; do not leave
// the harness holding a partial series of truncation locks between statements.
export const resetFixtureDatabaseSql = `
  DO $$ DECLARE tables TEXT;
  BEGIN
    SELECT string_agg(format('%I.%I', schemaname, tablename), ', ' ORDER BY tablename)
      INTO tables FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> '_prisma_migrations';
    IF tables IS NOT NULL THEN EXECUTE 'TRUNCATE TABLE ' || tables || ' CASCADE'; END IF;
  END $$;
`;
