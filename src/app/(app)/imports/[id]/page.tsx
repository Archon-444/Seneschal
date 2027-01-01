import { RecordTarget, RecordTargetLink } from "@/components/record/RecordTarget";
import { RecordActionForm } from "@/components/record/RecordActionForm";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ImportRow } from "@prisma/client";
import { AuthzError } from "@/server/authz";
import { requireCtx } from "@/server/auth/request";
import { getImportBatch } from "@/server/services/imports";
import { formatAed } from "@/lib/money";
import { formatDubaiDate, formatDubaiDateTime } from "@/server/calculators/dates";
import {
  Callout, Chip, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass,
} from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { commitBatchAction, rollbackBatchAction } from "../../actions";
import { BatchStatus, rowCount } from "../BatchStatus";

type Batch = Awaited<ReturnType<typeof getImportBatch>>;
type Rollback = NonNullable<Batch["rollback"]>;

function RollbackReview({ id, review }: { id: string; review: Rollback }) {
  const blocked = review.blockers.length > 0;
  const effects = [
    ["Tenancies to archive", review.tenancies],
    ["Properties to archive", review.properties],
    ["Contacts to archive", review.contacts],
    ["Open deadlines to cancel", review.deadlines],
    ["Scheduled payment records to cancel", review.payments],
    ["Documents to return to their previous location", review.documents],
  ] as const;
  return (
    <Sheet label="Rollback review">
      <SheetHeading>
        <RecordTarget id="rollback-review" title={blocked ? "Rollback unavailable" : "Review rollback"} className="scroll-mt-28" />
      </SheetHeading>
      {blocked ? (
        <Callout tone="gap" role="status">
          {review.blockers.map((reason, index) => <p key={index}>{reason}</p>)}
          <p className="mt-2 font-medium">This batch stays committed.</p>
        </Callout>
      ) : (
        <>
          <SheetNote>Archiving removes records from active lists. The import and evidence history stay on file.</SheetNote>
          <dl className="my-4 grid gap-x-8 text-sm md:grid-cols-2">
            {effects.map(([label, count]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 border-t border-rule py-2.5">
                <dt className="text-ink-soft">{label}</dt>
                <dd className="figure font-semibold">{count}</dd>
              </div>
            ))}
          </dl>
          <Callout>
            Properties and contacts that existed before this batch stay on file.
            {" "}<span className="figure">{review.keptContacts}</span> {review.keptContacts === 1
              ? "new contact is linked to other records and will stay active."
              : "new contacts are linked to other records and will stay active."}
            {" "}Completed deadlines and cancelled payments stay unchanged.
          </Callout>
        </>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        <a href={`/imports/${id}#review-link`} className={recordButtonClass("secondary")}>{blocked ? "Back to batch" : "Cancel"}</a>
        {!blocked && (
          <RecordActionForm save={rollbackBatchAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="reviewKey" value={review.key} />
            <RecordSubmitButton variant="danger" pendingLabel="Rolling back…">Confirm rollback</RecordSubmitButton>
          </RecordActionForm>
        )}
      </div>
    </Sheet>
  );
}

function shownDate(value: unknown) {
  if (typeof value !== "string" || !value) return "—";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? formatDubaiDate(date)
    : value;
}

function BatchRow({ row, state }: { row: ImportRow; state: Batch["status"] }) {
  const raw = row.rawJson as Record<string, unknown> | null;
  const data = (row.mappedJson ?? raw ?? {}) as Record<string, unknown>;
  const property = [data.community, data.building, data.unitNo].filter((v) => typeof v === "string" && v).join(" · ");
  const skipped = row.status === "CONFLICT" || row.status === "REJECTED";
  const committed = state === "COMMITTED";
  const rent = typeof data.annualRent === "number" && Number.isFinite(data.annualRent)
    ? formatAed(data.annualRent)
    : typeof data.annualRent === "string" && data.annualRent || "—";
  return (
    <li className={`grid min-w-0 items-center gap-x-5 gap-y-1.5 border-t border-rule py-3.5 text-sm [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_11rem_5rem] ${skipped ? "border-l-[3px] border-l-gap bg-gap-tint/50 px-3" : ""}`}>
      <div>
        {typeof raw?.csvLine === "number" && (
          <p className="mb-1 text-xs text-ink-soft">CSV line <span className="figure">{raw.csvLine}</span></p>
        )}
        <p className="font-semibold">{property || "Property details missing"}</p>
        {typeof data.ejariNo === "string" && data.ejariNo && (
          <p className="mt-1 text-xs text-ink-soft">Ejari <span className="figure">{data.ejariNo}</span></p>
        )}
      </div>
      <span className="figure text-[13px] text-ink-soft">
        <span className="sr-only">Contract dates </span>{shownDate(data.startDate)} – {shownDate(data.endDate)}
      </span>
      <span className="figure text-[13px]">
        <span className="sr-only">Annual rent </span>{rent}
      </span>
      <Chip tone={skipped ? "gap" : committed ? "onfile" : "neutral"}>
        {skipped ? "Skipped" : committed ? "Imported" : state === "ROLLED_BACK" ? "Rolled back" : "Ready"}
      </Chip>
      {skipped && <p className="font-medium text-gap lg:col-span-full">{row.conflictReason || "Check this row in the source file."}</p>}
    </li>
  );
}

export default async function ImportBatchPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ review?: string; issue?: string }>;
}) {
  const [{ id }, { review, issue }] = await Promise.all([params, searchParams]);
  const ctx = await requireCtx();
  let batch: Batch;
  try {
    batch = await getImportBatch(ctx, id, review === "rollback");
  } catch (error) {
    if (error instanceof AuthzError) notFound();
    throw error;
  }
  const committed = batch.status === "COMMITTED";
  const rolledBack = batch.status === "ROLLED_BACK";
  const pending = !committed && !rolledBack;
  const conflicts = batch.rows.filter((row) => row.status === "CONFLICT" || row.status === "REJECTED");
  const accepted = batch.rows.filter((row) => row.status !== "CONFLICT" && row.status !== "REJECTED");

  return (
    <RecordScope>
      <Link href="/imports" className="mb-2 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft underline underline-offset-4">All imports</Link>
      <WorkspaceHeader
        title={batch.source === "EXCEL" ? "CSV import" : "Document import"}
        summary={<>{rowCount(batch.rows.length)} · <span className="figure">{formatDubaiDateTime(batch.createdAt)}</span></>}
        actions={<BatchStatus status={batch.status} />}
      />
      <div className="space-y-4">
        {issue === "changed" && (
          <Callout tone="pending" role="status" title="This batch changed">
            No records were imported or archived by this request. Check the latest details before continuing.
          </Callout>
        )}
        {batch.rollback && <RollbackReview id={id} review={batch.rollback} />}
        {rolledBack && (
          <Callout tone="onfile" role="status" title="Rollback complete">
            The import history remains available. Shared contacts and pre-existing records stay on file.
          </Callout>
        )}
        {conflicts.length > 0 && (
          <Sheet label="Conflicts">
            <SheetHeading meta={<Chip tone="gap">{rowCount(conflicts.length)}</Chip>}>Conflicts</SheetHeading>
            <SheetNote className="mb-3">
              {pending ? "These rows will be skipped." : "These rows were skipped."} Correct them in the source file and upload only the corrected rows.
            </SheetNote>
            {accepted.length > 0 && (
              <a href="#accepted-rows" className="mb-2 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
                Jump to {accepted.length} {pending ? "ready" : committed ? "imported" : "rolled back"} {accepted.length === 1 ? "row" : "rows"}
              </a>
            )}
            <ul>{conflicts.map((row) => <BatchRow key={row.id} row={row} state={batch.status} />)}</ul>
            {!accepted.length && <RecordLinkButton href="/imports" className="mt-4">Upload corrected CSV</RecordLinkButton>}
          </Sheet>
        )}
        {(accepted.length > 0 || conflicts.length === 0) && (
          <Sheet>
            <SheetHeading meta={rowCount(accepted.length)}>
              <span id="accepted-rows" tabIndex={-1} className="scroll-mt-28">
                {pending ? "Ready to import" : committed ? "Imported tenancies" : "Rolled back tenancies"}
              </span>
            </SheetHeading>
            {!accepted.length && <SheetNote>This batch contains no tenancies.</SheetNote>}
            <ul>{accepted.map((row) => <BatchRow key={row.id} row={row} state={batch.status} />)}</ul>
            {pending && accepted.length > 0 && (
              <RecordActionForm save={commitBatchAction} className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="reviewKey" value={batch.reviewKey} />
                <SheetNote>We check for conflicts again when you import.</SheetNote>
                <RecordSubmitButton pendingLabel="Importing…">Import {rowCount(accepted.length)}</RecordSubmitButton>
              </RecordActionForm>
            )}
            {committed && !batch.rollback && accepted.length > 0 && (
              <div className="flex justify-end border-t border-rule pt-4">
                <RecordTargetLink id="review-link" href={`/imports/${id}?review=rollback#rollback-review`} className={recordButtonClass("secondary", "scroll-mt-24")}>
                  Review rollback
                </RecordTargetLink>
              </div>
            )}
          </Sheet>
        )}
      </div>
    </RecordScope>
  );
}
