import { redirect } from "next/navigation";
import { Chip, RecordFootnote, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass } from "@/components/record/kit";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { formatAed } from "@/lib/money";
import { requireCtx, homePathFor } from "@/server/auth/request";
import { isPersonaRole, type AuthzContext } from "@/server/authz";
import { formatDubaiDate, todayInDubai } from "@/server/calculators/dates";
import { listDeadlines } from "@/server/services/deadlines";
import { isLandlordVerified } from "@/server/services/landlords";
import { tenanciesAwaitingTenantReply } from "@/server/services/renewals";
import { listLandlordPortalUnits, listTenantPortalTenancies, paymentSummary, type LeaseOnFile } from "@/server/services/portalHome";
import { DateStamp, PaymentFocus, Schedule, UpcomingDates, portalColumns, portalLink, propertyLabel } from "./records";

export default async function PortalHome({ searchParams }: { searchParams: Promise<{ lease?: string }> }) {
  const ctx = await requireCtx();
  if (!isPersonaRole(ctx.role)) redirect(homePathFor(ctx.role));
  const { lease } = await searchParams;
  return (
    <RecordScope>
      <div className="max-w-[1440px] [overflow-wrap:anywhere]">
        {!ctx.subjectContactId ? (
          <WorkspaceHeader title="Portal" summary="Ask your property manager to link your contact record to this account." />
        ) : ctx.role === "LANDLORD" ? <LandlordHome ctx={ctx} lease={lease} /> : <TenantHome ctx={ctx} />}
      </div>
    </RecordScope>
  );
}

async function TenantHome({ ctx }: { ctx: AuthzContext }) {
  const today = todayInDubai();
  const [tenancies, dates, pending] = await Promise.all([
    listTenantPortalTenancies(ctx), listDeadlines(ctx, { from: today }), tenanciesAwaitingTenantReply(ctx),
  ]);
  const records = tenancies.map((tenancy) => {
    const summary = paymentSummary(tenancy.paymentItems, today);
    const rank = summary.state === "bounced" || summary.state === "overdue" ? 0 : pending.has(tenancy.id) ? 1 : summary.item ? 2 : 3;
    return { tenancy, summary, rank };
  });
  // Lead with payment exceptions, then open proposals and due amounts. Keep
  // the service's newest-first ordering for tenancies without a due item.
  records.sort((a, b) => a.rank - b.rank || (a.summary.item?.dueDate.getTime() ?? 0) - (b.summary.item?.dueDate.getTime() ?? 0));
  const urgent = records.filter((record) => record.rank === 0).length;
  return (
    <>
      <WorkspaceHeader title="Tenant portal" summary={urgent
          ? `${urgent} ${urgent === 1 ? "tenancy needs" : "tenancies need"} payment review.`
          : "Your payments, renewal terms and documents."} />
      <div className={portalColumns}>
        <div className="min-w-0 space-y-5">
          {!records.length && <Sheet>
            <SheetHeading>No tenancy linked yet</SheetHeading>
            <SheetNote>Ask your property manager to check which tenancy is linked to your account.</SheetNote>
          </Sheet>}
          {records.map(({ tenancy: t, summary }) => {
            const label = propertyLabel(t.property);
            const lease = `${label}, lease starting ${formatDubaiDate(t.startDate)}`;
            const href = `/portal/tenancies/${t.id}`;
            return (
              <Sheet key={t.id} label={label}>
                <SheetHeading meta={pending.has(t.id) && <Chip tone="pending">Renewal awaiting your reply</Chip>}>
                  <a href={href} aria-label={lease} className="hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center max-sm:underline max-sm:decoration-sheet-line max-sm:underline-offset-4">{label}</a>
                </SheetHeading>
                <PaymentFocus summary={summary} today={today} />
                <dl className="my-4 flex flex-wrap gap-x-7 gap-y-3 text-[13px]">
                  <div>
                    <dt className="mb-1 text-ink-muted">Annual rent</dt>
                    <dd className="figure font-medium">{formatAed(String(t.annualRent))}</dd>
                  </div>
                  <div>
                    <dt className="mb-1 text-ink-muted">Lease term</dt>
                    <dd><DateStamp date={t.startDate} /> – <DateStamp date={t.endDate} /></dd>
                  </div>
                  <div>
                    <dt className="mb-1 text-ink-muted">Ejari</dt>
                    <dd className={t.ejariNo ? "figure" : "text-ink-soft"}>{t.ejariNo || "Not recorded"}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-rule pt-3">
                  <a href={pending.has(t.id) ? `${href}#renewal` : href} className={recordButtonClass("primary", "sm:min-h-11")}>
                    {pending.has(t.id) ? "Review renewal" : "Open tenancy"}<span className="sr-only"> for {lease}</span> <span aria-hidden>→</span>
                  </a>
                  {!!t.paymentItems.length && (
                    <details className="group max-w-full open:w-full">
                      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
                        <span className="group-open:hidden">Show payment schedule</span>
                        <span className="hidden group-open:inline">Hide payment schedule</span>
                        <span className="sr-only"> for {lease}</span>
                      </summary>
                      <Schedule items={t.paymentItems} today={today} />
                    </details>
                  )}
                </div>
              </Sheet>
            );
          })}
        </div>
        <UpcomingDates dates={dates} today={today} />
      </div>
      <RecordFootnote>Seneschal records payment status and never holds or moves funds. Contact your property manager if a payment looks incorrect.</RecordFootnote>
    </>
  );
}

