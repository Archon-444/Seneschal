import { Prisma, type ContactKind, type ImportSource, type ScopeType } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import {
  type AuthzContext,
  AuthzError,
  assertSameWorkspace,
  isDelegateRole,
  require_,
  scope,
} from "../authz";
import { assertDelegatePropertyId, assertDelegateServesClient } from "./delegateScope";
import { claimCreatedProperty } from "./assignments";
import { recordAudit } from "../audit";
import { recordEvidence } from "../evidence";
import { noticeGate, toUtcDateOnly } from "../calculators/dates";
import { regenerateDeadlinesForTenancy } from "./deadlines";
import { evenChequeSchedule } from "./payments";
import { evaluateRiskForTenancy, raiseTenancyOverlap } from "./risk";
import { findContactReferences } from "./contactReferences";

// ImportBatch machinery (T6.1 — release blocking). Nothing writes to trusted
// records until commit; conflicts block the ROW, not the batch; commit is
// atomic; rollback archives created records via createdRecordRefs.

/**
 * One record a commit created (or one document scope it moved), remembered on
 * ImportRow.createdRecordRefs so rollback can undo exactly what was done.
 * `prior` is only set for DocumentScope, and carries the scope the document
 * held before the commit re-pointed it at the new tenancy.
 */
export interface ImportRecordRef {
  type: "Contact" | "Property" | "Tenancy" | "PaymentItem" | "DocumentScope";
  id: string;
  prior?: { scopeType: string; scopeId: string | null };
}

export interface ImportPartyFields {
  name?: string;
  emiratesId?: string;
  email?: string;
  phone?: string;
  nationality?: string;
  company?: string;
  licenseNo?: string;
  licensingAuthority?: string;
}

export interface ImportRowData {
  // property
  community: string;
  building?: string;
  unitNo?: string;
  propertyType?: string;
  bedrooms?: number;
  clientPrincipalId?: string;
  propertyId?: string;
  usage?: string;
  plotNo?: string;
  makaniNo?: string;
  dewaPremiseNo?: string;
  sizeSqm?: number;
  // tenancy
  ejariNo?: string;
  startDate: string; // ISO date
  endDate: string;
  annualRent: number;
  depositAmount?: number;
  noticePeriodDays?: number;
  paymentTermsNote?: string;
  // parties: reuse an existing contact by id, otherwise create/match from fields
  landlordContactId?: string;
  tenantContactId?: string;
  landlordName?: string;
  tenantName?: string;
  landlord?: ImportPartyFields;
  tenant?: ImportPartyFields;
  // payment schedule — extracted items win; chequeCount fills an even split when none
  chequeCount?: number;
  paymentItems?: {
    seq: number;
    dueDate: string;
    amount: number;
    instrument?: "CHEQUE" | "TRANSFER" | "DDS";
    chequeNo?: string;
    bank?: string;
  }[];
}

const dateOnly = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 100 && date.toISOString().slice(0, 10) === value;
}, "Use a valid date in YYYY-MM-DD format");

const optionalText = z.string().optional();
const nonNegativeMoney = z.number().min(0).max(9_999_999_999.99);
const unsignedInt = z.number().int().min(0).max(2_147_483_647);
const partyFields = z.object({
  name: optionalText,
  emiratesId: optionalText,
  email: optionalText,
  phone: optionalText,
  nationality: optionalText,
  company: optionalText,
  licenseNo: optionalText,
  licensingAuthority: optionalText,
});

