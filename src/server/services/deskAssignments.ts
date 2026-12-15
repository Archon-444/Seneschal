import { type AuthzContext, hasCapability, isDelegateRole, scope } from "../authz";
import { prisma } from "../db";
import type { DeskInput } from "./desk";

export interface DeskAssignment {
  name: string;
  isMine: boolean;
}

/** Resolve follow-up only for rows already returned by the scoped Desk services.
 * A proof recipient, an external contact or a shared client is never an assignment. */
export async function deskAssignments(ctx: AuthzContext, input: DeskInput) {
  const delegate = isDelegateRole(ctx.role);
  if (!delegate && !hasCapability(ctx, "renewals.decide")) return null;
  const { workspaceId } = delegate ? ctx : scope(ctx);
  const propertyScope = delegate ? { propertyId: { in: ctx.delegatePropertyIds } } : {};
  const properties = new Map<string, string>();
  for (const row of input.pipeline) properties.set(`renewal:${row.tenancyId}`, row.propertyId);
  for (const deadline of input.deadlines) {
    const id = deadline.tenancy?.propertyId ?? deadline.propertyId;
    if (id) properties.set(`deadline:${deadline.id}`, id);
  }
  for (const item of input.payments) properties.set(`payment:${item.id}`, item.tenancy.property.id);

  // Batch the polymorphic proof scopes. No per-row reads and no client-wide inference.
  const proofs = input.proofs.filter((p) => ["SENT", "WAITING_PROOF", "OVERDUE", "SUBMITTED"].includes(p.status));
  const ids = (kind: string) => proofs.flatMap((p) => p.scopeType === kind && p.scopeId ? [p.scopeId] : []);
  const [payments, cases, offers] = await Promise.all([
    ids("PAYMENT_ITEM").length ? prisma.paymentItem.findMany({
      where: { workspaceId, tenancy: { workspaceId, ...propertyScope }, id: { in: ids("PAYMENT_ITEM") } },
      select: { id: true, tenancy: { select: { propertyId: true } } },
    }) : [],
    ids("RENEWAL_CASE").length ? prisma.renewalCase.findMany({
      where: { workspaceId, ...propertyScope, id: { in: ids("RENEWAL_CASE") } },
      select: { id: true, propertyId: true },
    }) : [],
    ids("OFFER").length ? prisma.offer.findMany({
      where: { workspaceId, id: { in: ids("OFFER") } },
      select: { id: true, tenancyId: true },
    }) : [],
  ]);
  const tenancyIds = [...ids("TENANCY"), ...offers.flatMap((o) => o.tenancyId ?? [])];
  const tenancies = tenancyIds.length ? await prisma.tenancy.findMany({
    where: { workspaceId, ...propertyScope, id: { in: tenancyIds } },
    select: { id: true, propertyId: true },
  }) : [];
  const byScope = new Map<string, string>();
  for (const t of tenancies) byScope.set(`TENANCY:${t.id}`, t.propertyId);
  for (const p of payments) byScope.set(`PAYMENT_ITEM:${p.id}`, p.tenancy.propertyId);
  for (const c of cases) byScope.set(`RENEWAL_CASE:${c.id}`, c.propertyId);
  for (const o of offers) {
    const propertyId = byScope.get(`TENANCY:${o.tenancyId}`);
    if (propertyId) byScope.set(`OFFER:${o.id}`, propertyId);
  }
  for (const p of proofs) {
    const id = p.scopeType === "PROPERTY" ? p.scopeId : byScope.get(`${p.scopeType}:${p.scopeId}`);
    if (id) properties.set(`proof:${p.id}`, id);
  }

  const allowed = new Set(ctx.delegatePropertyIds);
  const propertyIds = [...new Set(properties.values())].filter((id) => !delegate || allowed.has(id));
  const assignments = propertyIds.length ? await prisma.propertyAssignment.findMany({
    where: {
      workspaceId, propertyId: { in: propertyIds }, revokedAt: null,
      membership: {
        workspaceId, revokedAt: null, role: "MANAGING_AGENT",
        ...(delegate ? { userId: ctx.userId } : {}),
      },
    },
    select: { propertyId: true, membership: { select: { userId: true, user: { select: { name: true } } } } },
  }) : [];
  const byProperty = new Map(assignments.map(({ propertyId, membership }) => [
    propertyId, { name: membership.user.name, isMine: membership.userId === ctx.userId },
  ]));
  const result = new Map<string, DeskAssignment>();
  for (const [key, id] of properties) {
    const assignment = byProperty.get(id);
    if (assignment) result.set(key, assignment);
  }
  return result;
}
