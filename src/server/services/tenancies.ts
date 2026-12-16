import { Prisma, type DocumentKind, type RecordSource, type TenancyStatus } from "@prisma/client";
import { prisma } from "../db";
import { type AuthzContext, AuthzError, assertSameWorkspace, isDelegateRole, require_ } from "../authz";
import { recordAudit } from "../audit";
import { recordEvidence } from "../evidence";
import { toUtcDateOnly } from "../calculators/dates";
import { regenerateDeadlinesForTenancy } from "./deadlines";
import { evaluateRiskForTenancy } from "./risk";
import { assertReadable } from "./contactScope";
import { assertPropertyInDelegateScope } from "./delegateScope";
import { clientSetScopedWhere } from "./delegateScope";
import { ingestDocument, logDocumentAccess } from "./documents";

// Tenancy CRUD (T2.4). Create/update regenerates deadlines (T3.2); status
// transitions are logged as evidence; archive cancels open deadlines.

export async function getTenancy(ctx: AuthzContext, id: string) {
  require_(ctx, "tenancies.read");
  const tenancy = await prisma.tenancy.findUnique({
    where: { id },
    include: {
      property: true,
      paymentItems: { orderBy: { seq: "asc" } },
      deadlines: { where: { status: "OPEN" }, orderBy: { dueAt: "asc" } },
    },
  });
  await assertReadable(ctx, { kind: "tenancy", row: tenancy });
  return tenancy!;
}

/**
 * Authenticated tenant self-upload (2B #16). The active-portal tenant attaches a
 * document to their OWN tenancy — reuses the shared ingest path, gated on
 * tenancies.upload (no broad documents.write) and on getTenancy's contact scope, so
 * a tenant can only ever upload to a tenancy they hold. TENANCY-scoped, so it then
 * reads back only through the tenancy's parties. Records DOCUMENT_UPLOADED.
 */
export async function uploadTenancyDocument(
  ctx: AuthzContext,
  tenancyId: string,
  file: { fileName: string; mime: string; data: Buffer; kind?: DocumentKind },
) {
  require_(ctx, "tenancies.upload");
  await getTenancy(ctx, tenancyId); // contact-scope gate (404 if not the tenant's)
  const doc = await ingestDocument({
    workspaceId: ctx.workspaceId,
    scopeType: "TENANCY",
    scopeId: tenancyId,
    kind: file.kind ?? "OTHER",
    fileName: file.fileName,
    mime: file.mime,
    data: file.data,
    uploadedById: ctx.userId,
  });
  await logDocumentAccess({ workspaceId: ctx.workspaceId, documentId: doc.id, actorUserId: ctx.userId, action: "UPLOADED" });
  await recordEvidence({
    workspaceId: ctx.workspaceId,
    type: "DOCUMENT_UPLOADED",
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    scopeType: "TENANCY",
    scopeId: tenancyId,
    tenancyId,
    payload: { documentId: doc.id, fileName: file.fileName, selfUpload: true },
  });
  return doc;
}

export interface TenancyInput {
  propertyId: string;
  landlordContactId?: string;
  tenantContactId?: string;
  ejariNo?: string;
  startDate: Date;
  endDate: Date;
  annualRent: number;
  depositAmount?: number;
  paymentTermsNote?: string;
  noticePeriodDays?: number;
  contractDocId?: string;
  source?: RecordSource;
}

