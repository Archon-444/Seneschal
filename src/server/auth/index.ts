import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import {
  assertPasswordPolicy,
  generateToken,
  hashPassword,
  hashToken,
  PasswordPolicyError,
  verifyPassword,
} from "../crypto";
import { notify } from "../notify";
import { recordAudit } from "../audit";

// Email + password behind the same Session table the OTP door used.
// Swapping to OIDC later mints the same hashed session cookie; authorization
// stays membership + role. Secure links also support account-free tenant replies and owner sign-off.

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LOGIN_FAILURES = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const RESET_COOLDOWN_MS = 60 * 1000;

// Keep recovery available on the project's production alias during a custom
// domain outage. Only choose between trusted destinations, never echo a header.
const RECOVERY_ORIGIN = "https://seneschal-das5.vercel.app";

function passwordResetBase(requestOrigin?: string | null): string {
  const configured = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  if (
    process.env.VERCEL_ENV === "production" &&
    configured === "https://seneschal.ae" &&
    requestOrigin === RECOVERY_ORIGIN
  ) {
    return RECOVERY_ORIGIN;
  }
  return configured;
}

export const LOGIN_FAILED_MESSAGE = "Invalid email or password.";

let dummyHashPromise: Promise<string> | null = null;
function dummyPasswordHash(): Promise<string> {
  dummyHashPromise ??= hashPassword(`dummy-not-a-password:${process.env.APP_SECRET ?? "dev"}`);
  return dummyHashPromise;
}

async function spendOnPassword(plain: string, stored: string | null): Promise<boolean> {
  if (stored) return verifyPassword(plain, stored);
  await verifyPassword(plain, await dummyPasswordHash());
  return false;
}

export async function createSession(
  userId: string,
  isPlatformAdmin: boolean,
  meta?: { ip?: string; device?: string },
  db: Prisma.TransactionClient = prisma,
): Promise<string> {
  const { token, tokenHash } = generateToken();
  await db.session.create({
    data: {
      userId,
      tokenHash,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      ip: meta?.ip ?? null,
      device: meta?.device ?? null,
    },
  });
  await recordAudit({
    actorType: isPlatformAdmin ? "STAFF" : "USER",
    actorId: userId,
    verb: "session.create",
    objectType: "Session",
    ip: meta?.ip ?? null,
  }, db);
  return token;
}

// Serialize credential/session mutations for one account, not the whole database.
async function lockUser(db: Prisma.TransactionClient, userId: string) {
  await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  return db.user.findUnique({ where: { id: userId } });
}

/**
 * Sign in. Unknown emails, missing passwords, wrong passwords, and lockouts
 * all return the same message. A lockout after MAX_LOGIN_FAILURES refuses even
 * the correct password until loginLockedUntil.
 */
export async function loginWithPassword(
  email: string,
  password: string,
  meta?: { ip?: string; device?: string },
): Promise<{ sessionToken: string } | { error: string }> {
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  const matches = await spendOnPassword(password, user?.passwordHash ?? null);
  if (!user) return { error: LOGIN_FAILED_MESSAGE };

  return prisma.$transaction(async (tx) => {
    const current = await lockUser(tx, user.id);
    // A recovery completed while this request was checking the old password.
    if (!current || current.passwordHash !== user.passwordHash) return { error: LOGIN_FAILED_MESSAGE };
    const now = Date.now();
    if (current.loginLockedUntil && current.loginLockedUntil.getTime() > now) {
      return { error: LOGIN_FAILED_MESSAGE };
    }
    if (!matches) {
      const nextCount = (current.loginLockedUntil ? 0 : current.failedLoginCount) + 1;
      await tx.user.update({
        where: { id: current.id },
        data: {
          failedLoginCount: nextCount,
          loginLockedUntil: nextCount >= MAX_LOGIN_FAILURES ? new Date(now + LOGIN_LOCK_MS) : null,
        },
      });
      return { error: LOGIN_FAILED_MESSAGE };
    }
    await tx.user.update({
      where: { id: current.id },
      data: { failedLoginCount: 0, loginLockedUntil: null },
    });
    return { sessionToken: await createSession(current.id, current.isPlatformAdmin, meta, tx) };
  });
}

/**
 * Always succeeds from the caller's point of view. If the email has a user,
 * a reset token is minted (prior live tokens expired) and mailed. The raw
 * token is never stored. Cooldown is silent so a victim inbox cannot be flooded.
 */
export async function requestPasswordReset(
  email: string,
  requestOrigin?: string | null,
  enrollment?: { inviteToken: string },
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  if (!user) return;

  await prisma.$transaction(async (tx) => {
    const current = await lockUser(tx, user.id);
    if (!current || (enrollment && (current.passwordHash || current.isPlatformAdmin))) return;

    const recent = await tx.passwordReset.findFirst({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESET_COOLDOWN_MS) } },
      orderBy: { createdAt: "desc" },
    });
    if (recent) return;

    await tx.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date() },
    });

    const { token, tokenHash } = generateToken();
    await tx.passwordReset.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
      },
    });

    const membership = await tx.membership.findFirst({
      where: { userId: user.id, revokedAt: null },
    });
    const base = passwordResetBase(requestOrigin);
    const continuation = enrollment && /^[A-Za-z0-9_-]{43}$/.test(enrollment.inviteToken)
      ? `?invite=${enrollment.inviteToken}`
      : "";
    const url = `${base}/login/reset/${token}${continuation}`;
    await notify({
      workspaceId: membership?.workspaceId ?? "system",
      channel: "EMAIL",
      templateCode: "auth_reset_v1",
      subject: enrollment ? "Set up your Seneschal account" : "Reset your Seneschal password",
      body: enrollment
        ? `Verify your email and choose your password using this one-time link (expires in 1 hour):\n${url}`
        : `Reset your password using this one-time link (expires in 1 hour):\n${url}`,
      toUserId: user.id,
      toAddress: normalized,
    }, tx);
  });
}

export async function resetPassword(
  token: string,
  plain: string,
  meta?: { ip?: string; device?: string },
): Promise<{ sessionToken: string } | { error: string }> {
  try {
    assertPasswordPolicy(plain);
  } catch (e) {
    if (e instanceof PasswordPolicyError) return { error: e.message };
    throw e;
  }

  const row = await prisma.passwordReset.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.usedAt || row.expiresAt.getTime() < Date.now()) {
    return { error: "This reset link is no longer valid." };
  }

  const passwordHash = await hashPassword(plain);
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, row.userId);
    const now = new Date();
    if (!user) return { error: "This reset link is no longer valid." };
    const claimed = await tx.passwordReset.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return { error: "This reset link is no longer valid." };
    await tx.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null, id: { not: row.id } },
      data: { expiresAt: now },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordSetAt: now, failedLoginCount: 0, loginLockedUntil: null },
    });
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });
    await recordAudit({
      actorType: user.isPlatformAdmin ? "STAFF" : "USER",
      actorId: user.id,
      verb: "password.reset",
      objectType: "User",
      objectId: user.id,
      ip: meta?.ip ?? null,
    }, tx);
    return { sessionToken: await createSession(user.id, user.isPlatformAdmin, meta, tx) };
  });
}

export async function sessionUser(sessionToken: string | undefined, db: Prisma.TransactionClient = prisma) {
  if (!sessionToken) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(sessionToken) },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date()) return null;
  return db.user.findUnique({ where: { id: session.userId } });
}

export async function revokeSession(sessionToken: string): Promise<void> {
  await prisma.session.updateMany({
    where: { tokenHash: hashToken(sessionToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export { MAX_LOGIN_FAILURES, PasswordPolicyError };