const importRowSchema = z.object({
  community: z.string().refine((text) => text.trim().length > 0, "Community is required"),
  building: optionalText,
  unitNo: optionalText,
  propertyType: optionalText,
  bedrooms: unsignedInt.optional(),
  clientPrincipalId: optionalText,
  propertyId: optionalText,
  usage: optionalText,
  plotNo: optionalText,
  makaniNo: optionalText,
  dewaPremiseNo: optionalText,
  sizeSqm: z.number().min(0).max(99_999_999.99).optional(),
  ejariNo: optionalText,
  startDate: dateOnly,
  endDate: dateOnly,
  annualRent: nonNegativeMoney.min(0.01),
  depositAmount: nonNegativeMoney.optional(),
  noticePeriodDays: unsignedInt.min(1).optional(),
  paymentTermsNote: optionalText,
  landlordContactId: optionalText,
  tenantContactId: optionalText,
  landlordName: optionalText,
  tenantName: optionalText,
  landlord: partyFields.optional(),
  tenant: partyFields.optional(),
  chequeCount: unsignedInt.max(12).optional(),
  paymentItems: z.array(z.object({
    seq: unsignedInt.min(1),
    dueDate: dateOnly,
    amount: nonNegativeMoney,
    instrument: z.enum(["CHEQUE", "TRANSFER", "DDS"]).optional(),
    chequeNo: optionalText,
    bank: optionalText,
  })).optional(),
}).superRefine((data, issues) => {
  if (data.endDate < data.startDate) {
    issues.addIssue({ code: "custom", path: ["endDate"], message: "End date cannot precede the start date" });
  }
  if (dateOnly.safeParse(data.endDate).success && (data.noticePeriodDays ?? 90) > 0 &&
      Number.isInteger(data.noticePeriodDays ?? 90)) {
    const gate = noticeGate(new Date(data.endDate), data.noticePeriodDays ?? 90).date;
    if (!Number.isFinite(gate.getTime()) || gate.getUTCFullYear() < 100) {
      issues.addIssue({ code: "custom", path: ["noticePeriodDays"], message: "Notice period produces a date outside the supported range" });
    }
  }
  if (data.paymentItems && new Set(data.paymentItems.map((item) => item.seq)).size !== data.paymentItems.length) {
    issues.addIssue({ code: "custom", path: ["paymentItems"], message: "Payment sequence numbers must be unique" });
  }
});

/** Collapse whitespace and case so "AL NOOR PROPERTIES LLC" matches the directory. */
export function normalizePartyName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export async function createImportBatch(
  ctx: AuthzContext,
  source: ImportSource,
  fileDocId?: string,
) {
  require_(ctx, "imports.manage");
  const batch = await prisma.importBatch.create({
    data: { workspaceId: ctx.workspaceId, source, fileDocId: fileDocId ?? null },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    verb: "import.create",
    objectType: "ImportBatch",
    objectId: batch.id,
  });
  return batch;
}

export async function addImportRows(
  ctx: AuthzContext,
  batchId: string,
  rows: { raw: Record<string, unknown>; mapped: ImportRowData }[],
) {
  require_(ctx, "imports.manage");
  return prisma.$transaction(async (tx) => {
    // Claim the batch row before adding anything, so a concurrent commit cannot
    // finalize the batch between our status check and these inserts.
    await claimImportBatch(tx, ctx, batchId, { status: "MAPPED" });
    if (rows.length) {
      await tx.importRow.createMany({
        data: rows.map((row) => ({
          workspaceId: ctx.workspaceId,
          batchId,
          rawJson: row.raw as Prisma.InputJsonValue,
          mappedJson: row.mapped as unknown as Prisma.InputJsonValue,
        })),
      });
    }
    return (await reviewImportRows(tx, ctx, batchId)).rows;
  }, IMPORT_TRANSACTION_OPTIONS);
}

const IMPORT_TRANSACTION_OPTIONS = { timeout: 60_000 };

async function claimImportBatch(
  tx: Prisma.TransactionClient,
  ctx: AuthzContext,
  batchId: string,
  data: Prisma.ImportBatchUpdateManyMutationInput,
) {
  const claimed = await tx.importBatch.updateMany({
    where: { id: batchId, workspaceId: ctx.workspaceId, status: { in: ["UPLOADED", "MAPPED", "REVIEWING"] } },
    data,
  });
  if (claimed.count) return;
  const existing = await tx.importBatch.findUnique({ where: { id: batchId } });
  assertSameWorkspace(ctx, existing);
  throw new AuthzError(existing!.status === "COMMITTED" ? "Batch already committed" : "Batch was rolled back", 422);
}

function importPropertyLookup(ctx: AuthzContext, row: ImportRowData): Prisma.PropertyWhereInput {
  const scope = { workspaceId: ctx.workspaceId, archivedAt: null };
  return row.propertyId
    ? { ...scope, id: row.propertyId }
    : { ...scope, community: row.community, building: row.building ?? null, unitNo: row.unitNo ?? null };
}

