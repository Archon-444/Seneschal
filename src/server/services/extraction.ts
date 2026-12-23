import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { type AuthzContext, AuthzError, assertSameWorkspace, require_, scope } from "../authz";
import { recordEvidence } from "../evidence";
import { extractionModeForWorkspace } from "../config/extractionAvailability";
import { isAllowedExternalDocument } from "../extraction/validate";
import { EJARI_MODEL, withEjariReference } from "../extraction/ejariFields";
import { getDocument, readDocumentBytes } from "./documents";
import { addImportRows, commitImportBatch, createImportBatch, type ImportRowData } from "./imports";

// Thin OCR pipeline (T6.3, decision D13). Upload → ExtractionJob → structured
// extraction with per-field confidence → human review → ImportBatch commit.
// P11: NOTHING writes to trusted records without explicit human confirm —
// the only path to commit is reviewAndCommit, which takes reviewed fields.

export interface ExtractedField {
  value: unknown;
  confidence: number; // 0..1
  source?: string; // snippet from the document
}

export type ExtractionFields = Record<string, ExtractedField>;

export interface ExtractionProvider {
  extract(args: {
    fileName: string;
    mime: string;
    data: Buffer;
  }): Promise<{ model: string; fields: ExtractionFields }>;
}

async function provider(workspaceId: string, mime: string, data: Buffer): Promise<ExtractionProvider> {
  const mode = extractionModeForWorkspace(workspaceId);
  if (mode === "disabled" || (mode !== "mock" && !isAllowedExternalDocument(mime, data))) {
    throw new Error("Extraction is not available for this document");
  }
  if (mode === "anthropic") {
    const { anthropicProvider } = await import("../extraction/anthropic");
    return anthropicProvider();
  }
  if (mode === "gemini") {
    const { geminiProvider } = await import("../extraction/gemini");
    return geminiProvider();
  }
  const { mockProvider } = await import("../extraction/mock");
  return mockProvider();
}

export async function createExtractionJob(ctx: AuthzContext, documentId: string) {
  require_(ctx, "imports.manage");
  if (extractionModeForWorkspace(ctx.workspaceId) === "disabled") {
    throw new AuthzError("Document extraction isn’t available for this workspace", 422);
  }
  const doc = await prisma.document.findUnique({ where: { id: documentId } });
  assertSameWorkspace(ctx, doc);
  return prisma.extractionJob.create({
    data: { workspaceId: ctx.workspaceId, documentId },
  });
}

/** An explicit local scan is pinned to the bundled reader even if an
 * external provider is configured or a worker picks up the job later. */
export async function scanEjari(ctx: AuthzContext, documentId: string) {
  require_(ctx, "imports.manage");
  require_(ctx, "documents.write");
  const doc = await getDocument(ctx, documentId);
  if (doc.kind !== "EJARI_CERTIFICATE") throw new AuthzError("Choose an Ejari certificate.", 422);
  if (doc.scopeType !== "WORKSPACE" && doc.scopeType !== "PROPERTY") {
    throw new AuthzError("This certificate is already attached to a record.", 422);
  }
  const job = await prisma.extractionJob.create({
    data: { workspaceId: ctx.workspaceId, documentId, model: EJARI_MODEL },
  });
  await runExtraction(job.id);
  return job.id;
}

/** Run extraction (normally via outbox/worker; callable inline in tests). */
export async function runExtraction(jobId: string) {
  const job = await prisma.extractionJob.findUnique({ where: { id: jobId } });
  if (!job || job.status !== "PENDING") return job;

  try {
    const stored = await readDocumentBytes(job.documentId);
    if (!stored || stored.doc.workspaceId !== job.workspaceId) throw new Error("Document unavailable");
    const local = job.model === EJARI_MODEL;
    if (local && (stored.doc.kind !== "EJARI_CERTIFICATE" || !isAllowedExternalDocument(stored.doc.mime, stored.data))) {
      throw new Error("Invalid certificate");
    }
    const reader = local
      ? (await import("../extraction/ejari")).ejariProvider
      : await provider(job.workspaceId, stored.doc.mime, stored.data);
    const result = await reader.extract({ fileName: stored.doc.fileName, mime: stored.doc.mime, data: stored.data });
    if (stored.doc.kind === "EJARI_CERTIFICATE") result.fields = withEjariReference(result.fields);
    if (local && !isTenancyShapedExtraction(result.fields)) throw new Error("No readable lease terms");
    const confidence: Record<string, number> = {};
    for (const [k, f] of Object.entries(result.fields)) confidence[k] = f.confidence;

    const updated = await prisma.extractionJob.update({
      where: { id: jobId },
      data: {
        status: "EXTRACTED",
        model: result.model,
        rawOutput: result.fields as unknown as Prisma.InputJsonValue,
        confidence: confidence as Prisma.InputJsonValue,
      },
    });
    await recordEvidence({
      workspaceId: job.workspaceId,
      type: "FIELD_EXTRACTED",
      actorType: "SYSTEM",
      scopeType: "IMPORT_BATCH",
      scopeId: jobId,
      payload: { documentId: job.documentId, model: result.model, fieldCount: Object.keys(result.fields).length },
    });
    return updated;
  } catch {
    console.error(`[extraction] job ${jobId} failed`);
    return prisma.extractionJob.update({ where: { id: jobId }, data: { status: "FAILED" } });
  }
}

