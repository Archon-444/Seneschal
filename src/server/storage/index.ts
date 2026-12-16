import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { signPayload, verifySignature } from "../crypto";

// Private object storage (T5.1 — release blocking). No client-facing public
// URLs: files are reachable only through short-lived HMAC-signed URLs served
// by /api/v1/files, which verifies the signature and writes DocumentAccessLog.
//
// Drivers:
//  - local (dev/test): writes under .storage/
//  - blob  (production on Vercel): Vercel Blob, configured as a PRIVATE store.
//    The SDK authenticates with BLOB_READ_WRITE_TOKEN or, on a connected store,
//    BLOB_STORE_ID + VERCEL_OIDC_TOKEN (OIDC is runtime-only). The stored url is
//    not publicly fetchable. Clients still download solely through the signed,
//    access-logged /api/v1/files route with SHA-256 re-verified.

export interface StorageDriver {
  /** Store bytes; returns the canonical storage key to persist on the Document row. */
  put(key: string, data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

function localDir(): string {
  return process.env.STORAGE_LOCAL_DIR ?? ".storage";
}

function safeLocalPath(key: string): string {
  const root = resolve(localDir());
  const path = resolve(root, key);
  const relativePath = relative(root, path);
  if (isAbsolute(key) || !relativePath || isAbsolute(relativePath) ||
      relativePath === ".." || relativePath.startsWith(".." + sep)) {
    throw new Error("Invalid storage key");
  }
  return path;
}

const localDriver: StorageDriver = {
  async put(key, data) {
    const path = safeLocalPath(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
    return key;
  },
  async get(key) {
    return readFile(safeLocalPath(key));
  },
  async remove(key) {
    await unlink(safeLocalPath(key));
  },
};

const blobDriver: StorageDriver = {
  async put(key, data) {
    const { put } = await import("@vercel/blob");
    const blob = await put(key, data, {
      access: "private", // store is private; bytes reachable only via the token
      addRandomSuffix: true,
      contentType: "application/octet-stream",
      abortSignal: AbortSignal.timeout(15_000),
    });
    return blob.url;
  },
  async get(key) {
    if (!/^https:\/\//.test(key)) throw new Error("Invalid blob storage key");
    const { get } = await import("@vercel/blob");
    const result = await get(key, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error(`Blob get failed for ${key}`);
    }
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  },
  async remove(key) {
    const { del } = await import("@vercel/blob");
    await del(key, { abortSignal: AbortSignal.timeout(5_000) });
  },
};

export function storage(): StorageDriver {
  return process.env.STORAGE_DRIVER === "blob" ? blobDriver : localDriver;
}

export function newStorageKey(workspaceId: string, fileName: string): string {
  const ext = /\.[a-z0-9]{1,12}$/i.exec(fileName)?.[0].toLowerCase() ?? "";
  return `${workspaceId}/${randomUUID()}${ext}`;
}

const DEFAULT_TTL_SECONDS = 300;

type FileAudience = { userId: string; workspaceId: string };

function fileGrant(documentId: string, expires: number, audience: FileAudience, contractPackId?: string): string {
  return JSON.stringify(["file-v2", documentId, expires, audience.userId, audience.workspaceId, contractPackId ?? null]);
}

/** Build a signed, expiring, principal-bound download URL. */
export function signedFileUrl(documentId: string, audience: FileAudience, contractPackId?: string): string {
  const expires = Math.floor(Date.now() / 1000) + DEFAULT_TTL_SECONDS;
  const sig = signPayload(fileGrant(documentId, expires, audience, contractPackId));
  const params = new URLSearchParams({ expires: String(expires), sig });
  if (contractPackId) params.set("pack", contractPackId);
  return `/api/v1/files/${documentId}?${params}`;
}

export function verifyFileUrl(documentId: string, expires: string, sig: string, audience: FileAudience, contractPackId?: string): boolean {
  const exp = Number(expires);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(exp) || exp < now || exp > now + DEFAULT_TTL_SECONDS) return false;
  return verifySignature(fileGrant(documentId, exp, audience, contractPackId), sig);
}