/** Preview and commit share the same rules; commit re-reads under its lock. */
async function reviewImportRows(
  tx: Prisma.TransactionClient, ctx: AuthzContext, batchId: string, preservePreviewConflicts = false,
) {
  const rows = await tx.importRow.findMany({
    where: { batchId, workspaceId: ctx.workspaceId },
    orderBy: { id: "asc" },
  });
  const committable: { row: (typeof rows)[number]; data: ImportRowData; schedule: ReturnType<typeof resolveSchedule> }[] = [];
  const seenEjari = new Set<string>();
  const acceptedPeriodsByProperty = new Map<string, { startDate: string; endDate: string }[]>();
  const overlappedTenancyIds = new Set<string>();
  for (const row of rows) {
    if (row.status === "REJECTED") continue;
    const parsed = importRowSchema.safeParse(row.mappedJson);
    let conflict: string | null = null;
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      conflict = `Invalid mapped row (${issue.path.join(".") || "data"}): ${issue.message}`;
    } else {
      const data: ImportRowData = parsed.data;
      const schedule = resolveSchedule(data);
      if (schedule.some((item) => item.amount < 0.01 || item.amount > 9_999_999_999.99)) {
        conflict = "Invalid mapped row (paymentItems): payment amounts must be positive";
      }
      const property = !conflict ? await tx.property.findFirst({
        where: importPropertyLookup(ctx, data),
        select: { id: true },
        orderBy: { id: "asc" },
      }) : null;
      if (!conflict && isDelegateRole(ctx.role) && (data.propertyId || property)) {
        // Fail closed before checking occupancy on a property outside this book.
        assertDelegatePropertyId(ctx, property?.id ?? null);
      }
      if (!conflict && data.propertyId && !property) {
        conflict = "Selected property is no longer available; review this row again";
      }
      if (!conflict && data.ejariNo) {
        if (seenEjari.has(data.ejariNo)) {
          conflict = `Duplicate ejariNo within batch: ${data.ejariNo}`;
        } else {
          const duplicate = await tx.tenancy.findFirst({
            where: { workspaceId: ctx.workspaceId, ejariNo: data.ejariNo, archivedAt: null },
            select: { propertyId: true },
          });
          if (duplicate) {
            if (isDelegateRole(ctx.role)) assertDelegatePropertyId(ctx, duplicate.propertyId);
            conflict = `Duplicate ejariNo: ${data.ejariNo} already on record`;
          }
        }
      }
      if (!conflict) {
        // Keep the same property identity for explicit choices and name lookups.
        // Match even when unitNo is absent, because commit reuses that tuple too.
        const propertyKey = property
          ? JSON.stringify(["id", property.id])
          : JSON.stringify(["new", data.community, data.building ?? null, data.unitNo ?? null]);
        const accepted = acceptedPeriodsByProperty.get(propertyKey) ?? [];
        const existing = property && await tx.tenancy.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            propertyId: property.id,
            archivedAt: null,
            startDate: { lte: new Date(data.endDate) },
            endDate: { gte: new Date(data.startDate) },
          },
          select: { id: true },
        });
        if (existing && existing.length) {
          conflict = `Overlapping tenancy dates for ${data.community} ${data.unitNo ?? ""}`.trimEnd();
          for (const tenancy of existing) overlappedTenancyIds.add(tenancy.id);
        } else if (accepted.some((other) => other.startDate <= data.endDate && other.endDate >= data.startDate)) {
          conflict = `Overlapping tenancy dates within batch for ${data.community} ${data.unitNo ?? ""}`.trimEnd();
        } else if (preservePreviewConflicts && row.status === "CONFLICT") {
          // Do not silently add a row the operator was shown as blocked.
          conflict = row.conflictReason ?? "Previously flagged; review this row again";
        } else {
          accepted.push({ startDate: data.startDate, endDate: data.endDate });
          acceptedPeriodsByProperty.set(propertyKey, accepted);
        }
      }
      if (!conflict) {
        if (data.ejariNo) seenEjari.add(data.ejariNo);
        committable.push({ row, data, schedule });
      }
    }
    const status = conflict ? "CONFLICT" : row.status === "ACCEPTED" ? "ACCEPTED" : "PENDING";
    if (row.status !== status || row.conflictReason !== conflict) {
      await tx.importRow.update({
        where: { id: row.id },
        data: { status, conflictReason: conflict },
      });
      row.status = status;
      row.conflictReason = conflict;
    }
  }
  return { rows, committable, overlappedTenancyIds };
}

