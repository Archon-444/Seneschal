import { NextRequest, NextResponse } from "next/server";
import { attachmentHeaders } from "@/lib/downloadHeaders";
import { verifyFileUrl } from "@/server/storage";
import { getDocument, logDocumentAccess, readDocumentBytes } from "@/server/services/documents";
import { requireCtx } from "@/server/auth/request";
import { AuthzError } from "@/server/authz";
import { authorizeContractPackFile } from "@/server/services/contractPack";

// A signed URL must match the active principal and current authorization.

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const expires = req.nextUrl.searchParams.get("expires") ?? "";
  const sig = req.nextUrl.searchParams.get("sig") ?? "";

  const pack = req.nextUrl.searchParams.get("pack") ?? undefined;
  let audience;
  try {
    audience = await requireCtx();
  } catch (err) {
    if (!(err instanceof AuthzError)) throw err;
    return NextResponse.json({ error: "Sign in to download" }, { status: 401 });
  }
  if (!verifyFileUrl(id, expires, sig, audience, pack)) {
    return NextResponse.json({ error: "Link expired or invalid" }, { status: 403 });
  }
  try {
    if (pack) await authorizeContractPackFile(audience, pack, id);
    else await getDocument(audience, id);
  } catch (err) {
    if (!(err instanceof AuthzError) && !(err instanceof Error && err.name === "ArchivedDocumentError")) throw err;
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const stored = await readDocumentBytes(id);
  if (stored && stored.doc.workspaceId !== audience.workspaceId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!stored) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await logDocumentAccess({
    workspaceId: stored.doc.workspaceId,
    documentId: id,
    action: "DOWNLOADED",
    actorUserId: audience.userId,
    ip: req.headers.get("x-forwarded-for") ?? undefined,
    device: req.headers.get("user-agent") ?? undefined,
  });

  return new NextResponse(new Uint8Array(stored.data), {
    headers: attachmentHeaders(stored.doc.fileName, stored.doc.mime),
  });
}
