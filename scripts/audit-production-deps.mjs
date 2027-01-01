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
const counts = report?.metadata?.vulnerabilities;
if (!report?.advisories || typeof report.advisories !== "object" ||
    !Number.isSafeInteger(counts?.high) || counts.high < 0 ||
    !Number.isSafeInteger(counts?.critical) || counts.critical < 0 ||
    result.error || ![0, 1].includes(result.status)) {
  console.error("Production dependency audit unavailable or returned an invalid response.");
  process.exit(1);
}

const blockers = Object.values(report.advisories).filter(
  (finding) => finding.severity === "high" || finding.severity === "critical",
);

for (const finding of blockers) {
  console.error(`${finding.severity}: ${finding.module_name} (${finding.github_advisory_id ?? finding.id})`);
}
console.log("Production advisory counts:", counts);
if (blockers.length || counts.high || counts.critical) process.exitCode = 1;