/**
 * Commit (atomic): accepted rows become Property/Tenancy/PaymentItem records;
 * CONFLICT and REJECTED rows are skipped — they block the row, not the batch.
 */
export async function commitImportBatch(ctx: AuthzContext, batchId: string) {
  require_(ctx, "imports.manage");
  return prisma.$transaction(async (tx) => {
    // Serialize imports in this workspace (including two different batches)
    // before checking conflicts. The batch transition also excludes duplicate
    // submissions and rolls back automatically if any trusted write fails.
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${ctx.workspaceId} FOR NO KEY UPDATE`;
    await claimImportBatch(tx, ctx, batchId, {
      status: "COMMITTED",
      committedAt: new Date(),
      reviewerId: ctx.userId,
    });
    const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    const { rows, committable, overlappedTenancyIds } = await reviewImportRows(tx, ctx, batchId, true);
    const documentRescopes: {
      documentId: string;
      from: { scopeType: string; scopeId: string | null };
      to: { scopeType: string; scopeId: string | null };
    }[] = [];

    for (const { row, data, schedule } of committable) {
      const refs: ImportRecordRef[] = [];

      const landlord = await resolveImportParty(tx, ctx, {
        kind: "OWNER",
        contactId: data.landlordContactId,
        name: data.landlordName ?? data.landlord?.name,
        fields: data.landlord,
      });
      const tenant = await resolveImportParty(tx, ctx, {
        kind: "TENANT",
        contactId: data.tenantContactId,
        name: data.tenantName ?? data.tenant?.name,
        fields: data.tenant,
      });
      if (landlord.created && landlord.id) refs.push({ type: "Contact", id: landlord.id });
      if (tenant.created && tenant.id) refs.push({ type: "Contact", id: tenant.id });

      // F6: the row supplies clientPrincipalId, so it gets the same guard
      // createProperty uses. Property.clientPrincipalId has no FK, so an
      // unvalidated value persists silently and the asset then falls outside
      // resolveClientScopeIds -- invisible to the client it belongs to.
      if (data.clientPrincipalId) {
        if (isDelegateRole(ctx.role)) {
          await assertDelegateServesClient(ctx, data.clientPrincipalId, tx);
        } else {
          const client = await tx.clientPrincipal.findUnique({
            where: { id: data.clientPrincipalId },
          });
          assertSameWorkspace(ctx, client);
        }
      }

      let property = await tx.property.findFirst({
        where: importPropertyLookup(ctx, data),
        orderBy: { id: "asc" },
      });
      if (data.propertyId && !property) {
        throw new AuthzError("Selected property is no longer available; review this row again", 422);
      }
      let createdProperty = false;
      if (!property) {
        property = await tx.property.create({
          data: {
            workspaceId: ctx.workspaceId,
            clientPrincipalId: data.clientPrincipalId ?? null,
            ownerContactId: landlord.id,
            community: data.community,
            building: data.building,
            unitNo: data.unitNo,
            propertyType: data.propertyType,
            bedrooms: data.bedrooms,
            usage: data.usage,
            plotNo: data.plotNo,
            makaniNo: data.makaniNo,
            dewaPremiseNo: data.dewaPremiseNo,
            sizeSqm: data.sizeSqm != null ? new Prisma.Decimal(data.sizeSqm) : undefined,
          },
        });
        refs.push({ type: "Property", id: property.id });
        createdProperty = true;
      }
      if (isDelegateRole(ctx.role)) {
        if (createdProperty) {
          await claimCreatedProperty(ctx, property.id, tx);
        } else {
          assertDelegatePropertyId(ctx, property.id);
        }
      }
      // Deliberately NOT back-filling ownerContactId on an existing property.
      // It reads like a label but it is a scope grant: resolveContactScopeIds
      // gives a LANDLORD persona EVERY tenancy on an owned property, broader
      // than the landlord-of-record grant beside it. Assigning ownership as a
      // side effect of importing one lease can hand an external landlord an
      // entire client's portfolio for that unit. Ownership is set explicitly
      // through updateProperty, which is capability-gated and audited.

      const contractDocId = batch.source === "DOCUMENTS" ? batch.fileDocId : null;
      const tenancy = await tx.tenancy.create({
        data: {
          workspaceId: ctx.workspaceId,
          propertyId: property.id,
          landlordContactId: landlord.id,
          tenantContactId: tenant.id,
          ejariNo: data.ejariNo ?? null,
          startDate: toUtcDateOnly(new Date(data.startDate)),
          endDate: toUtcDateOnly(new Date(data.endDate)),
          annualRent: new Prisma.Decimal(data.annualRent),
          depositAmount:
            data.depositAmount != null ? new Prisma.Decimal(data.depositAmount) : null,
          noticePeriodDays: data.noticePeriodDays ?? 90,
          paymentTermsNote: data.paymentTermsNote,
          contractDocId,
          source: batch.source === "EXCEL" ? "EXCEL" : "OCR",
        },
      });
      refs.push({ type: "Tenancy", id: tenancy.id });

      if (contractDocId) {
        const doc = await tx.document.findFirst({
          where: { id: contractDocId, workspaceId: ctx.workspaceId },
        });
        if (doc) {
          // scopeType/scopeId is permission-bearing: listDocuments and
          // contactScopedWhere resolve readability from it. Moving a document
          // that is already attached to another record would take it out of
          // that record's scope, so refuse rather than silently re-point.
          const attachedElsewhere =
            (doc.scopeType === "TENANCY" && doc.scopeId !== tenancy.id) ||
            (doc.scopeType === "PROPERTY" && doc.scopeId !== property.id);
          if (attachedElsewhere) {
            throw new AuthzError(
              "That document is already attached to another record; detach it first",
              422,
            );
          }
          const prior = { scopeType: doc.scopeType as string, scopeId: doc.scopeId };
          await tx.document.update({
            where: { id: contractDocId },
            data: { scopeType: "TENANCY", scopeId: tenancy.id },
          });
          // Remembered so rollback can put it back, and audited because a
          // scope change decides who can read the file.
          refs.push({ type: "DocumentScope", id: contractDocId, prior });
          documentRescopes.push({
            documentId: contractDocId,
            from: prior,
            to: { scopeType: "TENANCY", scopeId: tenancy.id },
          });
          await recordAudit(
            {
              workspaceId: ctx.workspaceId,
              actorType: ctx.isStaff ? "STAFF" : "USER",
              actorId: ctx.userId,
              onBehalfOfId: ctx.onBehalfOfId,
              verb: "document.rescope",
              objectType: "Document",
              objectId: contractDocId,
              payload: { from: prior, to: { scopeType: "TENANCY", scopeId: tenancy.id } },
            },
            tx,
          );
        }
      }

      for (const item of schedule) {
        const created = await tx.paymentItem.create({
          data: {
            workspaceId: ctx.workspaceId,
            tenancyId: tenancy.id,
            seq: item.seq,
            dueDate: toUtcDateOnly(new Date(item.dueDate)),
            amount: new Prisma.Decimal(item.amount),
            instrument: item.instrument ?? "CHEQUE",
            chequeNo: item.chequeNo,
            bank: item.bank,
          },
        });
        refs.push({ type: "PaymentItem", id: created.id });
      }

      await regenerateDeadlinesForTenancy(tenancy.id, tx);
      await evaluateRiskForTenancy(tenancy.id, tx);
      await tx.importRow.update({
        where: { id: row.id },
        data: { status: "ACCEPTED", createdRecordRefs: refs as unknown as Prisma.InputJsonValue },
      });
    }

    for (const tenancyId of overlappedTenancyIds) {
      await raiseTenancyOverlap(tenancyId, tx);
    }

    await recordEvidence(
      {
        workspaceId: ctx.workspaceId,
        type: "IMPORT_COMMITTED",
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        scopeType: "IMPORT_BATCH",
        scopeId: batchId,
        payload: {
          committedRows: committable.length,
          conflictRows: rows.filter((r) => r.status === "CONFLICT").length,
          documentRescopes,
        },
      },
      tx,
    );
    await recordAudit(
      {
        workspaceId: ctx.workspaceId,
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        verb: "import.commit",
        objectType: "ImportBatch",
        objectId: batchId,
      },
      tx,
    );
    return tx.importBatch.findUniqueOrThrow({ where: { id: batchId }, include: { rows: true } });
  }, IMPORT_TRANSACTION_OPTIONS);
}

/** Rollback: archive every record the batch created (restore-of-visibility safe). */
export async function rollbackImportBatch(ctx: AuthzContext, batchId: string) {
  require_(ctx, "imports.manage");
  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { rows: true },
  });
  assertSameWorkspace(ctx, batch);
  if (batch!.status !== "COMMITTED") throw new AuthzError("Only committed batches roll back", 422);

  const keptContacts: { id: string; referencedBy: string[] }[] = [];
  const documentRescopes: {
    documentId: string;
    from: { scopeType: string; scopeId: string | null };
    to: { scopeType: string; scopeId: string | null };
  }[] = [];

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${ctx.workspaceId} FOR NO KEY UPDATE`;
    const claimed = await tx.importBatch.updateMany({
      where: { id: batchId, workspaceId: ctx.workspaceId, status: "COMMITTED" },
      data: { status: "ROLLED_BACK", rolledBackAt: new Date() },
    });
    if (!claimed.count) throw new AuthzError("Only committed batches roll back", 409);
    const ownedTenancyIds = batch!.rows.flatMap((row) =>
      ((row.createdRecordRefs as unknown as ImportRecordRef[] | null) ?? [])
        .filter((ref) => ref.type === "Tenancy").map((ref) => ref.id),
    );
    // Contacts are archived in a second pass, after this batch's own properties
    // and tenancies are archived, so a batch's own rows never count as the live
    // reference that keeps its contact alive (MEDIUM-7).
    const createdContactIds: string[] = [];

    for (const row of batch!.rows) {
      const refs = (row.createdRecordRefs as unknown as ImportRecordRef[] | null) ?? [];
      for (const ref of refs) {
        if (ref.type === "Property") {
          const reused = await tx.tenancy.findFirst({
            where: { propertyId: ref.id, workspaceId: ctx.workspaceId, archivedAt: null, id: { notIn: ownedTenancyIds } },
            select: { id: true },
          });
          if (reused) throw new AuthzError("An imported property has later tenancies and cannot be rolled back.", 409);
          await tx.property.update({ where: { id: ref.id }, data: { archivedAt: new Date() } });
        } else if (ref.type === "Tenancy") {
          await tx.tenancy.update({
            where: { id: ref.id },
            data: { archivedAt: new Date(), status: "ARCHIVED" },
          });
          await tx.deadline.updateMany({
            where: { tenancyId: ref.id, status: "OPEN" },
            data: { status: "CANCELLED" },
          });
        } else if (ref.type === "PaymentItem") {
          const cancelled = await tx.paymentItem.updateMany({
            where: { id: ref.id, workspaceId: ctx.workspaceId, status: { in: ["SCHEDULED", "CANCELLED"] } },
            data: { status: "CANCELLED" },
          });
          if (!cancelled.count) throw new AuthzError("An imported payment has since changed; review it before rollback.", 409);
        } else if (ref.type === "DocumentScope" && ref.prior) {
          // Commit re-pointed this document at the new tenancy, and scopeType/
          // scopeId is what decides who can read it. Undo the move so the file
          // does not stay attached to an archived tenancy (MEDIUM-6).
          const doc = await tx.document.findFirst({
            where: { id: ref.id, workspaceId: ctx.workspaceId },
          });
          if (doc) {
            const originalTenancy = refs.find((r) => r.type === "Tenancy");
            if (!originalTenancy || doc.scopeType !== "TENANCY" || doc.scopeId !== originalTenancy.id) {
              throw new AuthzError("An imported document was reassigned after import; review it before rollback.", 409);
            }
            await tx.document.update({
              where: { id: ref.id, scopeType: "TENANCY", scopeId: originalTenancy.id },
              data: { scopeType: ref.prior.scopeType as ScopeType, scopeId: ref.prior.scopeId },
            });
            const move = {
              documentId: ref.id,
              from: { scopeType: doc.scopeType as string, scopeId: doc.scopeId },
              to: ref.prior,
            };
            documentRescopes.push(move);
            await recordAudit(
              {
                workspaceId: ctx.workspaceId,
                actorType: ctx.isStaff ? "STAFF" : "USER",
                actorId: ctx.userId,
                onBehalfOfId: ctx.onBehalfOfId,
                verb: "document.rescope",
                objectType: "Document",
                objectId: ref.id,
                payload: { ...move, reason: "import.rollback" },
              },
              tx,
            );
          }
        } else if (ref.type === "Contact") {
          createdContactIds.push(ref.id);
        }
      }
    }

    for (const contactId of new Set(createdContactIds)) {
      const referencedBy = await findContactReferences(ctx.workspaceId, contactId, tx);
      if (referencedBy.length) {
        // A later batch reused this contact, or an operator attached it
        // elsewhere. Archiving it would blank a live record's counterparty, so
        // keep it and say so on the rollback evidence event.
        keptContacts.push({ id: contactId, referencedBy });
        continue;
      }
      await tx.contact.update({ where: { id: contactId }, data: { archivedAt: new Date() } });
    }
    await recordEvidence(
      {
        workspaceId: ctx.workspaceId,
        type: "IMPORT_ROLLED_BACK",
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        scopeType: "IMPORT_BATCH",
        scopeId: batchId,
        payload: { rows: batch!.rows.length, keptContacts, documentRescopes },
      },
      tx,
    );
    await recordAudit(
      {
        workspaceId: ctx.workspaceId,
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        verb: "import.rollback",
        objectType: "ImportBatch",
        objectId: batchId,
      },
      tx,
    );
  });

  return prisma.importBatch.findUnique({ where: { id: batchId }, include: { rows: true } });
}

