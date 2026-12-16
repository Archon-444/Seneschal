import { NextRequest, NextResponse } from "next/server";
import { drainScheduledOutbox, runDailyJobs } from "@/server/outbox/runner";

// Cron-triggered job pass for serverless deployments (no resident worker):
// drains the outbox, then runs the daily jobs (late cheques, overdue proofs,
// risk re-evaluation, alert ladders). Vercel Cron calls this with
// "Authorization: Bearer ${CRON_SECRET}" when CRON_SECRET is set.

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let failures = 0;
  let dispatched = 0;
  const drain = async () => {
    try {
      dispatched += await drainScheduledOutbox();
    } catch {
      failures++;
      console.error("[daily-jobs] outbox drain failed");
    }
  };
  await drain();
  try {
    failures += (await runDailyJobs()).failures;
  } catch {
    failures++;
    console.error("[daily-jobs] workspace discovery failed");
  }
  // Drain again even on partial failure: other stages may have queued work.
  await drain();
  return NextResponse.json({ ok: failures === 0, dispatched, failures }, {
    status: failures === 0 ? 200 : 503,
  });
}
