import Link from "next/link";
import { vaultFilters, vaultPath, type VaultFilters } from "./filters";
import { requireCtx } from "@/server/auth/request";
import { hasCapability, isDelegateRole } from "@/server/authz";
import { listDocuments } from "@/server/services/documents";
import { formatDubaiDate } from "@/server/calculators/dates";
import { documentLabel, documentSize } from "@/lib/documentLabels";
import { Chip, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass } from "@/components/record/kit";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { RecordScopeLink } from "@/components/record/RecordScopeLink";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { UploadForm } from "../properties/[id]/UploadForm";
import { archiveDocumentAction } from "../actions";

export default async function VaultPage({ searchParams }: {
  searchParams: Promise<VaultFilters & { uploaded?: string }>;
}) {
  const params = await searchParams;
  const ctx = await requireCtx();
  const { kind, includeArchived } = vaultFilters(params);
  const docs = await listDocuments(ctx, { kind, includeArchived });
  const canWrite = hasCapability(ctx, "documents.write");
  const delegate = isDelegateRole(ctx.role);
  const columns = "grid min-w-0 items-center gap-x-4 md:grid-cols-[minmax(0,1fr)_8rem_9rem_6rem]";

  return (
    <RecordScope>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <WorkspaceHeader title="Document vault" summary="Open a file to download it or check its access history." />
        {canWrite && !delegate && (
          <Sheet className="mb-5">
            <SheetHeading>Upload a workspace file</SheetHeading>
            <UploadForm scopeType="WORKSPACE" scopeId={ctx.workspaceId} back={vaultPath(includeArchived)}
              uploadedId={docs.find((doc) => !doc.archivedAt && doc.id === params.uploaded)?.id} />
          </Sheet>
        )}
        {canWrite && delegate && (
          <p className="mb-4 text-sm text-ink-soft">
            To upload a file, open Documents on an assigned{" "}
            <Link className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4" href="/properties">property</Link>.
          </p>
        )}
        <WorkspaceFilters label="Document views" items={[
          { href: vaultPath(false, kind), label: "Active", active: !includeArchived },
          { href: vaultPath(true, kind), label: "Include archived", active: includeArchived },
        ]} />
        {kind && <div className="flex flex-wrap items-center gap-4 text-sm">
          {documentLabel(kind)}
          <Link className={recordButtonClass("quiet")} href={vaultPath(includeArchived)}>Clear filter</Link>
        </div>}
        {docs.length === 0 ? (
          <Sheet>
            <SheetHeading>{kind ? "No matching documents" : includeArchived ? "The vault is empty" : "No active documents"}</SheetHeading>
            <SheetNote>{kind ? "Clear the filter to see other file types." : "Files you can access will appear here."}</SheetNote>
          </Sheet>
        ) : (
          <div className="rounded-md border border-sheet-line bg-white">
            <div aria-hidden className={`${columns} hidden border-b border-rule px-5 py-3 text-xs font-medium text-ink-soft md:grid`}>
              <span>File · {docs.length}</span><span>Record</span><span>Uploaded</span><span />
            </div>
            <ul className="divide-y divide-rule">
              {docs.map((doc) => (
                <li key={doc.id} className={`${columns} px-4 py-3 text-[13px] text-ink-soft md:px-5`}>
                  <div className="min-w-0 max-md:col-span-2">
                    {doc.archivedAt ? <p className="text-sm font-medium">{doc.fileName}</p> : (
                      <Link href={vaultPath(includeArchived, kind, doc.id)}
                        className="inline-flex min-h-11 max-w-full items-center text-sm font-semibold text-ink hover:underline max-md:underline max-md:decoration-sheet-line max-md:underline-offset-4 md:min-h-6">
                        {doc.fileName}
                      </Link>
                    )}
                    <p>{documentLabel(doc.kind)} · <span className="figure">{documentSize(doc.sizeBytes)}</span></p>
                  </div>
                  <div className="max-md:col-start-1 max-md:mt-1"><RecordScopeLink ctx={ctx} scopeType={doc.scopeType} scopeId={doc.scopeId} /></div>
                  <p className="max-md:col-start-1"><span className="md:sr-only">Uploaded </span><time className="figure" dateTime={doc.createdAt.toISOString()}>{formatDubaiDate(doc.createdAt)}</time></p>
                  <div className="justify-self-end max-md:col-start-2 max-md:row-start-2 max-md:row-end-4">
                    {doc.archivedAt ? <Chip>Archived</Chip> : canWrite && (
                      <ConfirmDialog look="record" trigger={<>Archive<span className="sr-only"> {doc.fileName}</span></>}
                        triggerClassName={recordButtonClass("quiet")} title="Archive this document?"
                        message={<>People will no longer be able to download <strong className="[overflow-wrap:anywhere]">{doc.fileName}</strong>. Its access history will be kept.</>}
                        confirmLabel="Archive document" action={archiveDocumentAction} hiddenFields={{ id: doc.id }}
                        successMessage="Document archived." />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </RecordScope>
  );
}
