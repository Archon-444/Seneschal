import { dispatchPending, type OutboxHandler } from "./index";
import { deliverNotification } from "../notify";
import { applyWhatsappEvents } from "../notify/whatsappEvents";
import { detectLatePayments } from "../services/payments";
import { sweepOverdueProofRequests } from "../services/proofs";
import { evaluateWorkspaceRisk } from "../services/risk";
import { runAlertLadders } from "../services/alerts";
import { sendUserDailyDigests, sendUserWeeklyDigests } from "../services/digests";
import { prisma } from "../db";

// In-process job runner (T0.3). Polls the outbox and runs daily jobs.
// Run with: pnpm worker

export const handlers: Record<string, OutboxHandler> = {
  "notification.send": deliverNotification,
  "risk.evaluate": async (payload) => {
    await evaluateWorkspaceRisk(payload.workspaceId as string);
  },
  "payments.late_check": async (payload) => {
    await detectLatePayments(payload.workspaceId as string | undefined);
  },
  "whatsapp.status": applyWhatsappEvents,
};

/**
 * Workspaces a daily sweep processes. ARCHIVED (terminal) workspaces are excluded — never touched
 * again. SUSPENDED workspaces are DELIBERATELY INCLUDED: a platform suspend pauses only the
 * interactive door (authz(), F-Admin §3.2 in authz.ts), not this background plane — so late-cheque,
 * proof, risk and deadline/evidence monitoring keep running through a temporary suspension and
 * nothing lapses silently while the customer's people are locked out. Adding `suspendedAt: null`
 * here would quietly reverse that decision; provisioning.test.ts's sweep test guards it.
 */
export function sweepableWorkspaces() {
  return prisma.workspace.findMany({ where: { archivedAt: null } });
}

const dailyStages = [
  ["late-payments", detectLatePayments],
  ["proofs", sweepOverdueProofRequests],
  ["risk", evaluateWorkspaceRisk],
  ["alerts", runAlertLadders],
  ["daily-digests", sendUserDailyDigests],
  ["weekly-digests", sendUserWeeklyDigests],
] as const;

/** Run all independent stages, reporting failures without starving other tenants. */
export async function runDailyJobs(): Promise<{ failures: number }> {
  let failures = 0;
  for (const ws of await sweepableWorkspaces()) {
    // Suspended workspace monitoring and digests stay active by policy.
    for (const [stage, run] of dailyStages) {
      try {
        await run(ws.id);
      } catch {
        failures++;
        // Adapters can throw sensitive data. Log only stable job identifiers.
        console.error("[daily-jobs] stage failed", { workspaceId: ws.id, stage });
      }
    }
  }
  return { failures };
}

/** Reserve time in the serverless invocation for the monitoring stages. */
export function drainScheduledOutbox() {
  return dispatchPending(handlers, 100, prisma, Date.now() + 25_000);
}

async function main() {
  console.log("[worker] outbox runner started");
  let lastDaily = 0;
  for (;;) {
    try {
      await dispatchPending(handlers);
      if (Date.now() - lastDaily > 60 * 60 * 1000) {
        const { failures } = await runDailyJobs();
        lastDaily = Date.now() - (failures ? 55 * 60 * 1000 : 0);
      }
    } catch (err) {
      console.error("[worker] loop error:", err);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

if (process.argv[1]?.endsWith("runner.ts")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
