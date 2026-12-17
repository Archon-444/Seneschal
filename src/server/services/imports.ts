import { Prisma, type ContactKind, type ImportSource, type ScopeType } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { sha256Hex } from "../crypto";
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
  rows: { raw: Record<string, unknown>; mapped: ImportRowData | null; error?: string }[],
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
          ...(row.mapped
            ? { mappedJson: row.mapped as unknown as Prisma.InputJsonValue }
            : { status: "REJECTED" as const, conflictReason: row.error ?? "Check the CSV columns for this row." }),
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

// IDs are UUIDs. For CSV imports, the first matching line in the operator's
// file should win a duplicate rather than a randomly ordered record.
function csvLine(row: { rawJson: Prisma.JsonValue }) {
  const line = (row.rawJson as { csvLine?: unknown } | null)?.csvLine;
  return typeof line === "number" ? line : Number.MAX_SAFE_INTEGER;
}

/** Preview and commit share the same rules; commit re-reads under its lock. */
async function reviewImportRows(
  tx: Prisma.TransactionClient, ctx: AuthzContext, batchId: string, preservePreviewConflicts = false,
) {
  const rows = await tx.importRow.findMany({
    where: { batchId, workspaceId: ctx.workspaceId },
    orderBy: { id: "asc" },
  });
  rows.sort((a, b) => csvLine(a) - csvLine(b));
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
export async function commitImportBatch(ctx: AuthzContext, batchId: string, expectedReview?: string) {
  require_(ctx, "imports.manage");
  const committed = await prisma.$transaction(async (tx) => {
    // Serialize imports in this workspace (including two different batches)
    // before checking conflicts. The batch transition also excludes duplicate
    // submissions and rolls back automatically if any trusted write fails.
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${ctx.workspaceId} FOR NO KEY UPDATE`;
    await claimImportBatch(tx, ctx, batchId, { status: "REVIEWING" });
    const { rows, committable, overlappedTenancyIds } = await reviewImportRows(tx, ctx, batchId, true);
    // Save fresh conflict reasons for the next review, but write no trusted
    // records if the browser is showing a different set of rows or statuses.
    if (expectedReview !== undefined && (expectedReview !== importReviewKey(batchId, rows) || !committable.length)) {
      return null;
    }
    const batch = await tx.importBatch.update({
      where: { id: batchId, workspaceId: ctx.workspaceId },
      data: { status: "COMMITTED", committedAt: new Date(), reviewerId: ctx.userId },
    });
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
          rejectedRows: rows.filter((r) => r.status === "REJECTED").length,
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
  if (!committed) throw new AuthzError("This batch changed. Review the rows again.", 409);
  return committed;
}

/**
 * Preview is read-only. Confirmation recomputes this plan under the workspace
 * lock. Bind the review to the record identities and their current state, so
 * a replacement or reassignment cannot pass merely because the counts match.
 */
async function rollbackPlan(
  db: Prisma.TransactionClient,
  ctx: AuthzContext,
  batch: Prisma.ImportBatchGetPayload<{ include: { rows: true } }>,
  mode: "preview" | "confirm",
) {
  assertSameWorkspace(ctx, batch);
  if (batch.status !== "COMMITTED") throw new AuthzError("Only committed batches roll back", 422);
  const { workspaceId } = ctx;
  const groups = batch.rows.map((row) => (row.createdRecordRefs as unknown as ImportRecordRef[] | null) ?? []);
  const refs = groups.flat();
  const ids = (type: ImportRecordRef["type"]) => [...new Set(refs.filter((ref) => ref.type === type).map((ref) => ref.id))];
  const propertyIds = ids("Property");
  const tenancyIds = ids("Tenancy");
  const contactIds = ids("Contact");
  const paymentIds = ids("PaymentItem");
  const documentIds = ids("DocumentScope");
  // Serialize confirmation with setPaymentSchedule before checking for any
  // payments created after the import. Preview never takes write locks.
  if (mode === "confirm" && tenancyIds.length) {
    await db.$queryRaw`SELECT id FROM "Tenancy"
      WHERE "workspaceId" = ${workspaceId} AND id IN (${Prisma.join(tenancyIds)})
      ORDER BY id FOR NO KEY UPDATE`;
  }
  const orderBy = { id: "asc" } as const;
  const [properties, tenancies, contacts, payments, laterPayment, deadlines, documents, laterTenancy, references] = await Promise.all([
    db.property.findMany({
      where: { workspaceId, id: { in: propertyIds } }, orderBy,
      select: { id: true, archivedAt: true, community: true, building: true, unitNo: true, ownerContactId: true },
    }),
    db.tenancy.findMany({
      where: { workspaceId, id: { in: tenancyIds } }, orderBy,
      select: {
        id: true, archivedAt: true, status: true, propertyId: true, startDate: true, endDate: true, annualRent: true,
        tenantContactId: true, landlordContactId: true,
      },
    }),
    db.contact.findMany({
      where: { workspaceId, id: { in: contactIds } }, orderBy,
      select: { id: true, archivedAt: true, name: true },
    }),
    db.paymentItem.findMany({
      where: { workspaceId, id: { in: paymentIds } }, orderBy,
      select: { id: true, status: true, tenancyId: true, dueDate: true, amount: true },
    }),
    db.paymentItem.findFirst({
      where: { workspaceId, tenancyId: { in: tenancyIds }, id: { notIn: paymentIds }, status: { not: "CANCELLED" } },
      select: { id: true },
    }),
    db.deadline.findMany({
      where: { workspaceId, tenancyId: { in: tenancyIds }, status: "OPEN" }, orderBy,
      select: { id: true, dueAt: true, tenancyId: true },
    }),
    db.document.findMany({
      where: { workspaceId, id: { in: documentIds } }, orderBy,
      select: { id: true, scopeType: true, scopeId: true },
    }),
    db.tenancy.findFirst({
      where: { workspaceId, propertyId: { in: propertyIds }, archivedAt: null, id: { notIn: tenancyIds } },
      select: { id: true },
    }),
    findContactReferences(workspaceId, contactIds, db, { propertyIds, tenancyIds }),
  ]);

  const blockers: string[] = [];
  if (properties.length !== propertyIds.length || tenancies.length !== tenancyIds.length || contacts.length !== contactIds.length) {
    blockers.push("A record created by this import is no longer available.");
  }
  if (laterTenancy) blockers.push("An imported property has later tenancies and cannot be rolled back.");
  if (laterPayment) blockers.push("An imported tenancy has payments added after import. Review its payment schedule before rollback.");
  const owned = new Set(tenancyIds);
  if (paymentIds.length !== payments.length || payments.some((p) =>
    !owned.has(p.tenancyId) || (p.status !== "SCHEDULED" && p.status !== "CANCELLED"))) {
    blockers.push("An imported payment has since changed. Review it before rollback.");
  }
  const moves = [];
  for (const group of groups) {
    const tenancy = group.find((ref) => ref.type === "Tenancy");
    for (const ref of group.filter((r) => r.type === "DocumentScope")) {
      const doc = documents.find((d) => d.id === ref.id);
      if (!doc || !tenancy || doc.scopeType !== "TENANCY" || doc.scopeId !== tenancy.id || !ref.prior) {
        blockers.push("An imported document was reassigned after import. Review it before rollback.");
        continue;
      }
      moves.push({ documentId: ref.id, from: { scopeType: doc.scopeType, scopeId: doc.scopeId }, to: ref.prior });
    }
  }
  const active = <T extends { archivedAt: Date | null }>(records: T[]) => records.filter((record) => !record.archivedAt);
  const activeContacts = active(contacts);
  const shared = activeContacts.filter((contact) => references.get(contact.id)?.length);
  const archive = {
    properties: active(properties).map((p) => p.id),
    tenancies: active(tenancies).map((t) => t.id),
    contacts: activeContacts.filter((contact) => !references.get(contact.id)?.length).map((contact) => contact.id),
  };
  const review = {
    key: sha256Hex(JSON.stringify([
      batch.id, batch.committedAt, groups, properties, tenancies, contacts, payments, deadlines, documents, [...references],
    ])),
    blockers,
    properties: archive.properties.length,
    tenancies: archive.tenancies.length,
    contacts: archive.contacts.length,
    keptContacts: shared.length,
    deadlines: deadlines.length,
    payments: payments.filter((p) => p.status === "SCHEDULED").length,
    documents: moves.length,
  };
  return { review, archive, moves, contactIds, tenancyIds, paymentIds };
}

/** Only apply the effects the operator reviewed. Any mismatch aborts the transaction. */
export async function rollbackImportBatch(ctx: AuthzContext, batchId: string, expectedReview = "") {
  require_(ctx, "imports.manage");
  const { workspaceId } = ctx;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR NO KEY UPDATE`;
    const batch = await tx.importBatch.findUnique({
      where: { id: batchId }, include: { rows: { orderBy: { id: "asc" } } },
    });
    assertSameWorkspace(ctx, batch);
    const { review, archive, moves, contactIds, tenancyIds, paymentIds } = await rollbackPlan(tx, ctx, batch!, "confirm");
    if (review.blockers.length) throw new AuthzError(review.blockers[0], 409);
    const changed = () => new AuthzError("The rollback has changed. Check the updated review.", 409);
    if (review.key !== expectedReview) throw changed();
    const now = new Date();
    const claimed = await tx.importBatch.updateMany({
      where: { id: batchId, workspaceId, status: "COMMITTED" },
      data: { status: "ROLLED_BACK", rolledBackAt: now },
    });
    if (!claimed.count) throw changed();

    const properties = await tx.property.updateMany({
      where: { workspaceId, id: { in: archive.properties }, archivedAt: null },
      data: { archivedAt: now },
    });
    const tenancies = await tx.tenancy.updateMany({
      where: { workspaceId, id: { in: archive.tenancies }, archivedAt: null },
      data: { archivedAt: now, status: "ARCHIVED" },
    });
    const deadlines = await tx.deadline.updateMany({
      where: { workspaceId, tenancyId: { in: tenancyIds }, status: "OPEN" },
      data: { status: "CANCELLED" },
    });
    const payments = await tx.paymentItem.updateMany({
      where: { workspaceId, id: { in: paymentIds }, status: "SCHEDULED" },
      data: { status: "CANCELLED" },
    });
    if (properties.count !== review.properties || tenancies.count !== review.tenancies ||
        deadlines.count !== review.deadlines || payments.count !== review.payments) throw changed();

    for (const move of moves) {
      const restored = await tx.document.updateMany({
        where: { workspaceId, id: move.documentId, ...move.from },
        data: { scopeType: move.to.scopeType as ScopeType, scopeId: move.to.scopeId },
      });
      if (!restored.count) throw changed();
      await recordAudit({
        workspaceId,
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        verb: "document.rescope",
        objectType: "Document",
        objectId: move.documentId,
        payload: { ...move, reason: "import.rollback" },
      }, tx);
    }

    // Check live references again after archiving this batch's own properties
    // and tenancies. Keep every shared contact and its reason on the evidence.
    const references = await findContactReferences(workspaceId, contactIds, tx);
    const keptContacts = [...references].filter(([, models]) => models.length).map(([id, referencedBy]) => ({ id, referencedBy }));
    if (archive.contacts.some((id) => references.get(id)?.length)) throw changed();
    const contacts = await tx.contact.updateMany({
      where: { workspaceId, id: { in: archive.contacts }, archivedAt: null }, data: { archivedAt: now },
    });
    if (contacts.count !== review.contacts) throw changed();
    await recordEvidence(
      {
        workspaceId: ctx.workspaceId,
        type: "IMPORT_ROLLED_BACK",
        actorType: ctx.isStaff ? "STAFF" : "USER",
        actorId: ctx.userId,
        onBehalfOfId: ctx.onBehalfOfId,
        scopeType: "IMPORT_BATCH",
        scopeId: batchId,
        payload: { rows: batch!.rows.length, keptContacts, documentRescopes: moves },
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
    return tx.importBatch.findUniqueOrThrow({ where: { id: batchId }, include: { rows: true } });
  }, { ...IMPORT_TRANSACTION_OPTIONS, isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new AuthzError("The rollback has changed. Check the updated review.", 409);
    }
    throw error;
  });
}

export async function listImportBatches(ctx: AuthzContext) {
  require_(ctx, "imports.manage");
  return prisma.importBatch.findMany({
    where: scope(ctx),
    orderBy: { createdAt: "desc" },
    include: { rows: { select: { id: true, status: true } } },
  });
}

export async function getImportBatch(ctx: AuthzContext, id: string, reviewRollback = false) {
  require_(ctx, "imports.manage");
  const batch = await prisma.importBatch.findUnique({
    where: { id },
    include: { rows: { orderBy: { id: "asc" } } },
  });
  assertSameWorkspace(ctx, batch);
  const rollback = reviewRollback && batch!.status === "COMMITTED"
    ? (await rollbackPlan(prisma, ctx, batch!, "preview")).review
    : null;
  batch!.rows.sort((a, b) => csvLine(a) - csvLine(b));
  return { ...batch!, reviewKey: importReviewKey(id, batch!.rows), rollback };
}

function importReviewKey(batchId: string, rows: { id: string; status: string; mappedJson: Prisma.JsonValue }[]) {
  return sha256Hex(JSON.stringify([batchId, rows.map(({ id, status, mappedJson }) => [id, status, mappedJson])]));
}

export const CSV_COLUMNS = [
  "community", "building", "unitNo", "ejariNo", "startDate", "endDate", "annualRent",
  "depositAmount", "noticePeriodDays", "tenantName", "landlordName", "propertyType", "bedrooms",
] as const;

// One tenancy per line. Honor spreadsheet quoting and doubled quotes so
// commas in property or party names cannot shift the later columns.
function csvCells(line: string) {
  const cells: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closed = true;
      } else if (value.trim() || closed) return null;
      else quoted = true;
    } else if (char === "," && !quoted) {
      cells.push(value.trim());
      value = "";
      closed = false;
    } else if (closed && char.trim()) return null;
    else value += char;
  }
  if (quoted) return null;
  cells.push(value.trim());
  return cells;
}