export async function listImportBatches(ctx: AuthzContext) {
  require_(ctx, "imports.manage");
  return prisma.importBatch.findMany({
    where: scope(ctx),
    orderBy: { createdAt: "desc" },
    include: { rows: { select: { id: true, status: true } } },
  });
}

export async function getImportBatch(ctx: AuthzContext, id: string) {
  require_(ctx, "imports.manage");
  const batch = await prisma.importBatch.findUnique({
    where: { id },
    include: { rows: true },
  });
  assertSameWorkspace(ctx, batch);
  return batch!;
}

/** Excel/CSV template parsing (T6.2). Bad rows isolated, never failing the file. */
export function parseCsvRows(csv: string): { raw: Record<string, unknown>; mapped: ImportRowData | null; error?: string }[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(",").map((c) => c.trim());
    const raw: Record<string, unknown> = {};
    headers.forEach((h, i) => (raw[h] = cells[i] ?? ""));
    try {
      const mapped: ImportRowData = {
        community: must(raw, "community"),
        building: str(raw, "building"),
        unitNo: str(raw, "unitNo"),
        propertyType: str(raw, "propertyType"),
        bedrooms: num(raw, "bedrooms"),
        ejariNo: str(raw, "ejariNo"),
        startDate: must(raw, "startDate"),
        endDate: must(raw, "endDate"),
        annualRent: mustNum(raw, "annualRent"),
        depositAmount: num(raw, "depositAmount"),
        noticePeriodDays: num(raw, "noticePeriodDays"),
        tenantName: str(raw, "tenantName"),
        landlordName: str(raw, "landlordName"),
      };
      return { raw, mapped };
    } catch (err) {
      return { raw, mapped: null, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

function must(raw: Record<string, unknown>, key: string): string {
  const v = String(raw[key] ?? "").trim();
  if (!v) throw new Error(`Missing required column ${key}`);
  return v;
}
function str(raw: Record<string, unknown>, key: string): string | undefined {
  const v = String(raw[key] ?? "").trim();
  return v || undefined;
}
function num(raw: Record<string, unknown>, key: string): number | undefined {
  const v = String(raw[key] ?? "").trim();
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Column ${key} is not a number`);
  return n;
}
function mustNum(raw: Record<string, unknown>, key: string): number {
  const n = num(raw, key);
  if (n == null) throw new Error(`Missing required column ${key}`);
  return n;
}

function collapseName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

function resolveSchedule(data: ImportRowData): NonNullable<ImportRowData["paymentItems"]> {
  if (data.paymentItems && data.paymentItems.length > 0) return data.paymentItems;
  if (!data.chequeCount || data.chequeCount <= 0) return [];
  return evenChequeSchedule({
    startDate: new Date(data.startDate),
    endDate: new Date(data.endDate),
    annualRent: data.annualRent,
    chequeCount: data.chequeCount,
  }).map((item) => ({
    seq: item.seq,
    dueDate: item.dueDate.toISOString().slice(0, 10),
    amount: item.amount,
    instrument: "CHEQUE" as const,
  }));
}

/**
 * Reuse an existing contact (explicit id, unique Emirates ID, or unique name of
 * the same kind) or create one. Multiple name matches never auto-bind — the
 * reviewer must pick. Called inside the import transaction.
 */
/**
 * Submitted in a party's contact-id field when the reviewer explicitly chose
 * "create new". Without it an empty field is indistinguishable from "no opinion",
 * and the auto-match below would silently bind an existing same-name contact --
 * the opposite of what the review screen promises. Contact identity is a scope
 * grant (contactScope.ts derives persona and client-viewer visibility from
 * tenancy parties), so a wrong merge is a cross-client read, not a cosmetic one.
 */
export const CREATE_NEW_CONTACT = "__create_new__";

/**
 * An implicit match binds an imported tenancy to a contact nobody explicitly
 * chose. That is a scope decision, so it must leave a trace: without this the
 * only audited outcome was contact.create, and a merge was invisible.
 */
async function auditPartyReuse(
  tx: Prisma.TransactionClient,
  ctx: AuthzContext,
  contactId: string,
  matchedBy: "emiratesId" | "name",
) {
  await recordAudit(
    {
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "contact.reuse",
      objectType: "Contact",
      objectId: contactId,
      payload: { matchedBy },
    },
    tx,
  );
}

async function resolveImportParty(
  tx: Prisma.TransactionClient,
  ctx: AuthzContext,
  args: {
    kind: ContactKind;
    contactId?: string;
    name?: string;
    fields?: ImportPartyFields;
  },
): Promise<{ id: string | null; created: boolean }> {
  const forceCreate = args.contactId === CREATE_NEW_CONTACT;
  if (args.contactId && !forceCreate) {
    const existing = await tx.contact.findFirst({
      where: { id: args.contactId, workspaceId: ctx.workspaceId, archivedAt: null },
    });
    if (!existing) throw new AuthzError("Contact not found", 404);
    if (existing.kind !== args.kind) {
      // Kind is load-bearing: an OWNER bound as landlord-of-record grants a
      // LANDLORD persona every lease on the property (contactScope.ts).
      throw new AuthzError("Contact is not the expected kind for this party", 422);
    }
    return { id: existing.id, created: false };
  }

  const emiratesId = args.fields?.emiratesId?.trim() || undefined;
  if (emiratesId && !forceCreate) {
    const byId = await tx.contact.findMany({
      where: { workspaceId: ctx.workspaceId, kind: args.kind, archivedAt: null, emiratesId },
    });
    if (byId.length === 1) {
      await auditPartyReuse(tx, ctx, byId[0].id, "emiratesId");
      return { id: byId[0].id, created: false };
    }
  }

  const name = args.name?.trim() ? collapseName(args.name) : undefined;
  if (name && !forceCreate) {
    const byName = await tx.contact.findMany({
      where: {
        workspaceId: ctx.workspaceId,
        kind: args.kind,
        archivedAt: null,
        name: { equals: name, mode: "insensitive" },
      },
    });
    if (byName.length === 1) {
      await auditPartyReuse(tx, ctx, byName[0].id, "name");
      return { id: byName[0].id, created: false };
    }
  }

  if (!name) return { id: null, created: false };

  const contact = await tx.contact.create({
    data: {
      workspaceId: ctx.workspaceId,
      kind: args.kind,
      name,
      emiratesId,
      email: args.fields?.email?.trim() || undefined,
      phone: args.fields?.phone?.trim() || undefined,
      nationality: args.fields?.nationality?.trim() || undefined,
      company: args.fields?.company?.trim() || undefined,
      licenseNo: args.fields?.licenseNo?.trim() || undefined,
      licensingAuthority: args.fields?.licensingAuthority?.trim() || undefined,
    },
  });
  await recordAudit(
    {
      workspaceId: ctx.workspaceId,
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      verb: "contact.create",
      objectType: "Contact",
      objectId: contact.id,
    },
    tx,
  );
  return { id: contact.id, created: true };
}