const leaseLabel = {
  current: "Current lease on file", future: "Future lease on file", none: "No current lease on file",
};
const filters = [["all", "All units"], ["current", "Current"], ["future", "Future"], ["none", "No current or future lease"]] as const;

async function LandlordHome({ ctx, lease }: { ctx: AuthzContext; lease?: string }) {
  const today = todayInDubai();
  const [units, dates, verified] = await Promise.all([
    listLandlordPortalUnits(ctx, today),
    listDeadlines(ctx, { from: today }),
    isLandlordVerified(ctx.workspaceId, ctx.subjectContactId),
  ]);
  const selected = filters.find(([value]) => value === lease)?.[0] ?? "all";
  const counts: Record<"all" | LeaseOnFile, number> = { all: units.length, current: 0, future: 0, none: 0 };
  for (const unit of units) counts[unit.leaseState]++;
  const visible = units.filter((unit) => selected === "all" || unit.leaseState === selected);
  return (
    <>
      <WorkspaceHeader
        title="Landlord portal"
        summary={units.length ? <>
          <span className="figure font-semibold">{counts.current}</span> of <span className="figure font-semibold">{units.length}</span> owned {units.length === 1 ? "unit has" : "units have"} a current lease on file.
        </> : "Lease records and dates for your properties."}
        actions={verified && <Chip tone="onfile">Verified landlord</Chip>}
      />
      <div className={portalColumns}>
        <Sheet label="Lease coverage" className="min-w-0">
          <SheetHeading meta={<DateStamp date={today} />}>Lease coverage</SheetHeading>
          {!units.length ? (
            <SheetNote>No owned properties are linked to your account yet. Ask your property manager to check the ownership records.</SheetNote>
          ) : (
            <>
              <div aria-hidden className="mb-2 flex h-2 gap-0.5">
                {counts.current > 0 && <span className="bg-onfile" style={{ flex: counts.current }} />}
                {counts.future > 0 && <span className="bg-pending" style={{ flex: counts.future }} />}
                {counts.none > 0 && <span className="bg-sheet-line" style={{ flex: counts.none }} />}
              </div>
              <WorkspaceFilters label="Filter by lease coverage" items={filters.map(([value, label]) => ({
                href: value === "all" ? "/portal" : `/portal?lease=${value}`, label, active: selected === value, count: counts[value],
              }))} />
              {!visible.length ? (
                <div>
                  <SheetNote>No units match this lease filter.</SheetNote>
                  <a href="/portal" className={portalLink}>Show all units</a>
                </div>
              ) : (
                <table aria-label="Owned units" className="w-full border-collapse text-left text-sm max-lg:block">
                  <thead className="text-xs text-ink-muted max-lg:sr-only">
                    <tr><th scope="col" className="pb-2 font-medium">Property</th><th scope="col" className="pb-2 font-medium">Lease status</th></tr>
                  </thead>
                  <tbody className="max-lg:block">
                    {visible.map((unit) => {
                      const label = propertyLabel(unit);
                      const type = [unit.propertyType, unit.bedrooms === 0 ? "Studio" : unit.bedrooms && `${unit.bedrooms} ${unit.bedrooms === 1 ? "bedroom" : "bedrooms"}`].filter(Boolean).join(" · ");
                      return (
                        <tr key={unit.id} className="border-t border-rule max-lg:block max-lg:py-3">
                          <th scope="row" className="text-left align-top font-semibold max-lg:block lg:py-3 lg:pr-4">
                            {unit.lease ? (
                              <a href={`/portal/tenancies/${unit.lease.id}${selected === "all" ? "" : `?lease=${selected}`}`}
                                className="block min-h-11 hover:underline">
                                <span className="underline decoration-sheet-line underline-offset-4">{label}</span> <span aria-hidden>→</span>
                                {type && <span className="mt-1 block text-[13px] font-normal text-ink-muted">{type}</span>}
                              </a>
                            ) : <>{label}{type && <span className="mt-1 block text-[13px] font-normal text-ink-muted">{type}</span>}</>}
                          </th>
                          <td className="align-top max-lg:mt-2 max-lg:block lg:w-52 lg:py-3">
                            <Chip tone={unit.leaseState === "current" ? "onfile" : unit.leaseState === "future" ? "pending" : "neutral"}>
                              {leaseLabel[unit.leaseState]}
                            </Chip>
                            <p className="mt-1 text-[13px] text-ink-soft">
                              {unit.lease ? unit.leaseState === "current"
                                ? <>Ends <DateStamp date={unit.lease.endDate} /></>
                                : <>Starts <DateStamp date={unit.lease.startDate} /></>
                                : "No future lease recorded"}
                            </p>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </>
          )}
          <SheetNote className="mt-3 border-t border-rule pt-3">Lease dates alone cannot confirm whether a unit is occupied.</SheetNote>
        </Sheet>
        <UpcomingDates dates={dates} today={today} lease={selected} units={new Map(units.map((u) => [u.id, propertyLabel(u)]))} />
      </div>
    </>
  );
}
