import type { PaymentStatus } from "@prisma/client";
import { type AuthzContext, AuthzError, require_ } from "../authz";
import { todayInDubai } from "../calculators/dates";
import { prisma } from "../db";
import { contactScopedWhere } from "./contactScope";

export async function listTenantPortalTenancies(ctx: AuthzContext) {
  require_(ctx, "tenancies.read");
  if (ctx.role !== "TENANT" || !ctx.subjectContactId) throw new AuthzError("Not found", 404);

  return prisma.tenancy.findMany({
    where: {
      ...await contactScopedWhere(ctx, "TENANCY"),
      tenantContactId: ctx.subjectContactId,
      archivedAt: null,
      status: { not: "ARCHIVED" },
      property: { workspaceId: ctx.workspaceId },
    },
    orderBy: [{ endDate: "desc" }, { startDate: "desc" }, { id: "asc" }],
    select: {
      id: true, annualRent: true, startDate: true, endDate: true, ejariNo: true,
      property: { select: { community: true, building: true, unitNo: true } },
      paymentItems: {
        where: { workspaceId: ctx.workspaceId },
        orderBy: [{ dueDate: "asc" }, { seq: "asc" }, { id: "asc" }],
        select: { id: true, seq: true, dueDate: true, amount: true, instrument: true, chequeNo: true, status: true },
      },
    },
  });
}

export function paymentAttention<T extends { status: PaymentStatus; dueDate: Date; seq: number }>(
  items: readonly T[],
  today = todayInDubai(),
) {
  const due = items.filter(({ status }) => status === "SCHEDULED" || status === "REQUESTED" || status === "LATE" || status === "BOUNCED");
  const rank = (item: T) => item.status === "BOUNCED" || item.status === "LATE" || item.dueDate < today ? 0 : 1;
  const item = due.sort((a, b) => rank(a) - rank(b) || a.dueDate.getTime() - b.dueDate.getTime() || a.seq - b.seq)[0];
  if (!item) return null;
  return {
    item,
    state: item.status === "BOUNCED" ? "bounced" : rank(item) === 0 ? "overdue" : "upcoming",
  } as const;
}

export type LeaseOnFile = "current" | "future" | "none";

export async function listLandlordPortalUnits(ctx: AuthzContext, today = todayInDubai()) {
  require_(ctx, "properties.read");
  if (ctx.role !== "LANDLORD" || !ctx.subjectContactId) throw new AuthzError("Not found", 404);

  const properties = await prisma.property.findMany({
    where: {
      ...await contactScopedWhere(ctx, "PROPERTY"),
      // Ownership is narrower than landlord-of-record. A former landlord's
      // contract access must never expose the new owner's lease state.
      ownerContactId: ctx.subjectContactId,
      archivedAt: null,
    },
    orderBy: [{ community: "asc" }, { building: "asc" }, { unitNo: "asc" }, { id: "asc" }],
    select: {
      id: true, building: true, unitNo: true, community: true, bedrooms: true, propertyType: true,
      tenancies: {
        where: { workspaceId: ctx.workspaceId, archivedAt: null, status: { not: "ARCHIVED" }, endDate: { gte: today } },
        select: { id: true, startDate: true, endDate: true },
        orderBy: { startDate: "asc" },
        take: 1,
      },
    },
  });
  return properties.map(({ tenancies: [lease], ...property }) => ({
    ...property,
    leaseState: (lease ? lease.startDate <= today ? "current" : "future" : "none") as LeaseOnFile,
    lease: lease ?? null,
  }));
}

/** One priority and status vocabulary for the tenant list and the lease file.
 * A received cheque is still waiting for clearance. Cancelled rows never count
 * as cleared, even when there is nothing left to pay on the schedule. */
export function paymentSummary<T extends { status: PaymentStatus; dueDate: Date; seq: number }>(
  items: readonly T[],
  today: Date,
) {
  const next = paymentAttention(items, today);
  // A future instalment and an uncleared cheque can coexist. Keep the
  // latter visible without ever treating it as an amount to collect again.
  const processing = items.filter((p) => p.status === "RECEIVED" || p.status === "DEPOSITED");
  if (next) return { ...next, processing };
  if (processing.length) return { state: "processing", item: null, processing } as const;
  if (!items.length) return { state: "missing", item: null, processing } as const;
  return { state: items.some((p) => p.status === "CLEARED") ? "cleared" : "cancelled", item: null, processing } as const;
}
