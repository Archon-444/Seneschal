import { execSync } from "node:child_process";
import { resolveTestDatabase } from "../scripts/testDatabase";

// Apply migrations to the test database once per run.
export default function setup() {
  const url = resolveTestDatabase(process.env);
  execSync("npx prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
}
