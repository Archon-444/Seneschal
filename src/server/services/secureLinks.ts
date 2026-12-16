import type { LinkPurpose, Prisma, ScopeType } from "@prisma/client";
import { prisma } from "../db";
import { type AuthzContext, assertSameWorkspace, require_, scope } from "../authz";
import type { Capability } from "../capabilities";
import { generateToken, hashToken } from "../crypto";
import { recordAudit } from "../audit";

// Secure links (T7.2 — release blocking). Raw token returned exactly once at
// creation and embedded in the share URL; only the hash is stored. Tokens
// never appear in logs.

const DEFAULT_TTL_DAYS = 14;
/** Default cap for newly-minted proof-upload links (H5). Bounds replay on an
 *  uncapped link; does not backfill links already issued. */
export const PROOF_LINK_DEFAULT_MAX_USES = 20;

export async function createSecureLink(
  ctx: AuthzContext,
  args: {
    purpose: LinkPurpose;
    scopeType: ScopeType;
    scopeId: string;
    contactId?: string;
    expiresInDays?: number;
    maxUses?: number;
    /** Capability the caller must hold to mint this link. Defaults to proofs.write
     *  (the evidence-collection links); listing-share links pass listings.publish. */
    requiredCapability?: Capability;
  },
  db: Prisma.TransactionClient = prisma,
): Promise<{ linkId: string; url: string }> {
  require_(ctx, args.requiredCapability ?? "proofs.write");
  // scope-audit: capability-gated link minter; the entrypoint that calls it
  // (sendProofRequest→getProofRequest, listing share→getListing) has already
  // scoped the target scopeId for the caller before a link is minted.
  const { token, tokenHash } = generateToken();
  const link = await db.secureLink.create({
    data: {
      workspaceId: ctx.workspaceId,
      purpose: args.purpose,
      scopeType: args.scopeType,
      scopeId: args.scopeId,
      contactId: args.contactId ?? null,
      tokenHash,
      expiresAt: new Date(Date.now() + (args.expiresInDays ?? DEFAULT_TTL_DAYS) * 86_400_000),
      maxUses: args.maxUses ?? null,
      createdById: ctx.userId,
    },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    verb: "securelink.create",
    objectType: "SecureLink",
    objectId: link.id,
  }, db);
  const base = process.env.APP_BASE_URL ?? "http://localhost:3000";
  return { linkId: link.id, url: `${base}/link/${token}` };
}

export type LinkValidation =
  | { ok: true; link: NonNullable<Awaited<ReturnType<typeof findByToken>>> }
  | { ok: false; reason: "not_found" | "expired" | "revoked" | "exhausted" };

function findByToken(token: string) {
  return prisma.secureLink.findUnique({ where: { tokenHash: hashToken(token) } });
}

/** Validate a raw token from a public URL. Safe responses only — no detail leaks. */
export async function validateLinkToken(token: string): Promise<LinkValidation> {
  const link = await findByToken(token);
  if (!link) return { ok: false, reason: "not_found" };
  const available = await prisma.workspace.findFirst({
    where: { id: link.workspaceId, archivedAt: null, suspendedAt: null },
    select: { id: true },
  });
  if (!available) return { ok: false, reason: "not_found" };
  if (link.revokedAt) return { ok: false, reason: "revoked" };
  if (link.expiresAt < new Date()) return { ok: false, reason: "expired" };
  if (link.maxUses != null && link.useCount >= link.maxUses) {
    return { ok: false, reason: "exhausted" };
  }
  return { ok: true, link };
}

/**
 * Atomically consume one use of a link (H4 — TOCTOU fix).
 *
 * The guard (revoked / expired / maxUses) is re-checked *inside the same
 * UPDATE that increments*, so two concurrent requests to a `maxUses=1` link can
 * never both consume — exactly one statement matches a row, the other affects
 * zero. Returns whether this caller won the use; callers MUST consume **before**
 * the side effect and short-circuit on `consumed === false`.
 *
 * Prisma's query builder can't compare two columns (`useCount < maxUses`), so
 * this is raw SQL. `validateLinkToken` remains for friendly pre-checks, but this
 * is the authoritative gate.
 */
export async function consumeLinkUse(
  linkId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<{ consumed: boolean }> {
  // scope-audit: public link consumption by id (no ctx); validated upstream by token.
  const affected = await db.$executeRaw`
    UPDATE "SecureLink"
       SET "useCount" = "useCount" + 1
     WHERE id = ${linkId}
       AND "revokedAt" IS NULL
       AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
       AND EXISTS (
         SELECT 1 FROM "Workspace" AS ws
          WHERE ws.id = "SecureLink"."workspaceId"
            AND ws."archivedAt" IS NULL AND ws."suspendedAt" IS NULL
       )
       AND ("maxUses" IS NULL OR "useCount" < "maxUses")
  `;
  return { consumed: affected === 1 };
}

export async function revokeSecureLink(ctx: AuthzContext, linkId: string) {
  require_(ctx, "proofs.write");
  const link = await prisma.secureLink.findUnique({ where: { id: linkId } });
  assertSameWorkspace(ctx, link);
  const updated = await prisma.secureLink.update({
    where: { id: linkId },
    data: { revokedAt: new Date() },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    verb: "securelink.revoke",
    objectType: "SecureLink",
    objectId: linkId,
  });
  return updated;
}

export async function listSecureLinks(ctx: AuthzContext, scopeType: ScopeType, scopeId: string) {
  require_(ctx, "proofs.read");
  // scope(ctx) (not a hand-rolled workspaceId) so a persona context fails closed
  // here rather than listing another Contact's secure links by scopeId.
  return prisma.secureLink.findMany({
    where: { ...scope(ctx), scopeType, scopeId },
    orderBy: { createdAt: "desc" },
  });
}