export async function listExtractionJobs(ctx: AuthzContext) {
  require_(ctx, "imports.manage");
  return prisma.extractionJob.findMany({
    where: scope(ctx),
    orderBy: { createdAt: "desc" },
  });
}

export async function getExtractionJob(ctx: AuthzContext, id: string) {
  require_(ctx, "imports.manage");
  const job = await prisma.extractionJob.findUnique({ where: { id } });
  assertSameWorkspace(ctx, job);
  return job!;
}

/**
 * Human review → commit (P11). The reviewer sees value+confidence+source per
 * field and submits the confirmed/corrected record, which flows through the
 * same ImportBatch machinery as Excel.
 */
export async function reviewAndCommit(
  ctx: AuthzContext,
  jobId: string,
  reviewed: ImportRowData,
  corrections?: Record<string, { from: unknown; to: unknown }>,
): Promise<{
  batch: NonNullable<Awaited<ReturnType<typeof commitImportBatch>>>;
  tenancyId: string;
  propertyId: string;
}> {
  require_(ctx, "imports.manage");
  const job = await getExtractionJob(ctx, jobId);
  if (job.status !== "EXTRACTED" && job.status !== "REVIEWING") {
    throw new AuthzError(`Job is ${job.status}, not reviewable`, 422);
  }
  if (!reviewed.community?.trim() || !reviewed.startDate || !reviewed.endDate || !reviewed.annualRent) {
    throw new AuthzError("Community, start date, end date and annual rent are required", 422);
  }
  // The source document must itself look like a lease. Without this the only
  // thing standing between a quotation and a committed tenancy was a render-time
  // branch in the review page, so anything that could POST the action bypassed it.
  if (!isTenancyShapedExtraction((job.rawOutput ?? {}) as unknown as ExtractionFields)) {
    throw new AuthzError(
      "This document does not describe a tenancy (no contract term or Ejari number)",
      422,
    );
  }

  for (const [field, change] of Object.entries(corrections ?? {})) {
    await recordEvidence({
      workspaceId: ctx.workspaceId,
      type: "FIELD_CORRECTED",
      actorType: ctx.isStaff ? "STAFF" : "USER",
      actorId: ctx.userId,
      onBehalfOfId: ctx.onBehalfOfId,
      scopeType: "IMPORT_BATCH",
      scopeId: jobId,
      payload: { field, from: change.from, to: change.to },
    });
  }
  await recordEvidence({
    workspaceId: ctx.workspaceId,
    type: "FIELD_CONFIRMED",
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    scopeType: "IMPORT_BATCH",
    scopeId: jobId,
    payload: { documentId: job.documentId, fields: Object.keys(reviewed) },
  });

  const batch = await createImportBatch(ctx, "DOCUMENTS", job.documentId);
  const rows = await addImportRows(ctx, batch.id, [
    { raw: (job.rawOutput as Record<string, unknown>) ?? {}, mapped: reviewed },
  ]);
  const conflict = rows.find((r) => r.status === "CONFLICT");
  if (conflict) {
    throw new AuthzError(
      conflict.conflictReason ?? "This extraction conflicts with an existing tenancy",
      422,
    );
  }
  const committed = await commitImportBatch(ctx, batch.id);
  const refs =
    (committed!.rows[0]?.createdRecordRefs as { type: string; id: string }[] | null) ?? [];
  const tenancyId = refs.find((r) => r.type === "Tenancy")?.id;
  if (!tenancyId) throw new AuthzError("Commit created no tenancy", 422);
  const tenancy = await prisma.tenancy.findUnique({ where: { id: tenancyId } });

  await prisma.extractionJob.update({
    where: { id: jobId },
    data: {
      status: "COMMITTED",
      reviewedById: ctx.userId,
      reviewedAt: new Date(),
      importBatchId: batch.id,
    },
  });
  return { batch: committed!, tenancyId, propertyId: tenancy!.propertyId };
}

/** True when the model found a lease-shaped document (not a quote/invoice). */
/**
 * Does this extraction describe a lease, rather than a document that merely
 * mentions one?
 *
 * Requires lease-defining evidence: a term (both ends) or an Ejari number.
 * The previous OR across startDate/landlordName/tenantName/ejariNo/community
 * was too permissive — the extraction prompt asks for `community` "where
 * applicable", and most Dubai maintenance quotes name one, so a vendor quote
 * would present the full tenancy-commit form. Names and a community are things
 * a quotation, invoice or receipt legitimately carries; a term is not.
 *
 * Checked at render time (which form to offer) and again in reviewAndCommit,
 * so the guarantee does not depend on the UI.
 */
export function isTenancyShapedExtraction(fields: ExtractionFields): boolean {
  const present = (key: string) => {
    const v = fields[key]?.value;
    return v != null && String(v).trim() !== "";
  };
  return (present("startDate") && present("endDate")) || present("ejariNo");
}

export async function rejectExtraction(ctx: AuthzContext, jobId: string) {
  require_(ctx, "imports.manage");
  await getExtractionJob(ctx, jobId);
  return prisma.extractionJob.update({
    where: { id: jobId },
    data: { status: "REJECTED", reviewedById: ctx.userId, reviewedAt: new Date() },
  });
}