export async function lockTenancyWrites(tx: Prisma.TransactionClient, workspaceId: string) {
  await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR NO KEY UPDATE`;
}

export async function validateTenancyWrite(
  tx: Prisma.TransactionClient, ctx: AuthzContext, data: TenancyInput, excluding?: string, newContacts: ReadonlySet<string> = new Set(),
) {
  const start = toUtcDateOnly(data.startDate);
  const end = toUtcDateOnly(data.endDate);
  if (!(end > start) || !Number.isFinite(data.annualRent) || data.annualRent <= 0 ||
      (data.depositAmount != null && (!Number.isFinite(data.depositAmount) || data.depositAmount < 0)) ||
      (data.noticePeriodDays != null && (!Number.isInteger(data.noticePeriodDays) || data.noticePeriodDays < 0))) {
    throw new AuthzError("Enter a valid tenancy term, positive annual rent and valid deposit and notice values.", 422);
  }
  for (const id of [data.landlordContactId, data.tenantContactId]) {
    if (!id) continue;
    const scoped = isDelegateRole(ctx.role) && !newContacts.has(id) ? await clientSetScopedWhere(ctx, "CONTACT") : {};
    const contact = await tx.contact.findFirst({ where: { AND: [scoped, { id, workspaceId: ctx.workspaceId, archivedAt: null }] } });
    if (!contact) throw new AuthzError("Not found", 404);
  }
  if (data.contractDocId) await assertReadable(ctx, { kind: "document", row: await tx.document.findUnique({
    where: { id: data.contractDocId },
  }) });
  const conflict = await tx.tenancy.findFirst({
    where: {
      workspaceId: ctx.workspaceId, archivedAt: null, ...(excluding ? { id: { not: excluding } } : {}),
      OR: [
        { propertyId: data.propertyId, startDate: { lte: end }, endDate: { gte: start } },
        ...(data.ejariNo ? [{ ejariNo: data.ejariNo }] : []),
      ],
    },
    select: { id: true },
  });
  if (conflict) throw new AuthzError("The tenancy conflicts with an existing term or registration.", 409);
}

export async function createTenancy(ctx: AuthzContext, data: TenancyInput, transaction?: Prisma.TransactionClient, newContacts?: ReadonlySet<string>) {
  require_(ctx, "tenancies.write");
  const write = async (tx: Prisma.TransactionClient) => {
    await lockTenancyWrites(tx, ctx.workspaceId);
    const property = await tx.property.findUnique({ where: { id: data.propertyId, archivedAt: null } });
    if (isDelegateRole(ctx.role)) assertPropertyInDelegateScope(ctx, property, property?.id);
    else assertSameWorkspace(ctx, property);

    await validateTenancyWrite(tx, ctx, data, undefined, newContacts);
    const tenancy = await tx.tenancy.create({
      data: {
        workspaceId: ctx.workspaceId,
        propertyId: data.propertyId,
        landlordContactId: data.landlordContactId,
        tenantContactId: data.tenantContactId,
        ejariNo: data.ejariNo,
        startDate: toUtcDateOnly(data.startDate),
        endDate: toUtcDateOnly(data.endDate),
        annualRent: new Prisma.Decimal(data.annualRent),
        depositAmount: data.depositAmount != null ? new Prisma.Decimal(data.depositAmount) : null,
        paymentTermsNote: data.paymentTermsNote,
        noticePeriodDays: data.noticePeriodDays ?? 90,
        contractDocId: data.contractDocId,
        source: data.source ?? "MANUAL",
      },
    });
    await regenerateDeadlinesForTenancy(tenancy.id, tx);
    await evaluateRiskForTenancy(tenancy.id, tx);
    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "tenancy.create",
      objectType: "Tenancy",
      objectId: tenancy.id,
    }, tx);
    return tenancy;
  };
  return transaction ? write(transaction) : prisma.$transaction(write);
}

export async function updateTenancy(ctx: AuthzContext, id: string, data: Partial<TenancyInput>) {
  require_(ctx, "tenancies.write");
  await getTenancy(ctx, id);
  return prisma.$transaction(async (tx) => {
    await lockTenancyWrites(tx, ctx.workspaceId);
    const current = await tx.tenancy.findUniqueOrThrow({ where: { id, workspaceId: ctx.workspaceId, archivedAt: null } });
    await validateTenancyWrite(tx, ctx, {
      ...data, propertyId: current.propertyId,
      startDate: data.startDate ?? current.startDate, endDate: data.endDate ?? current.endDate,
      annualRent: data.annualRent ?? Number(current.annualRent),
    }, id);
    const tenancy = await tx.tenancy.update({
      where: { id },
      data: {
        landlordContactId: data.landlordContactId,
        tenantContactId: data.tenantContactId,
        ejariNo: data.ejariNo,
        startDate: data.startDate ? toUtcDateOnly(data.startDate) : undefined,
        endDate: data.endDate ? toUtcDateOnly(data.endDate) : undefined,
        annualRent: data.annualRent != null ? new Prisma.Decimal(data.annualRent) : undefined,
        depositAmount: data.depositAmount != null ? new Prisma.Decimal(data.depositAmount) : undefined,
        paymentTermsNote: data.paymentTermsNote,
        noticePeriodDays: data.noticePeriodDays,
        contractDocId: data.contractDocId,
      },
    });
    await regenerateDeadlinesForTenancy(id, tx);
    await evaluateRiskForTenancy(id, tx);
    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "tenancy.update",
      objectType: "Tenancy",
      objectId: id,
    }, tx);
    return tenancy;
  });
}

const ALLOWED_STATUS: Record<TenancyStatus, TenancyStatus[]> = {
  ACTIVE: ["RENEWAL_DUE", "NOTICE_SERVED", "NEGOTIATING", "ENDING", "DISPUTED", "ARCHIVED"],
  RENEWAL_DUE: ["NOTICE_SERVED", "NEGOTIATING", "RENEWED", "ENDING", "DISPUTED"],
  NOTICE_SERVED: ["NEGOTIATING", "RENEWED", "ENDING", "DISPUTED"],
  NEGOTIATING: ["RENEWED", "ENDING", "DISPUTED"],
  RENEWED: ["ARCHIVED"],
  ENDING: ["ARCHIVED", "DISPUTED"],
  DISPUTED: ["ACTIVE", "ENDING", "ARCHIVED"],
  ARCHIVED: [],
};

export async function setTenancyStatus(ctx: AuthzContext, id: string, status: TenancyStatus, transaction?: Prisma.TransactionClient) {
  require_(ctx, "tenancies.write");
  const tenancy = await getTenancy(ctx, id);
  if (!ALLOWED_STATUS[tenancy!.status].includes(status)) {
    throw new AuthzError(`Cannot move tenancy from ${tenancy!.status} to ${status}`, 422);
  }
  const write = async (tx: Prisma.TransactionClient) => {
    const claim = await tx.tenancy.updateMany({
      where: { id, workspaceId: ctx.workspaceId, status: tenancy.status, archivedAt: null },
      data: status === "ARCHIVED" ? { status, archivedAt: new Date() } : { status },
    });
    if (!claim.count) throw new AuthzError("The tenancy changed; refresh and try again.", 409);
    if (status === "ARCHIVED") await regenerateDeadlinesForTenancy(id, tx);
    await recordEvidence({
      workspaceId: ctx.workspaceId,
      type: "FIELD_CORRECTED",
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      scopeType: "TENANCY",
      scopeId: id,
      tenancyId: id,
      propertyId: tenancy!.propertyId,
      payload: { field: "status", from: tenancy!.status, to: status },
    }, tx);
    return tx.tenancy.findUniqueOrThrow({ where: { id } });
  };
  return transaction ? write(transaction) : prisma.$transaction(write);
}

export async function archiveTenancy(ctx: AuthzContext, id: string) {
  require_(ctx, "tenancies.write");
  await getTenancy(ctx, id);
  return prisma.$transaction(async (tx) => {
    await lockTenancyWrites(tx, ctx.workspaceId);
    const updated = await tx.tenancy.update({
      where: { id },
      data: { archivedAt: new Date(), status: "ARCHIVED" },
    });
    await regenerateDeadlinesForTenancy(id, tx); // cancels open deadlines
    await recordAudit({
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "tenancy.archive",
      objectType: "Tenancy",
      objectId: id,
    }, tx);
    return updated;
  });
}
