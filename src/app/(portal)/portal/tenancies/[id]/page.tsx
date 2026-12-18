import { notFound, redirect } from "next/navigation";
import { Chip, RecordFootnote, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { formatAed } from "@/lib/money";
import { requireCtx } from "@/server/auth/request";
import { AuthzError, hasCapability, isPersonaRole } from "@/server/authz";
import { todayInDubai } from "@/server/calculators/dates";
import { excludeSettledRenewals } from "@/server/services/deadlines";
import { listDocuments, getDocumentUrl } from "@/server/services/documents";
import { listTenancyReceipts } from "@/server/services/payments";
import { paymentSummary } from "@/server/services/portalHome";
import { listOffersForTenant } from "@/server/services/renewals";
import { getTenancy } from "@/server/services/tenancies";
import { DateStamp, PaymentFocus, Schedule, UpcomingDates, portalColumns, portalLink, propertyLabel } from "../../records";
import { RecordTarget } from "@/components/record/RecordTarget";
import { AddDocument, OfferResponse } from "./TenancyForms";

type Offers = Awaited<ReturnType<typeof listOffersForTenant>>;

function Renewal({ tenancyId, offers, rent }: { tenancyId: string; offers: Offers; rent: number }) {
  const latest = offers.find((offer) => offer.canRespond) ?? offers[0];
  if (!latest) return null;
  const prior = offers.filter((offer) => offer.id !== latest.id);
  const amount = formatAed(String(latest.annualRent));
  const start = latest.proposedStartDate ?? latest.startDate;
  const status = latest.status === "ACCEPTED" ? "Accepted" : latest.status === "COUNTERED" ? "Counteroffer recorded"
    : latest.status === "WITHDRAWN" ? "Withdrawn" : "Closed";
  return (
    <Sheet label="Renewal proposal">
      <SheetHeading meta={<Chip tone={latest.canRespond ? "pending" : latest.status === "ACCEPTED" ? "onfile" : "neutral"}>
        <span id="proposal-status">{latest.canRespond ? "Awaiting your reply" : status}</span>
      </Chip>}>
        <RecordTarget id="renewal" title="Renewal proposal" describedBy="proposal-status" />
      </SheetHeading>
      <p className="text-sm text-ink-soft">{latest.party === "TENANT" ? "Your terms" : "Landlord’s terms"} · Version <span className="figure">{latest.version}</span></p>
      <dl className="my-3 flex flex-wrap gap-x-7 gap-y-3 text-[13px]">
        <div><dt className="text-ink-muted">Current annual rent</dt><dd className="figure mt-1 text-base">{formatAed(rent)}</dd></div>
        <div><dt className="text-ink-muted">Proposed annual rent</dt><dd className="figure mt-1 text-base font-semibold">{amount}</dd></div>
        <div><dt className="text-ink-muted">Payment schedule</dt><dd className="mt-1 text-base">{latest.paymentSchedule}</dd></div>
      </dl>
      <div className="space-y-1 text-sm text-ink-soft">
        {start && <p>Starts <DateStamp date={start} /></p>}
        {latest.proposedEndDate && <p>Ends <DateStamp date={latest.proposedEndDate} /></p>}
        {latest.termMonths && <p>Term · <span className="figure">{latest.termMonths}</span> months</p>}
        {latest.paymentMethod && <p>Payment method · {latest.paymentMethod}</p>}
        {latest.note && <p className="whitespace-pre-wrap">{latest.note}</p>}
      </div>
      {latest.canRespond && (
        <OfferResponse key={latest.id} tenancyId={tenancyId} offerId={latest.id}
          terms={`version ${latest.version} at ${amount} per year, with the payment schedule “${latest.paymentSchedule}”`} />
      )}
      {!!prior.length && (
        <details className="mt-3 border-t border-rule">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Earlier terms ({prior.length})</summary>
          <ol className="divide-y divide-rule text-sm">
            {prior.map((o) => <li key={o.id} className="py-2">
              <span className="figure">v{o.version}</span> · {o.party === "TENANT" ? "Your terms" : "Landlord"} · <span className="figure">{formatAed(String(o.annualRent))}</span> · {o.paymentSchedule} · {o.status[0] + o.status.slice(1).toLowerCase()}
            </li>)}
          </ol>
        </details>
      )}
    </Sheet>
  );
}

export default async function TenancyDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ lease?: string }>;
}) {
  const ctx = await requireCtx();
  if (!isPersonaRole(ctx.role)) redirect("/portal");
  const { id } = await params;
  const { lease } = await searchParams;
  const back = ctx.role === "LANDLORD" && (lease === "future" || lease === "current" || lease === "none") ? `/portal?lease=${lease}` : "/portal";
  const today = todayInDubai();
  const t = await getTenancy(ctx, id).catch((error) => {
    if (error instanceof AuthzError) notFound();
    throw error;
  });
  const [docs, offers, receipts, dates] = await Promise.all([
    listDocuments(ctx, { scopeType: "TENANCY", scopeId: id }),
    ctx.role === "TENANT" ? listOffersForTenant(ctx, id) : [],
    listTenancyReceipts(ctx, id),
    excludeSettledRenewals(ctx.workspaceId, t.deadlines.filter((d) => d.workspaceId === ctx.workspaceId && d.dueAt >= today)),
  ]);
  const files = await Promise.all(docs.map(async (doc) => ({ doc, url: (await getDocumentUrl(ctx, doc.id)).url })));
  const items = t.paymentItems.filter((item) => item.workspaceId === ctx.workspaceId);
  // Newest first. Do not replace a current receipt with an older attachment.
  const byItem = new Map<string, string>();
  for (const doc of receipts) if (doc.scopeId && !byItem.has(doc.scopeId)) byItem.set(doc.scopeId, doc.id);
  const archived = t.archivedAt || t.status === "ARCHIVED";

  return (
    <RecordScope>
      <div className="max-w-[1440px] [overflow-wrap:anywhere]">
        <a href={back} className={`${portalLink} mb-1`}><span aria-hidden>←</span> Back to portal</a>
        <WorkspaceHeader title={propertyLabel(t.property)}
          summary={<><DateStamp date={t.startDate} /> – <DateStamp date={t.endDate} /> · {t.ejariNo ? <>Ejari <span className="figure">{t.ejariNo}</span></> : "Ejari not recorded"}</>}
          actions={<Chip tone={archived ? "neutral" : "onfile"}>{archived ? "Archived" : t.status[0] + t.status.slice(1).toLowerCase().replaceAll("_", " ")}</Chip>} />
        {offers.some((offer) => offer.canRespond) && (
          <a href="#renewal" className={`${portalLink} mb-3`}>Review renewal proposal <span aria-hidden>↓</span></a>
        )}
        <div className={portalColumns}>
          <div className="min-w-0 space-y-5">
            <Sheet label="Payment schedule">
              <SheetHeading><RecordTarget id="payments" title="Payment schedule" /></SheetHeading>
              <PaymentFocus summary={paymentSummary(items, today)} today={today} />
              <div className="my-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-soft">
                <p>Annual rent <span className="figure font-semibold">{formatAed(String(t.annualRent))}</span></p>
                {t.depositAmount != null && <p>Deposit <span className="figure">{formatAed(String(t.depositAmount))}</span></p>}
              </div>
              {!!items.length && <div className="border-t border-rule"><Schedule items={items} receipts={byItem} today={today} /></div>}
              <SheetNote>Seneschal records payment status and never holds or moves funds.</SheetNote>
            </Sheet>
            {!!offers.length && <Renewal tenancyId={id} offers={offers} rent={Number(t.annualRent)} />}
          </div>
          <div className="min-w-0 space-y-5">
            <UpcomingDates dates={dates} today={today} detail />
            <Sheet label="Documents">
              <SheetHeading>
                <RecordTarget id="documents" title="Documents" describedBy="document-count" />
              </SheetHeading>
              <span className="sr-only" id="document-count">{files.length} {files.length === 1 ? "file" : "files"} on this tenancy</span>
              {files.length ? <ul className="divide-y divide-rule">
                {files.map(({ doc, url }) => (
                  <li key={doc.id} className="py-1">
                    <a href={url} target="_blank" rel="noreferrer" className={portalLink}>
                      {doc.fileName}<span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span>
                    </a>
                    <p className="text-[13px] text-ink-muted">{doc.kind[0] + doc.kind.slice(1).toLowerCase().replaceAll("_", " ")}</p>
                  </li>
                ))}
              </ul> : <SheetNote>No documents on this tenancy yet.</SheetNote>}
              {!archived && hasCapability(ctx, "tenancies.upload") && <AddDocument tenancyId={id} />}
            </Sheet>
          </div>
        </div>
        <RecordFootnote>Check the contract dates and Ejari number before using a document or responding to a proposal.</RecordFootnote>
      </div>
    </RecordScope>
  );
}