/** Excel/CSV template parsing (T6.2). Bad rows isolated, never failing the file. */
export function parseCsvRows(csv: string): { raw: Record<string, unknown>; mapped: ImportRowData | null; error?: string }[] {
  const lines = csv.split(/\r?\n/);
  if (lines.length < 2) return [];
  const headerIndex = lines.findIndex((line) => line.trim());
  if (headerIndex === -1) return [];
  const headers = csvCells(lines[headerIndex]);
  const rows = [];
  for (let i = headerIndex + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cells = csvCells(lines[i]);
    const raw: Record<string, unknown> = { csvLine: i + 1 };
    try {
      if (!headers || !cells) throw new Error("Check the quotation marks and keep each tenancy on one line.");
      if (new Set(headers).size !== headers.length) throw new Error("Use each column name only once.");
      if (cells.length > headers.length) throw new Error("Extra columns. Check commas in names and amounts.");
      for (const column of CSV_COLUMNS) {
        const index = headers.indexOf(column);
        if (index >= 0) raw[column] = cells[index] ?? "";
      }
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
      rows.push({ raw, mapped });
    } catch (err) {
      rows.push({ raw, mapped: null, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return rows;
}

function must(raw: Record<string, unknown>, key: string): string {
  const v = String(raw[key] ?? "").trim();
  if (!v) throw new Error(key in raw ? `Enter a value in ${key}.` : `Missing required column ${key}`);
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
  if (!Number.isFinite(n)) throw new Error(`Enter a number in ${key}.`);
  return n;
}
function mustNum(raw: Record<string, unknown>, key: string): number {
  const n = num(raw, key);
  if (n == null) throw new Error(key in raw ? `Enter a value in ${key}.` : `Missing required column ${key}`);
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
