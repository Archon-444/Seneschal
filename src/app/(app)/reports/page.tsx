import { RecordActionForm } from "@/components/record/RecordActionForm";
import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { listReports } from "@/server/services/reports";
import { listClients } from "@/server/services/clients";
import { RecordField, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PortfolioList, portfolioName, portfolioRow } from "../_components/PortfolioList";
import { generateReportAction } from "../actions";

const columns = "md:grid-cols-[minmax(0,1fr)_11rem_9rem]";

export default async function ReportsPage() {
  const ctx = await requireCtx();
  const [reports, clients] = await Promise.all([listReports(ctx), listClients(ctx)]);
  const names = new Map(clients.map((client) => [client.id, client.displayName]));
  // Opening a report rebuilds it from the current records and needs the same
  // permission as generating one. Readers can still review the history.
  const canGenerate = hasCapability(ctx, "reports.generate");

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Reports"
        summary={<><span className="figure">{reports.length}</span> {reports.length === 1 ? "report" : "reports"} on file · Newest first</>}
      />
      {canGenerate && (
        <Sheet className="mb-5">
          <SheetHeading>Monthly portfolio report</SheetHeading>
          {clients.length === 0 ? (
            <SheetNote>You need a client on file before you can generate a report.</SheetNote>
          ) : (
            <RecordActionForm replace={false} save={generateReportAction} checkHref="/reports" className="flex flex-wrap items-end gap-3">
              <RecordField label="Client" required className="w-full sm:max-w-md sm:flex-1">
                <select name="clientPrincipalId" className={`${recordInputClass} max-sm:!h-11`} defaultValue={clients.length === 1 ? clients[0].id : ""} required>
                  <option value="" disabled>Select a client</option>
                  {clients.map((client) => <option key={client.id} value={client.id}>{client.displayName}</option>)}
                </select>
              </RecordField>
              <RecordSubmitButton pendingLabel="Generating…">Generate report</RecordSubmitButton>
            </RecordActionForm>
          )}
        </Sheet>
      )}

      {reports.length === 0 ? (
        <Sheet>
          <SheetHeading>No reports yet</SheetHeading>
          <SheetNote>Monthly reports will appear here when they are generated.</SheetNote>
        </Sheet>
      ) : (
        <>
          <SheetHeading>Report history</SheetHeading>
          <SheetNote className="mb-3">
            {canGenerate
              ? "Opening a report shows current records. Download the CSV or print to PDF to keep a dated copy."
              : "Your role can view report history. Opening a report requires permission to generate reports."}
          </SheetNote>
          <PortfolioList
            label="Report history"
            columns={columns}
            headings={<><span>Client</span><span>Generated in Dubai</span><span>Report type</span></>}
          >
            {reports.map((report) => {
              const details = (
                <>
                  <span className={portfolioName}>{names.get(report.clientPrincipalId ?? "") ?? "Client unavailable"}</span>
                  <span className="text-[13px] text-ink-soft">
                    <span className="md:sr-only">Generated in Dubai </span>
                    <span className="figure">{formatDubaiDateTime(report.createdAt)}</span>
                  </span>
                  <span className="text-[13px] text-ink-soft">{report.kind === "client_monthly" ? "Monthly portfolio" : report.kind}</span>
                </>
              );
              return (
                <li key={report.id}>
                  {canGenerate && report.clientPrincipalId ? (
                    <Link prefetch={false} href={`/reports/${report.id}`} className={`group ${portfolioRow} ${columns}`}>
                      <span className="sr-only">Open report for </span>
                      {details}
                    </Link>
                  ) : <div className={`${portfolioRow} ${columns}`}>{details}</div>}
                </li>
              );
            })}
          </PortfolioList>
        </>
      )}
    </RecordScope>
  );
}
