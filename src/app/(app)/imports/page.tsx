import { EJARI_MODEL } from "@/server/extraction/ejariFields";
import { RecordActionForm } from "@/components/record/RecordActionForm";
import Link from "next/link";
import { extractionModeForWorkspace } from "@/server/config/extractionAvailability";
import { hasCapability } from "@/server/authz";
import { requireCtx } from "@/server/auth/request";
import { CSV_COLUMNS, listImportBatches } from "@/server/services/imports";
import { listExtractionJobs } from "@/server/services/extraction";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { Callout, Chip, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { importCsvAction } from "../actions";
import { EjariScan } from "../_components/EjariScan";
import { UploadForm } from "../properties/[id]/UploadForm";
import { BatchStatus, rowCount } from "./BatchStatus";

export default async function ImportsPage({ searchParams }: { searchParams: Promise<{ issue?: string }> }) {
  const ctx = await requireCtx();
  const [batches, jobs, { issue }] = await Promise.all([listImportBatches(ctx), listExtractionJobs(ctx), searchParams]);
  const mode = hasCapability(ctx, "documents.write") ? extractionModeForWorkspace(ctx.workspaceId) : "disabled";
  const reviewable = jobs.filter((j) => j.status === "EXTRACTED" || j.status === "REVIEWING");

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Import tenancies"
        summary="Review the suggested fields before adding a tenancy to the register."
        actions={<RecordLinkButton href="/onboarding/new">Add tenancy</RecordLinkButton>}
      />
      {hasCapability(ctx, "documents.write") && hasCapability(ctx, "documents.read") && (
        <EjariScan workspaceId={ctx.workspaceId} />
      )}
      <div className="space-y-4">
        <Sheet label="CSV import">
          <SheetHeading meta={
            <a
              download="seneschal-tenancies.csv"
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(CSV_COLUMNS.join(",") + "\r\n")}`}
              className={recordButtonClass("secondary")}
            >
              Download CSV template
            </a>
          }>CSV import</SheetHeading>
          <SheetNote>
            <span id="csv-guidance">
              Enter one tenancy per row. Include the community, start date, end date and annual rent in AED.
              Use <span className="figure">YYYY-MM-DD</span> for dates and omit thousands separators.
            </span>
          </SheetNote>
          <details className="mb-3 text-[13px] text-ink-soft">
            <summary className="cursor-pointer py-3 font-medium text-ink">View column names</summary>
            <div className="flex flex-wrap gap-1.5 pb-2">
              {CSV_COLUMNS.map((column) => (
                <code key={column} className="figure rounded-sm border border-rule bg-desk px-1.5 py-0.5 text-xs">{column}</code>
              ))}
            </div>
          </details>
          {issue === "empty" && (
            <Callout role="status" tone="gap">
              <span id="csv-empty">Choose a CSV with a header and at least one tenancy. No batch was created.</span>
            </Callout>
          )}
          <RecordActionForm replace={false} save={importCsvAction} className="flex flex-wrap items-end gap-3 border-t border-rule pt-4">
            <label className="flex min-w-0 max-w-full flex-[1_1_15rem] flex-col gap-1 text-[13px] font-medium">
              CSV file
              <input type="file" name="file" accept=".csv,text/csv" required
                aria-describedby={issue === "empty" ? "csv-empty csv-guidance" : "csv-guidance"}
                className="block min-h-11 w-full min-w-0 max-w-full text-sm font-normal text-ink-soft file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-md file:border file:border-sheet-line file:bg-white file:px-3 file:text-ink sm:min-h-9 sm:file:min-h-9" />
            </label>
            <RecordSubmitButton pendingLabel="Reading CSV…">Upload CSV</RecordSubmitButton>
          </RecordActionForm>
        </Sheet>

        {mode === "disabled" ? (
          <SheetNote>For other documents, use manual entry or CSV import.</SheetNote>
        ) : (
          <Sheet className="min-w-0">
            <SheetHeading>
              {mode === "mock" ? "Try extraction with a sample document" : "Extract fields from a document"}
            </SheetHeading>
            <SheetNote className="mb-3">
              {mode === "mock"
                ? "Sample mode replays recorded results from demo fixtures. Don’t upload real contracts here."
                : "This option sends your document to the configured external provider. For an Ejari certificate, you can use the scan option above to keep processing on Seneschal’s server."}
            </SheetNote>
            <UploadForm
              scopeType="WORKSPACE"
              scopeId={ctx.workspaceId}
              back="/imports"
              extractDefault
              extractLimitMb={mode === "mock" ? undefined : 10}
              defaultKind="TENANCY_CONTRACT"
            />
          </Sheet>
        )}

        {reviewable.length > 0 && (
          <Sheet>
            <SheetHeading>Documents awaiting review</SheetHeading>
            <ul className="divide-y divide-rule border-t border-rule">
              {reviewable.map((job) => (
                <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <div className="figure">{formatDubaiDateTime(job.createdAt)}</div>
                    <div className="mt-1 text-[13px] text-ink-soft">{job.model === EJARI_MODEL ? "Ejari scan" : job.model} · {job.status === "EXTRACTED" ? "Extracted" : "In review"}</div>
                  </div>
                  <RecordLinkButton href={`/imports/review/${job.id}`}>Review fields</RecordLinkButton>
                </li>
              ))}
            </ul>
          </Sheet>
        )}

        <Sheet>
          <SheetHeading>Batches</SheetHeading>
          {batches.length === 0 ? (
            <SheetNote>No import batches yet. Upload a CSV to review your first batch.</SheetNote>
          ) : (
            <ul className="divide-y divide-rule border-t border-rule">
              {batches.map((batch) => {
                const conflicts = batch.rows.filter((row) => row.status === "CONFLICT" || row.status === "REJECTED").length;
                return (
                  <li key={batch.id}>
                    <Link prefetch={false} href={`/imports/${batch.id}`} className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-4 text-sm hover:bg-desk/60">
                      <div>
                        <span className="font-semibold">{batch.source === "EXCEL" ? "CSV" : "Document"}</span> · {rowCount(batch.rows.length)}
                        <div className="figure mt-1 text-[13px] text-ink-soft">{formatDubaiDateTime(batch.createdAt)}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        {conflicts > 0 && <Chip tone="gap"><span className="figure">{conflicts}</span>{conflicts === 1 ? "conflict" : "conflicts"}</Chip>}
                        <BatchStatus status={batch.status} />
                        <span className="font-medium underline underline-offset-4">Open</span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Sheet>
      </div>
    </RecordScope>
  );
}
