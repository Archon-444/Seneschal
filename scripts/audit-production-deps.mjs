import { spawnSync } from "node:child_process";

const result = spawnSync("pnpm", ["audit", "--prod", "--json"], {
  encoding: "utf8",
  timeout: 45_000,
  maxBuffer: 4 * 1024 * 1024,
});
let report;
try {
  report = JSON.parse(result.stdout ?? "");
} catch {
  // pnpm may exit 1 for findings. A missing/unreadable report is not a pass.
}
if (!report?.advisories || !report.metadata?.vulnerabilities ||
    result.error || ![0, 1].includes(result.status)) {
  console.error("Production dependency audit unavailable or returned an invalid response.");
  process.exit(1);
}

const exceptionUntil = Date.parse("2027-02-01T00:00:00Z");
const reviewedPath = ".>@prisma/client>prisma>@prisma/config>deepmerge-ts";
const blockers = Object.values(report.advisories).filter((finding) => {
  if (!["high", "critical"].includes(finding.severity)) return false;
  // Temporary exception for the reviewed version and Prisma-only tooling path.
  const reviewed = Date.now() < exceptionUntil &&
    finding.severity === "high" &&
    finding.github_advisory_id === "GHSA-ggr8-5vv4-36mx" &&
    finding.module_name === "deepmerge-ts" &&
    finding.findings?.length > 0 &&
    finding.findings.every((f) => f.version === "7.1.5" && f.paths?.length > 0 &&
      f.paths.every((path) => path === reviewedPath));
  if (reviewed) console.warn("Review exception: GHSA-ggr8-5vv4-36mx via Prisma tooling, expires 2027-02-01 UTC.");
  return !reviewed;
});

for (const finding of blockers) {
  console.error(`${finding.severity}: ${finding.module_name} (${finding.github_advisory_id ?? finding.id})`);
}
console.log("Production advisory counts:", report.metadata.vulnerabilities);
if (blockers.length) process.exitCode = 1;
