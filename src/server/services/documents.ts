import { DocumentKind } from "@prisma/client";
import type { DocAccessAction, Prisma, ScopeType } from "@prisma/client";
import { prisma } from "../db";
import { type AuthzContext, AuthzError, isDelegateRole, require_, scope } from "../authz";
import { resolveClientScopeIds, scopeMatchClauses } from "./clientScope";
import { assertReadable, contactScopedWhere } from "./contactScope";
import { assertDelegatePropertyId, clientSetScopedWhere, propertyIdOfScope } from "./delegateScope";
import { sha256Hex } from "../crypto";
import { newStorageKey, signedFileUrl, storage } from "../storage";
import { recordEvidence } from "../evidence";

// Documents (E5). SHA-256 at ingest; every touch goes to DocumentAccessLog
// (T5.2 — its own insert-only table, never buried in AuditEvent); downloads
// only via signed expiring URLs (T5.1).

/**
 * Thrown when a normal read path touches an archived document (H7). Archive =
 * inaccessible: byte and metadata access are revoked. Admin/audit paths that
 * legitimately need archived rows opt in via `includeArchived`.
 */
export class ArchivedDocumentError extends Error {
  readonly status = 404;
  constructor(id: string) {
    super(`Document ${id} is archived`);
    this.name = "ArchivedDocumentError";
  }
}

export interface UploadInput {
  scopeType: ScopeType;
  scopeId?: string;
  kind: DocumentKind;
  fileName: string;
  mime: string;
  data: Buffer;
}

export async function uploadDocument(ctx: AuthzContext, input: UploadInput) {
  require_(ctx, "documents.write");
  if (isDelegateRole(ctx.role)) {
    const propertyId = await propertyIdOfScope(ctx.workspaceId, input.scopeType, input.scopeId ?? null);
    assertDelegatePropertyId(ctx, propertyId);
  }
  const doc = await ingestDocument({
    workspaceId: ctx.workspaceId,
    uploadedById: ctx.userId,
    ...input,
  });
  await logDocumentAccess({
    workspaceId: ctx.workspaceId,
    documentId: doc.id,
    actorUserId: ctx.userId,
    action: "UPLOADED",
  });
  await recordEvidence({
    workspaceId: ctx.workspaceId,
    type: "DOCUMENT_UPLOADED",
    actorType: ctx.isStaff ? "STAFF" : "USER",
    actorId: ctx.userId,
    onBehalfOfId: ctx.onBehalfOfId,
    scopeType: input.scopeType,
    scopeId: input.scopeId,
    payload: { documentId: doc.id, fileName: input.fileName, sha256: doc.sha256 },
  });
  return doc;
}

type DocumentIntake = {
  workspaceId: string;
  scopeType: ScopeType;
  scopeId?: string;
  kind: DocumentKind;
  fileName: string;
  mime: string;
  data: Buffer;
  uploadedById?: string;
  secureLinkId?: string;
};

/** Put bytes outside a DB transaction; the key isn't reachable without a DB row. */
export async function stageDocument(args: DocumentIntake) {
  const sha256 = sha256Hex(args.data);
  const storageKey = await storage().put(newStorageKey(args.workspaceId, args.fileName), args.data);
  return {
    workspaceId: args.workspaceId,
    scopeType: args.scopeType,
    scopeId: args.scopeId ?? null,
    kind: args.kind,
    fileName: args.fileName,
    mime: args.mime,
    sizeBytes: args.data.length,
    storageKey,
    sha256,
    uploadedById: args.uploadedById ?? null,
    secureLinkId: args.secureLinkId ?? null,
  };
}

type StagedDocument = Awaited<ReturnType<typeof stageDocument>>;

export function persistStagedDocument(doc: StagedDocument, db: Prisma.TransactionClient = prisma) {
  // scope-audit: the caller already authorized object scope before staging.
  return db.document.create({ data: doc });
}

export async function discardUncommittedDocuments(staged: Pick<StagedDocument, "storageKey">[]) {
  const results = await Promise.allSettled(staged.map(async ({ storageKey }) => {
    // A connection loss can make the commit result uncertain. Only clean up
    // if the database confirms this freshly minted key was never referenced.
    const stored = await prisma.document.findUnique({ where: { storageKey }, select: { id: true } });
    if (!stored) await storage().remove(storageKey);
  }));
  const failures = results.filter((result) => result.status === "rejected").length;
  if (failures) console.error("[documents] staged cleanup incomplete", { failures });
}

/** Shared ingest path for previously authorized document uploads. */
export async function ingestDocument(args: DocumentIntake) {
  const doc = await stageDocument(args);
  try {
    return await persistStagedDocument(doc);
  } catch (error) {
    await discardUncommittedDocuments([doc]);
    throw error;
  }
}

