import { beforeEach, describe, expect, it } from "vitest";
import { makeWorkspace, prisma, resetDb, type TestActor } from "../helpers";
import * as documents from "@/server/services/documents";
import { storage, verifyFileUrl } from "@/server/storage";
import { sha256Hex } from "@/server/crypto";

// E5 ⛔ — hash at ingest, signed URLs only, access logging, insert-only ledgers.

let W: TestActor;

beforeEach(async () => {
  await resetDb();
  W = await makeWorkspace("Docs WS");
});

describe("upload pipeline (T5.1)", () => {
  it("hashes at ingest and verifies hash on download", async () => {
    const data = Buffer.from("contract body bytes");
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "TENANCY_CONTRACT",
      fileName: "contract.pdf",
      mime: "application/pdf",
      data,
    });
    expect(doc.sha256).toBe(sha256Hex(data));

    const read = await documents.readDocumentBytes(doc.id);
    expect(read!.data.equals(data)).toBe(true);
  });

  it("reconciles uncommitted staging without deleting committed evidence", async () => {
    const input = {
      workspaceId: W.workspaceId,
      scopeType: "WORKSPACE" as const,
      kind: "OTHER" as const,
      fileName: "staged.txt",
      mime: "text/plain",
      data: Buffer.from("fixture evidence"),
    };
    const abandoned = await documents.stageDocument(input);
    const saved = await documents.stageDocument(input);
    await documents.persistStagedDocument(saved);
    await documents.discardUncommittedDocuments([abandoned, saved]);
    await expect(storage().get(abandoned.storageKey)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(storage().get(saved.storageKey)).resolves.toEqual(input.data);
  });

  it("detects integrity failure when stored bytes are tampered", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "x.txt",
      mime: "text/plain",
      data: Buffer.from("original"),
    });
    const { storage } = await import("@/server/storage");
    await storage().put(doc.storageKey, Buffer.from("tampered"));
    await expect(documents.readDocumentBytes(doc.id)).rejects.toThrow(/Integrity/);
  });

  it("issues signed expiring URLs — no public URL anywhere", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "x.txt",
      mime: "text/plain",
      data: Buffer.from("x"),
    });
    const { url } = await documents.getDocumentUrl(W.ctx, doc.id);
    const parsed = new URL(url, "http://localhost:3000");
    const expires = parsed.searchParams.get("expires")!;
    const sig = parsed.searchParams.get("sig")!;
    expect(verifyFileUrl(doc.id, expires, sig, W.ctx)).toBe(true);
    expect(verifyFileUrl(doc.id, expires, sig, { ...W.ctx, userId: "another-principal" })).toBe(false);
    // expired timestamp fails
    expect(verifyFileUrl(doc.id, "100", sig, W.ctx)).toBe(false);
    // signature for another document fails
    expect(verifyFileUrl("other-doc-id", expires, sig, W.ctx)).toBe(false);
  });
});

describe("archived document access (H7)", () => {
  async function makeArchivedDoc() {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "secret.txt",
      mime: "text/plain",
      data: Buffer.from("sensitive"),
    });
    await documents.archiveDocument(W.ctx, doc.id);
    return doc;
  }

  it("getDocument throws ArchivedDocumentError for an archived doc", async () => {
    const doc = await makeArchivedDoc();
    await expect(documents.getDocument(W.ctx, doc.id)).rejects.toBeInstanceOf(
      documents.ArchivedDocumentError,
    );
  });

  it("getDocumentUrl refuses to mint a signed URL for an archived doc", async () => {
    const doc = await makeArchivedDoc();
    await expect(documents.getDocumentUrl(W.ctx, doc.id)).rejects.toBeInstanceOf(
      documents.ArchivedDocumentError,
    );
  });

  it("readDocumentBytes returns null so the signed-URL route 404s", async () => {
    const doc = await makeArchivedDoc();
    expect(await documents.readDocumentBytes(doc.id)).toBeNull();
  });

  it("audit history stays reviewable via includeArchived", async () => {
    const doc = await makeArchivedDoc();
    // getDocumentAccessLog opts into archived rows; UPLOADED + DELETED(=archive) logged.
    const log = await documents.getDocumentAccessLog(W.ctx, doc.id);
    expect(log.map((l) => l.action).sort()).toEqual(["DELETED", "UPLOADED"]);
    // explicit opt-in returns the row
    const withArchived = await documents.getDocument(W.ctx, doc.id, { includeArchived: true });
    expect(withArchived.archivedAt).not.toBeNull();
  });
});

