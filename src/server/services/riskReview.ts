import type { FlagStatus, ScopeType } from "@prisma/client";
import { type AuthzContext, clientScope, hasCapability, scope } from "../authz";
import { prisma } from "../db";
import { inIds } from "./clientScope";
import { listRiskFlags } from "./risk";

// A repeated flag such as "Missing Ejari" must identify the affected record
// before anyone acknowledges it. Resolve only the objects in the visible queue.
export async function listRiskReviews(ctx: AuthzContext, statuses: FlagStatus[]) {
  const flags = await listRiskFlags(ctx, { statuses });
  const ids = (kind: ScopeType) => inIds(flags.filter((flag) => flag.scopeType === kind).map((flag) => flag.scopeId));
  const workspace = scope(ctx);
  const [cases, payments, proofs] = await Promise.all([
    hasCapability(ctx, "renewals.read") && !ctx.clientPrincipalId ? prisma.renewalCase.findMany({
      where: { ...workspace, id: ids("RENEWAL_CASE") },
      select: { id: true, tenancyId: true },
    }) : [],
    hasCapability(ctx, "payments.read") ? prisma.paymentItem.findMany({
      where: { ...workspace, id: ids("PAYMENT_ITEM") },
      select: { id: true, tenancyId: true, seq: true },
    }) : [],
    hasCapability(ctx, "proofs.read") ? prisma.proofRequest.findMany({
      where: { ...workspace, id: ids("PROOF_REQUEST") },
      select: { id: true, title: true },
    }) : [],
  ]);
  const tenancyIds = [
    ...flags.filter((flag) => flag.scopeType === "TENANCY").map((flag) => flag.scopeId),
    ...cases.map((item) => item.tenancyId),
    ...payments.map((item) => item.tenancyId),
  ];
  const tenancies = tenancyIds.length && hasCapability(ctx, "tenancies.read") ? await prisma.tenancy.findMany({
    where: { ...workspace, id: inIds(tenancyIds), property: { ...workspace, ...clientScope(ctx) } },
    select: { id: true, propertyId: true, archivedAt: true, property: { select: { building: true, unitNo: true, community: true } } },
  }) : [];

  const byTenancy = new Map(tenancies.map((t) => [t.id, t]));
  const byPayment = new Map(payments.map((p) => [p.id, p]));
  const byCase = new Map(cases.map((c) => [c.id, c]));
  const byProof = new Map(proofs.map((p) => [p.id, p]));

  function destination({ scopeType, scopeId }: typeof flags[number]) {
    if (scopeType === "PROOF_REQUEST") {
      const proof = byProof.get(scopeId);
      return proof && { label: proof.title, href: `/proofs/${proof.id}` };
    }
    const payment = scopeType === "PAYMENT_ITEM" ? byPayment.get(scopeId) : undefined;
    const id = scopeType === "TENANCY" ? scopeId : scopeType === "RENEWAL_CASE" ? byCase.get(scopeId)?.tenancyId : payment?.tenancyId;
    const tenancy = id && byTenancy.get(id);
    if (!tenancy) return;
    const { community, building, unitNo } = tenancy.property;
    const unit = [building || community, unitNo].filter(Boolean).join(" · ");
    if (tenancy.archivedAt) return { label: `${unit} · Archived tenancy`, href: null };
    if (payment) return {
      label: `${unit} · Payment #${payment.seq}`,
      href: `/properties/${tenancy.propertyId}?tab=payments&tenancyId=${tenancy.id}`,
    };
    return { label: unit, href: hasCapability(ctx, "renewals.read") ? `/renewals/${tenancy.id}` : null };
  }

  return flags.map((flag) => ({ ...flag, record: destination(flag) }));
}
