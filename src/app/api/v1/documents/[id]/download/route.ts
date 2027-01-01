import { requireCtx } from "@/server/auth/request";
import { AuthzError, isPersonaRole } from "@/server/authz";
import { ArchivedDocumentError, getDocumentUrl } from "@/server/services/documents";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

// Issue only on activation. The signed files route checks the current principal
// and document again before serving bytes and recording DOWNLOADED.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (request.method === "HEAD" || request.headers.has("next-router-prefetch") ||
      [request.headers.get("purpose"), request.headers.get("sec-purpose")].some((value) => value?.includes("prefetch"))) {
    return new Response(null, { status: 204, headers });
  }
  const { id } = await params;
  try {
    const ctx = await requireCtx();
    // The portal serves tenancy files here. Receipts keep their dedicated
    // payment permission and DEPOSIT_RECEIPT_VIEWED evidence path.
    const { url } = await getDocumentUrl(ctx, id, isPersonaRole(ctx.role) ? "TENANCY" : undefined);
    // Never derive the destination from request headers or a return URL.
    if (!url.startsWith(`/api/v1/files/${encodeURIComponent(id)}?`)) throw new Error("Invalid file location");
    return new Response(null, { status: 307, headers: { ...headers, Location: url } });
  } catch (error) {
    if (error instanceof AuthzError && error.status === 401) {
      return new Response("Sign in to Seneschal and try the download again.", { status: 401, headers });
    }
    if (!(error instanceof AuthzError || error instanceof ArchivedDocumentError)) throw error;
    return new Response("This file is no longer available. Go back and refresh the document list.", { status: 404, headers });
  }
}