export async function logDocumentAccess(args: {
  workspaceId: string;
  documentId: string;
  action: DocAccessAction;
  actorUserId?: string;
  secureLinkId?: string;
  ip?: string;
  device?: string;
}, db: Prisma.TransactionClient = prisma) {
  return db.documentAccessLog.create({
    data: {
      workspaceId: args.workspaceId,
      documentId: args.documentId,
      actorUserId: args.actorUserId ?? null,
      secureLinkId: args.secureLinkId ?? null,
      action: args.action,
      ip: args.ip ?? null,
      device: args.device ?? null,
    },
  });
}

export function parseDocumentKind(value: string | undefined) {
  return Object.values(DocumentKind).find((kind) => kind === value);
}

export async function listDocuments(
  ctx: AuthzContext,
  opts?: { scopeType?: ScopeType; scopeId?: string; kind?: DocumentKind; includeArchived?: boolean },
) {
  require_(ctx, "documents.read");
  // Documents are scope-polymorphic, so workspace filtering is not enough:
  // CLIENT_VIEWER restricts to scopes resolving to the viewer's client, and a
  // persona restricts to scopes resolving to their Contact (contactScopedWhere).
  const base = ctx.subjectContactId
    ? await contactScopedWhere(ctx, "DOCUMENT")
    : isDelegateRole(ctx.role)
      ? await clientSetScopedWhere(ctx, "DOCUMENT")
      : {
          ...scope(ctx),
          ...(ctx.clientPrincipalId
            ? { OR: scopeMatchClauses(await resolveClientScopeIds(ctx.workspaceId, ctx.clientPrincipalId)) }
            : {}),
        };
  return prisma.document.findMany({
    where: {
      ...base,
      ...(opts?.scopeType ? { scopeType: opts.scopeType } : {}),
      ...(opts?.scopeId ? { scopeId: opts.scopeId } : {}),
      ...(opts?.kind ? { kind: opts.kind } : {}),
      ...(opts?.includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getDocument(
  ctx: AuthzContext,
  id: string,
  opts?: { includeArchived?: boolean },
) {
  require_(ctx, "documents.read");
  const doc = await prisma.document.findUnique({ where: { id } });
  await assertReadable(ctx, { kind: "document", row: doc });
  // H7: archived docs are inaccessible through normal read paths (this gates
  // getDocumentUrl → no signed URLs issued for archived). Audit paths pass
  // includeArchived so an archived doc's history stays reviewable.
  if (!opts?.includeArchived && doc!.archivedAt) throw new ArchivedDocumentError(id);
  return doc!;
}

/** Issue a signed expiring URL and log the VIEW intent. */
export async function getDocumentUrl(ctx: AuthzContext, id: string, requiredScope?: ScopeType) {
  const doc = await getDocument(ctx, id);
  if (requiredScope && doc.scopeType !== requiredScope) throw new AuthzError("Not found", 404);
  await logDocumentAccess({
    workspaceId: ctx.workspaceId,
    documentId: id,
    actorUserId: ctx.userId,
    action: "VIEWED",
  });
  return { url: signedFileUrl(id, ctx), fileName: doc!.fileName, mime: doc!.mime };
}

/** Fetch bytes for a signed-URL download; verifies stored hash (T5.1 AC). */
export async function readDocumentBytes(documentId: string) {
  const doc = await prisma.document.findUnique({ where: { id: documentId } });
  if (!doc) return null;
  // H7: an archived doc serves no bytes. The signed-URL route treats null as
  // 404, so any previously-issued URL stops resolving the moment we archive
  // (app-proxied storage — the route reads bytes here, not a direct blob URL).
  if (doc.archivedAt) return null;
  const data = await storage().get(doc.storageKey);
  if (sha256Hex(data) !== doc.sha256) {
    throw new Error(`Integrity failure: stored hash mismatch for document ${documentId}`);
  }
  return { doc, data };
}

export async function archiveDocument(ctx: AuthzContext, id: string) {
  require_(ctx, "documents.write");
  await getDocument(ctx, id);
  const doc = await prisma.document.update({ where: { id }, data: { archivedAt: new Date() } });
  await logDocumentAccess({
    workspaceId: ctx.workspaceId,
    documentId: id,
    actorUserId: ctx.userId,
    action: "DELETED", // archive action logged under DELETED enum; row remains
  });
  return doc;
}

export async function getDocumentAccessLog(ctx: AuthzContext, documentId: string) {
  require_(ctx, "documents.read");
  // Audit history stays reviewable after archive (the gate is still scope-checked).
  await getDocument(ctx, documentId, { includeArchived: true });
  return prisma.documentAccessLog.findMany({
    where: { documentId },
    orderBy: { createdAt: "desc" },
  });
}
