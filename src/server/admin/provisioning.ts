import type { WorkspaceType } from "@prisma/client";
import { prisma } from "../db";
import { AuthzError, type PlatformAdminContext } from "../authz";
import { recordAudit } from "../audit";
import { generateToken } from "../crypto";
import { isProvisionableLicence } from "@/lib/licences";

// Platform provisioning (F-Admin §3.4). The operator creates the customer org and seats the
// FIRST principal, then steps out — they set NO credential, and the workspace is empty (zero
// confidential rows) at the moment they touch it, so "I can't see their data" is true by
// construction. Imports only infra (db/crypto/audit/authz) — never a confidential service.

const INVITE_TTL_DAYS = 14;

function operatorActor(ctx: PlatformAdminContext, onBehalfOfId?: string) {
  return { actorType: "STAFF" as const, actorId: ctx.userId, onBehalfOfId };
}

export interface ProvisionInput {
  name: string;
  type: WorkspaceType;
  customerEmail: string;
  customerName: string;
  planCode?: string;
}

export interface ProvisionResult {
  workspaceId: string;
  inviteId: string;
  /** Raw invite token — returned ONCE, never stored or logged. */
  inviteToken: string;
  inviteUrl: string;
}

/**
 * Seat-zero: create the customer org and issue an invitation for its first
 * WORKSPACE_ADMIN. The intended recipient authenticates independently and
 * accepts before the seat becomes active.
 */
export async function provisionWorkspace(
  ctx: PlatformAdminContext,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  // Validate the plan BEFORE committing any customer-visible rows — an unknown plan code must not
  // strand an orphaned workspace/invite (a retry would then duplicate them).
  const plan = input.planCode ? await prisma.plan.findUnique({ where: { code: input.planCode } }) : null;
  if (input.planCode && !plan) throw new AuthzError(`Unknown plan ${input.planCode}`, 404);
  if (!isProvisionableLicence(input.type)) {
    throw new AuthzError("Seneschal licences are Landlord or Fiduciary.", 422);
  }

  const { token, tokenHash } = generateToken();
  const customerEmail = input.customerEmail.trim().toLowerCase();

  // Atomic: workspace + prospective principal + invite (+ subscription) and their audits commit
  // together or not at all, so a mid-provision failure can't leave a half-provisioned customer.
  const { workspaceId, inviteId } = await prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({ data: { name: input.name, type: input.type } });

    // The customer's principal — created by email with NO credential set by the operator.
    const user = await tx.user.upsert({
      where: { email: customerEmail },
      update: {},
      create: { email: customerEmail, name: input.customerName },
    });

    if (user.isPlatformAdmin) throw new AuthzError("This account cannot hold a workspace seat.", 422);

    const invite = await tx.workspaceInvite.create({
      data: {
        workspaceId: workspace.id,
        email: customerEmail,
        intendedBundles: ["PRINCIPAL"],
        intendedRole: "WORKSPACE_ADMIN",
        tokenHash,
        invitedById: null, // platform-issued seat-zero
        platformIssued: true,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
      },
    });

    if (plan) {
      const sub = await tx.subscription.create({
        data: { workspaceId: workspace.id, planId: plan.id, status: "active", period: "YEAR" },
      });
      await recordAudit(
        { workspaceId: workspace.id, ...operatorActor(ctx, user.id), verb: "subscription.assign", objectType: "Subscription", objectId: sub.id },
        tx,
      );
    }

    await recordAudit(
      { workspaceId: workspace.id, ...operatorActor(ctx, user.id), verb: "workspace.provision", objectType: "Workspace", objectId: workspace.id },
      tx,
    );
    await recordAudit(
      { workspaceId: workspace.id, ...operatorActor(ctx, user.id), verb: "invite.issue", objectType: "WorkspaceInvite", objectId: invite.id },
      tx,
    );
    return { workspaceId: workspace.id, inviteId: invite.id };
  });

  const base = process.env.APP_BASE_URL ?? "http://localhost:3000";
  return { workspaceId, inviteId, inviteToken: token, inviteUrl: `${base}/invite/${token}` };
}

async function loadWorkspace(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
  if (!ws) throw new AuthzError("Workspace not found", 404);
  return ws;
}

export async function suspendWorkspace(ctx: PlatformAdminContext, workspaceId: string) {
  await loadWorkspace(workspaceId);
  const ws = await prisma.workspace.update({ where: { id: workspaceId }, data: { suspendedAt: new Date() } });
  await recordAudit({ workspaceId, ...operatorActor(ctx), verb: "workspace.suspend", objectType: "Workspace", objectId: workspaceId });
  return ws;
}

export async function unsuspendWorkspace(ctx: PlatformAdminContext, workspaceId: string) {
  await loadWorkspace(workspaceId);
  const ws = await prisma.workspace.update({ where: { id: workspaceId }, data: { suspendedAt: null } });
  await recordAudit({ workspaceId, ...operatorActor(ctx), verb: "workspace.unsuspend", objectType: "Workspace", objectId: workspaceId });
  return ws;
}

export async function archiveWorkspace(ctx: PlatformAdminContext, workspaceId: string) {
  await loadWorkspace(workspaceId);
  const ws = await prisma.workspace.update({ where: { id: workspaceId }, data: { archivedAt: new Date() } });
  await recordAudit({ workspaceId, ...operatorActor(ctx), verb: "workspace.archive", objectType: "Workspace", objectId: workspaceId });
  return ws;
}

/**
 * Reverse an archive (F-Admin §3.4). Archive is recoverable, not a delete: clearing
 * `archivedAt` re-opens the interactive door (authz stops throwing "Workspace archived")
 * and the daily sweep includes the workspace again (sweepableWorkspaces filters archivedAt).
 * Mirrors unsuspendWorkspace; emits its own audit verb.
 */
export async function unarchiveWorkspace(ctx: PlatformAdminContext, workspaceId: string) {
  await loadWorkspace(workspaceId);
  const ws = await prisma.workspace.update({ where: { id: workspaceId }, data: { archivedAt: null } });
  await recordAudit({ workspaceId, ...operatorActor(ctx), verb: "workspace.unarchive", objectType: "Workspace", objectId: workspaceId });
  return ws;
}

/** Attach a plan (entitlement) to a workspace — billing record-keeping, not data. */
export async function attachPlan(ctx: PlatformAdminContext, workspaceId: string, planCode: string) {
  const plan = await prisma.plan.findUnique({ where: { code: planCode } });
  if (!plan) throw new AuthzError(`Unknown plan ${planCode}`, 404);
  const sub = await prisma.subscription.create({
    data: { workspaceId, planId: plan.id, status: "active", period: "YEAR" },
  });
  await recordAudit({ workspaceId, ...operatorActor(ctx), verb: "subscription.assign", objectType: "Subscription", objectId: sub.id });
  return sub;
}