describe("storage driver contract", () => {
  it("ingestDocument persists the canonical key returned by put()", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "key-contract.txt",
      mime: "text/plain",
      data: Buffer.from("x"),
    });
    // local driver echoes the generated key (workspaceId/uuid.ext); the blob
    // driver returns a URL — either way storageKey must round-trip through get()
    expect(doc.storageKey.startsWith(W.workspaceId + "/")).toBe(true);
    const { storage } = await import("@/server/storage");
    expect((await storage().get(doc.storageKey)).toString()).toBe("x");
  });
});

describe("access logging (T5.2)", () => {
  it("upload and view are logged with actor", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "x.txt",
      mime: "text/plain",
      data: Buffer.from("x"),
    });
    await documents.getDocumentUrl(W.ctx, doc.id);
    const log = await documents.getDocumentAccessLog(W.ctx, doc.id);
    const actions = log.map((l) => l.action).sort();
    expect(actions).toEqual(["UPLOADED", "VIEWED"]);
    expect(log.every((l) => l.actorUserId === W.ctx.userId)).toBe(true);
  });

  it("DocumentAccessLog is insert-only at the database level", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "x.txt",
      mime: "text/plain",
      data: Buffer.from("x"),
    });
    const entry = await prisma.documentAccessLog.findFirst({ where: { documentId: doc.id } });
    await expect(
      prisma.documentAccessLog.delete({ where: { id: entry!.id } }),
    ).rejects.toThrow(/insert-only/);
    await expect(
      prisma.documentAccessLog.update({ where: { id: entry!.id }, data: { action: "VIEWED" } }),
    ).rejects.toThrow(/insert-only/);
  });
});

describe("insert-only evidence ledgers", () => {
  it("EvidenceEvent rejects UPDATE and DELETE", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "x.txt",
      mime: "text/plain",
      data: Buffer.from("x"),
    });
    void doc;
    const event = await prisma.evidenceEvent.findFirst({
      where: { workspaceId: W.workspaceId },
    });
    await expect(
      prisma.evidenceEvent.update({ where: { id: event!.id }, data: { scopeId: "tamper" } }),
    ).rejects.toThrow(/insert-only/);
    await expect(prisma.evidenceEvent.delete({ where: { id: event!.id } })).rejects.toThrow(
      /insert-only/,
    );
  });

  it("AuditEvent rejects UPDATE and DELETE", async () => {
    const audit = await prisma.auditEvent.findFirst({});
    if (!audit) return;
    await expect(
      prisma.auditEvent.update({ where: { id: audit.id }, data: { verb: "tamper.verb" } }),
    ).rejects.toThrow(/insert-only/);
    await expect(prisma.auditEvent.delete({ where: { id: audit.id } })).rejects.toThrow(/insert-only/);
  });
});

describe("archive, not delete (T5.3)", () => {
  it("archive hides from default list, keeps the row, logs the action", async () => {
    const doc = await documents.uploadDocument(W.ctx, {
      scopeType: "WORKSPACE",
      kind: "OTHER",
      fileName: "x.txt",
      mime: "text/plain",
      data: Buffer.from("x"),
    });
    await documents.archiveDocument(W.ctx, doc.id);
    expect(await documents.listDocuments(W.ctx)).toHaveLength(0);
    expect(await documents.listDocuments(W.ctx, { includeArchived: true })).toHaveLength(1);
    expect(await prisma.document.count({ where: { id: doc.id } })).toBe(1);
  });
});
