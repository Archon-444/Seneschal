import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { getClient } from "@/server/services/clients";
import { listProperties } from "@/server/services/properties";
import { listDeadlines } from "@/server/services/deadlines";
import { listRenewalPipeline } from "@/server/services/renewals";
import { listPayments } from "@/server/services/payments";
import { formatDubaiDate, todayInDubai } from "@/server/calculators/dates";
import { formatAed } from "@/lib/money";
import { Chip, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PaymentList, PortfolioList, PropertyList, isProblemPayment, portfolioName, portfolioRow } from "../../_components/PortfolioList";

// Screen 17 — client-scoped dashboard. CLIENT_VIEWER lands here; fiduciaries
// use it as the per-client view. Scoping enforced by authz (T1.4 suite).
export default async function ClientDashboardPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const ctx = await requireCtx();

  let client;
  try {
    client = await getClient(ctx, id);
  } catch {
    notFound();
  }
  const [properties, deadlines, payments, renewalRows] = await Promise.all([
    listProperties(ctx, { clientPrincipalId: id }),
    listDeadlines(ctx, { clientPrincipalId: id }),
    listPayments(ctx),
    listRenewalPipeline(ctx, { clientPrincipalId: id }),
  ]);
  const today = todayInDubai();
  const clientPropertyIds = new Set(properties.map((p) => p.id));
  const clientPayments = payments.filter((p) => clientPropertyIds.has(p.tenancy.propertyId));
  const problemCount = clientPayments.filter(isProblemPayment).length;
  const overdue = deadlines.filter((d) => d.dueAt < today).length;
  const upcoming = deadlines.length - overdue;
  const columns = "lg:grid-cols-[minmax(0,1fr)_8rem_10rem_8rem]";

  return (
    <RecordScope>
      <a href={q ? `/clients?q=${encodeURIComponent(q)}` : "/clients"} className="mb-2 inline-flex min-h-11 items-center text-[13px] text-ink-soft underline underline-offset-2 hover:text-ink sm:min-h-6">
        {q ? "Back to client search" : "All clients"}
      </a>
      <div className="[overflow-wrap:anywhere]">
        <WorkspaceHeader
          title={client!.displayName}
          summary={
            <>
              <span className="figure">{properties.length}</span> {properties.length === 1 ? "property" : "properties"}
              {" · "}<span className="figure">{upcoming}</span> upcoming {upcoming === 1 ? "deadline" : "deadlines"}
              {" · "}<span className={overdue ? "text-gap" : ""}><span className="figure">{overdue}</span> overdue</span>
              {clientPayments.length > 0 && (
                <> · <span className={problemCount ? "text-gap" : ""}><span className="figure">{problemCount}</span> late or bounced {problemCount === 1 ? "payment" : "payments"}</span></>
              )}
            </>
          }
          actions={hasCapability(ctx, "reports.generate") && <RecordLinkButton href={`/api/v1/clients/${id}/export.csv`}>Export CSV</RecordLinkButton>}
        />
      </div>

      <section>
        <SheetHeading>Properties</SheetHeading>
        {properties.length ? <PropertyList properties={properties} /> : <Sheet><SheetNote>No properties for this client.</SheetNote></Sheet>}
      </section>

      {renewalRows.length > 0 && (
        <section className="mt-7">
          <SheetHeading>Renewals outlook</SheetHeading>
          <PortfolioList
            label="Renewals outlook"
            columns={columns}
            headings={<><span>Property &amp; unit</span><span>Notice deadline</span><span className="text-right">Est. uplift / year</span><span>Stage</span></>}
          >
            {renewalRows.map((row) => (
              <li key={row.tenancyId}>
                <Link className={`group ${portfolioRow} ${columns}`} href={`/renewals/${row.tenancyId}`} prefetch={false}>
                  <span className={portfolioName}>{row.unit || "Unit"}</span>
                  <span className="text-[13px]">
                    <span className="text-ink-soft lg:sr-only">Notice deadline </span>
                    <span className="figure">{formatDubaiDate(row.noticeGateAt)}</span>
                    <span className="block text-ink-soft">
                      {row.noticeStatus === "SERVED" ? "Notice served"
                        : row.gatePassed ? "Deadline passed"
                        : row.daysToGate === 0 ? "Due today"
                        : `In ${row.daysToGate} ${row.daysToGate === 1 ? "day" : "days"}`}
                    </span>
                  </span>
                  <span className="text-[13px] lg:text-right">
                    <span className="text-ink-soft lg:sr-only">Est. uplift / year </span>
                    {row.valueAtRisk == null ? "No estimate" : <span className="figure">{formatAed(row.valueAtRisk)}</span>}
                    {row.isBenchmark && <span className="block text-ink-soft">Benchmark</span>}
                    {row.indexState === "PROVISIONAL" && <span className="block text-pending">Provisional</span>}
                  </span>
                  <span>
                    <span className="sr-only">Stage </span>
                    <Chip tone={row.stage === "RENEWED" ? "onfile" : row.stage === "NOTICE_DUE" ? "pending" : "neutral"}>
                      {row.stage ? row.stage.toLowerCase().replaceAll("_", " ") : "No case yet"}
                    </Chip>
                  </span>
                </Link>
              </li>
            ))}
          </PortfolioList>
        </section>
      )}

      <section className="mt-7">
        <SheetHeading meta={<>Record-keeping only · <span className="figure">{clientPayments.length}</span> in schedule</>}>Payments</SheetHeading>
        {clientPayments.length ? (
          <>
            <PaymentList payments={clientPayments.slice(0, 20)} from="client" />
            {clientPayments.length > 20 && (
              <details className="mt-2">
                <summary className="cursor-pointer py-3 text-sm font-medium underline underline-offset-4">
                  More payments ({clientPayments.length - 20})
                </summary>
                <PaymentList payments={clientPayments.slice(20)} from="client" />
              </details>
            )}
          </>
        ) : (
          <Sheet><SheetNote>No payment items on file for this client.</SheetNote></Sheet>
        )}
      </section>
    </RecordScope>
  );
}
