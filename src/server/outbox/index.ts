import type { Prisma } from "@prisma/client";
import { prisma } from "../db";

// Outbox (T0.3 + H1): request handlers never execute side effects inline —
// they enqueue, the runner dispatches with retries. Workers claim rows
// atomically via SELECT … FOR UPDATE SKIP LOCKED. External delivery is
// at-least-once if a worker dies after the provider accepts a call.

export type OutboxTopic = "notification.send" | "risk.evaluate" | "payments.late_check" | "whatsapp.status";

type Db = Prisma.TransactionClient;

export interface EnqueueOptions {
  availableAt?: Date;
  /**
   * Provider-level idempotency key. Same key passed to the upstream provider
   * on send (Resend Idempotency-Key header, WhatsApp client message id), so a
   * crash between provider-accept and DB-flip-to-dispatched can't double-send.
   * Also dedupes enqueues via the unique (topic, idempotencyKey) constraint —
   * a second enqueue with the same key throws P2002 and is the caller's signal
   * that the row is already queued.
   */
  idempotencyKey?: string;
}

export async function enqueue(
  topic: OutboxTopic,
  payload: Record<string, unknown>,
  db: Db = prisma,
  options?: EnqueueOptions | Date,
) {
  // Back-compat: older callers passed a Date as the 4th argument.
  const opts: EnqueueOptions = options instanceof Date ? { availableAt: options } : options ?? {};
  return db.outbox.create({
    data: {
      topic,
      payload: payload as Prisma.InputJsonValue,
      availableAt: opts.availableAt ?? new Date(),
      idempotencyKey: opts.idempotencyKey ?? null,
    },
  });
}

/** Retrying the same payload cannot fix this rejection. */
export class PermanentOutboxError extends Error {}

const MAX_ATTEMPTS = 5;
const LEASE_MS = 60_000; // a worker has one minute to finish a row or the lease expires

// Keys removed from a retained Outbox.payload once the row reaches a terminal state
// (dispatched, or failed after MAX_ATTEMPTS). `body` carries a sensitive notification body —
// a reset URL that notify() deliberately keeps off the message row — so it must not persist at
// rest after the send is done or permanently dead. Stripped ONLY at terminal: a retry (status
// back to pending) still needs the body. A no-op for payloads that have no such key.
const TERMINAL_PAYLOAD_STRIP_KEYS = ["body", "expectedRecipientHash"] as const;

export function scrubTerminalPayload(payload: unknown): Prisma.InputJsonValue {
  if (payload == null || typeof payload !== "object" || Array.isArray(payload)) {
    return (payload ?? null) as Prisma.InputJsonValue;
  }
  const clone: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
  for (const k of TERMINAL_PAYLOAD_STRIP_KEYS) delete clone[k];
  return clone as Prisma.InputJsonValue;
}

export interface OutboxEntry {
  id: string;
  topic: string;
  payload: unknown;
  attempts: number;
  lockedUntil: Date | null;
  idempotencyKey: string | null;
}

export type OutboxHandler = (
  payload: Record<string, unknown>,
  ctx: { idempotencyKey: string | null },
) => Promise<void>;

/** Claim only the item about to run, including an expired lease left by a dead worker. */
async function claimNext(db: Db): Promise<OutboxEntry | undefined> {
  const rows = await db.$queryRaw<OutboxEntry[]>`
    WITH next_job AS (
      SELECT id FROM "Outbox"
       WHERE (status = 'pending' AND "availableAt" <= (clock_timestamp() AT TIME ZONE 'UTC'))
          OR (status = 'processing' AND "lockedUntil" <= (clock_timestamp() AT TIME ZONE 'UTC'))
       ORDER BY "availableAt", id
       LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE "Outbox" AS job
       SET status = 'processing',
           "lockedUntil" = (clock_timestamp() AT TIME ZONE 'UTC') + ${LEASE_MS} * interval '1 millisecond'
      FROM next_job
     WHERE job.id = next_job.id
    RETURNING job.id, job.topic, job.payload, job.attempts, job."lockedUntil", job."idempotencyKey"
  `;
  return rows[0];
}

/** Keep long handlers covered without reviving a lease that already expired. */
function holdLease(entry: OutboxEntry, db: Db) {
  let lockedUntil = entry.lockedUntil;
  let active = true;
  let renewal: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (!active || renewal) return;
    renewal = db.$queryRaw<{ lockedUntil: Date }[]>`
      UPDATE "Outbox"
         SET "lockedUntil" = (clock_timestamp() AT TIME ZONE 'UTC') + ${LEASE_MS} * interval '1 millisecond'
       WHERE id = ${entry.id} AND status = 'processing' AND "lockedUntil" = (to_timestamp(${lockedUntil?.getTime() ?? 0} / 1000.0) AT TIME ZONE 'UTC')
         AND "lockedUntil" > (clock_timestamp() AT TIME ZONE 'UTC')
      RETURNING "lockedUntil"
    `.then(([row]) => {
      if (row) lockedUntil = row.lockedUntil;
      else active = false;
    }).catch(() => {
      // Retry renewal if there's still time. Finalization is fenced below.
      console.error(`[outbox] lease renewal unavailable for ${entry.id}`);
    }).finally(() => { renewal = undefined; });
  }, LEASE_MS / 3);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await renewal;
    return { id: entry.id, status: "processing", lockedUntil };
  };
}

/** Dispatch up to batchSize due entries, claiming only as work starts. */
export async function dispatchPending(
  handlers: Record<string, OutboxHandler>,
  batchSize = 20,
  db = prisma,
  stopAt = Number.POSITIVE_INFINITY,
): Promise<number> {
  let processed = 0;
  for (let i = 0; i < batchSize && Date.now() < stopAt; i++) {
    const entry = await claimNext(db);
    if (!entry) break;
    const stopRenewing = holdLease(entry, db);
    const handler = handlers[entry.topic];
    try {
      if (!handler) throw new Error(`No handler for topic ${entry.topic}`);
      await handler(entry.payload as Record<string, unknown>, { idempotencyKey: entry.idempotencyKey });
      await db.outbox.updateMany({
        where: await stopRenewing(),
        // Terminal success: scrub any transient secret from the retained payload.
        data: { status: "dispatched", attempts: { increment: 1 }, lockedUntil: null, payload: scrubTerminalPayload(entry.payload) },
      });
    } catch (err) {
      const attempts = entry.attempts + 1;
      const failed = err instanceof PermanentOutboxError || attempts >= MAX_ATTEMPTS;
      const payload = entry.payload as Record<string, unknown>;
      const lease = await stopRenewing();
      await db.$transaction(async (tx) => {
        const result = await tx.outbox.updateMany({
          where: lease,
          data: {
            status: failed ? "failed" : "pending",
            attempts,
            lockedUntil: null,
            ...(failed
              ? { payload: scrubTerminalPayload(payload) }
              : { availableAt: new Date(Date.now() + 60_000 * 2 ** (attempts - 1)) }),
          },
        });
        if (result.count && failed && entry.topic === "notification.send" && typeof payload.messageId === "string") {
          // Keep retries eligible and the digest fallback inactive until the job really ends.
          await tx.notificationMessage.updateMany({
            where: { id: payload.messageId, status: "QUEUED" },
            data: { status: "FAILED" },
          });
        }
      });
      // Provider errors can echo recipient addresses and live links.
      const reason = entry.topic !== "notification.send" || err instanceof PermanentOutboxError ? err : "temporary delivery error";
      console.error(`[outbox] ${entry.topic} ${entry.id} attempt ${attempts} failed:`, reason);
    }
    processed++;
  }
  return processed;
}
