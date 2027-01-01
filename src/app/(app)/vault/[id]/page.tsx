import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { EjariScan } from "../../_components/EjariScan";
import { AuthzError, hasCapability } from "@/server/authz";
import { ArchivedDocumentError, getDocument, getDocumentAccessLog } from "@/server/services/documents";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { documentDownloadHref } from "@/lib/documentDownload";
import { documentLabel, documentSize } from "@/lib/documentLabels";
import { RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass } from "@/components/record/kit";
import { RecordScopeLink } from "@/components/record/RecordScopeLink";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { vaultFilters, vaultPath, type VaultFilters } from "../filters";

export default async function DocumentDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<VaultFilters>;
}) {
  const { id } = await params;
  const { kind, includeArchived } = vaultFilters(await searchParams);
  const ctx = await requireCtx();
  const doc = await getDocument(ctx, id).catch((error) => {
    if (error instanceof AuthzError || error instanceof ArchivedDocumentError) notFound();
    throw error;
  });
  const log = await getDocumentAccessLog(ctx, id);

  return (
    <RecordScope>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <RecordLinkButton href={vaultPath(includeArchived, kind)} variant="quiet" className="mb-3">← Document vault</RecordLinkButton>
        <WorkspaceHeader title={doc.fileName}
          summary={<>{documentLabel(doc.kind)} · <span className="figure">{documentSize(doc.sizeBytes)}</span> · <RecordScopeLink ctx={ctx} scopeType={doc.scopeType} scopeId={doc.scopeId} /></>}
          actions={<a className={recordButtonClass("primary")} href={documentDownloadHref(doc.id)}>Download</a>}
        />
        {doc.kind === "EJARI_CERTIFICATE" && (doc.scopeType === "WORKSPACE" || doc.scopeType === "PROPERTY") && hasCapability(ctx, "imports.manage") && hasCapability(ctx, "documents.write") && (
          <Sheet label="Scan certificate" className="mb-4">
            <EjariScan workspaceId={ctx.workspaceId} documentId={doc.id} />
          </Sheet>
        )}
        <Sheet className="mb-4">
          <SheetHeading>File integrity</SheetHeading>
          <SheetNote>Downloads are checked against this SHA-256 fingerprint recorded at upload.</SheetNote>
          <code className="figure mt-2 block break-all text-[13px]">{doc.sha256}</code>
        </Sheet>
        <Sheet>
          <SheetHeading meta="Dubai time">Access log</SheetHeading>
          {!log.length && <SheetNote>No activity recorded.</SheetNote>}
          <ol className="divide-y divide-rule">
            {log.map((entry) => (
              <li key={entry.id} className="grid gap-x-5 gap-y-1 py-3 text-[13px] text-ink-soft md:grid-cols-[10rem_12rem_minmax(0,1fr)]">
                <span className="font-medium text-ink">{entry.action === "DELETED" ? "Archived" : documentLabel(entry.action)}{entry.secureLinkId && " via secure link"}</span>
                <time className="figure" dateTime={entry.createdAt.toISOString()}>{formatDubaiDateTime(entry.createdAt)}</time>
                <div className="figure text-xs leading-relaxed">
                  {entry.actorUserId && <p>User · {entry.actorUserId}</p>}
                  {entry.ip && <p>IP · {entry.ip}</p>}
                </div>
              </li>
            ))}
          </ol>
        </Sheet>
      </div>
    </RecordScope>
  );
}
