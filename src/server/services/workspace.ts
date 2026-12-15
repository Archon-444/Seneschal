import { prisma } from "../db";
import { recordAudit } from "../audit";
import { type AuthzContext, hasCapability, require_ } from "../authz";

export async function getWorkspaceName(ctx: AuthzContext): Promise<string> {
  const ws = await prisma.workspace.findUnique({ where: { id: ctx.workspaceId } });
  return ws?.name ?? "";
}

export async function renewalApprovalRequired(ctx: AuthzContext) {
  if (!hasCapability(ctx, "workspace.configure")) require_(ctx, "renewals.decide");
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: { requireRenewalOwnerApproval: true },
  });
  return workspace.requireRenewalOwnerApproval;
}

export async function setRenewalApprovalRequired(ctx: AuthzContext, required: boolean) {
  require_(ctx, "workspace.configure");
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.workspace.updateMany({
      where: { id: ctx.workspaceId, requireRenewalOwnerApproval: !required },
      data: { requireRenewalOwnerApproval: required },
    });
    if (!count) return;
    // The audit writer stores payloads as hashes. Keep the direction readable.
    await recordAudit({
      workspaceId: ctx.workspaceId, actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId, onBehalfOfId: ctx.onBehalfOfId,
      verb: required ? "workspace.require_renewal_approval" : "workspace.allow_optional_renewal_approval",
      objectType: "Workspace", objectId: ctx.workspaceId,
    }, tx);
  });
}
