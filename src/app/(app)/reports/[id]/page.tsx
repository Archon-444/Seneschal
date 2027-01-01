import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { buildClientReport, listReports } from "@/server/services/reports";
import { formatDubaiDate, formatDubaiDateTime } from "@/server/calculators/dates";
import { formatAed } from "@/lib/money";
import { Logo } from "@/components/Logo";
import { Chip, type ChipTone, RecordFootnote, RecordLinkButton, RecordScope, SheetHeading } from "@/components/record/kit";
import styles from "./report.module.css";

export default async function ReportViewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireCtx();
  const reports = await listReports(ctx);
  const report = reports.find((r) => r.id === id);
  if (!report?.clientPrincipalId || !hasCapability(ctx, "reports.generate")) notFound();
  const data = await buildClientReport(ctx, report.clientPrincipalId);

  return (
    <RecordScope>
      <div className="mx-auto max-w-5xl [overflow-wrap:anywhere]">
        <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
          <RecordLinkButton href="/reports" variant="quiet" className="mr-auto min-h-11 underline">All reports</RecordLinkButton>
          <span className="text-ink-soft max-sm:order-last">Use your browser’s print dialog to save a PDF.</span>
          <RecordLinkButton href={`/api/v1/clients/${data.client.id}/export.csv`}>Download CSV</RecordLinkButton>
        </div>

        <article className="rounded-md border border-sheet-line bg-white p-4 sm:p-8 print:border-none print:p-0">
          <header className="mb-7 border-b-2 border-ink pb-5">
            <div className="mb-4 flex items-center gap-2 font-slab text-xl font-semibold">
              <Logo decorative className="size-7" /> Seneschal
            </div>
            <h1 className="font-slab text-[28px] font-semibold leading-tight">{data.client.displayName}</h1>
            <p className="mt-1 text-sm">Monthly portfolio report · Current records as of <span className="figure">{data.generatedAt}</span></p>
            <p className="mt-1 text-ink-soft">First generated <span className="figure">{formatDubaiDateTime(report.createdAt)}</span> Dubai</p>
          </header>

          <ReportSection
            title="Properties & tenancies"
            headings={["Property", "Tenancy", "Annual rent", "Ejari"]}
            rows={data.properties.flatMap((property) => {
              const unit = [property.community, property.building, property.unitNo].filter(Boolean).join(" · ");
              if (!property.tenancies.length) return [[unit, "No tenancy on file", "—", "—"]];
              return property.tenancies.map((tenancy) => [
                unit,
                <span className="figure" key="term">{formatDubaiDate(tenancy.startDate)} – {formatDubaiDate(tenancy.endDate)}</span>,
                <span className="figure" key="rent">{formatAed(String(tenancy.annualRent))}</span>,
                tenancy.ejariNo ? <span className="figure" key="ejari">{tenancy.ejariNo}</span> : <span className="text-gap" key="missing">Missing</span>,
              ]);
            })}
          />
          <ReportSection
            title="Upcoming deadlines"
            headings={["Due", "Kind", "Property"]}
            rows={data.deadlines.map((item) => [
              <span className="figure" key="due">{formatDubaiDate(item.dueAt)}</span>, displayLabel(item.kind), item.property,
            ])}
          />
          <ReportSection
            title="Cheque register"
            headings={["Due", "Property", "Cheque", "Amount", "Status"]}
            rows={data.payments.map((item) => [
              <span className="figure" key="due">{formatDubaiDate(item.dueDate)}</span>,
              item.property,
              <span className="figure" key="reference">{item.chequeNo ?? item.seq}</span>,
              <span className="figure" key="amount">{formatAed(item.amount)}</span>,
              <Status key="status" value={item.status} />,
            ])}
          />
          <ReportSection
            title="Open proof requests"
            headings={["Title", "Due", "Status"]}
            rows={data.proofRequests.map((item) => [
              item.title,
              <span className="figure" key="due">{item.dueAt ? formatDubaiDate(item.dueAt) : "—"}</span>,
              <Status key="status" value={item.status} />,
            ])}
          />
          <ReportSection
            title="Risk flags"
            headings={["Raised", "Code", "Severity"]}
            rows={data.riskFlags.map((item) => [
              <span className="figure" key="raised">{formatDubaiDate(item.raisedAt)}</span>,
              displayLabel(item.code),
              <Status key="severity" value={item.severity} />,
            ])}
          />
          <section>
            <SheetHeading className="print:break-after-avoid">Missing documents</SheetHeading>
            {data.missingDocuments.length === 0 ? (
              <p className="text-sm text-onfile">Nothing missing.</p>
            ) : (
              <ul className="list-disc pl-5 text-sm">
                {data.missingDocuments.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            )}
          </section>
          <RecordFootnote>
            This report uses supplied records. Review rule-based calculations before acting.
            Seneschal holds no funds and provides no legal advice.
          </RecordFootnote>
        </article>
      </div>
    </RecordScope>
  );
}

function displayLabel(value: string) {
  return value.charAt(0) + value.slice(1).toLowerCase().replaceAll("_", " ");
}

const tones: Record<string, ChipTone> = {
  CRITICAL: "gap", LATE: "gap", REJECTED: "gap", OVERDUE: "gap", BOUNCED: "gap",
  WARN: "pending", REQUESTED: "pending", SENT: "pending", SUBMITTED: "pending", WAITING_PROOF: "pending",
  RECEIVED: "onfile", DEPOSITED: "onfile", CLEARED: "onfile",
};

function Status({ value }: { value: string }) {
  return <Chip tone={tones[value]}>{displayLabel(value)}</Chip>;
}

function ReportSection({ title, headings, rows }: { title: string; headings: string[]; rows: ReactNode[][] }) {
  return (
    <section className="mb-7">
      <SheetHeading className="print:break-after-avoid">{title}</SheetHeading>
      {rows.length === 0 ? <p className="text-sm text-ink-soft">None recorded.</p> : (
        <table aria-label={title} className={`${styles.report} w-full table-fixed text-left`}>
          <thead className="text-xs text-ink-soft">
            <tr>{headings.map((heading) => <th key={heading} scope="col" className="pb-2 font-medium">{heading}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} className="border-t border-rule align-top print:break-inside-avoid">
                {row.map((value, i) => (
                  <td key={headings[i]} className="py-2 pr-3 last:pr-0">
                    <span aria-hidden className="hidden text-xs text-ink-soft">{headings[i]}</span>
                    <div>{value}</div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
