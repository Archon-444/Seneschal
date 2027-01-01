import Link from "next/link";
import { Chip, Figure, RecordLinkButton } from "@/components/record/kit";
import { renewalActionLinkText, type RenewalActionAccess } from "@/lib/renewalActionCopy";
import { formatDubaiDate } from "@/server/calculators/dates";
import type { PipelineRow } from "@/server/services/renewals";
import { RenewalRow } from "./RenewalRow";

export function hasOpenNotice(row: PipelineRow) {
  return row.noticeStatus !== "SERVED" && row.stage !== "RENEWED" && row.stage !== "DECLINED";
}

function Notice({ row }: { row: PipelineRow }) {
  if (row.stage === "DECLINED") return <Chip>Declined</Chip>;
  if (row.stage === "RENEWED") return <Chip tone="onfile">Renewed</Chip>;
  if (row.noticeStatus === "SERVED") {
    return (
      <>
        <span className="lg:hidden">Renewal <span className="figure block">{formatDubaiDate(row.renewalDate)}</span></span>
        <span className="hidden lg:block">
          <Chip tone="onfile">Notice served</Chip>
        </span>
      </>
    );
  }
  const days = row.daysToGate;
  const interval = `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}`;
  return (
    <>
      <span className="block text-ink-muted lg:sr-only">Notice deadline </span>
      <span className="figure block font-medium">{formatDubaiDate(row.noticeGateAt)}</span>
      <span className={`mt-0.5 inline-flex items-center gap-1.5 text-xs ${days < 0 ? "text-gap" : "text-ink-soft"}`}>
        <span aria-hidden className={`size-1.5 shrink-0 ${days < 0 ? "bg-gap" : "bg-gate-open"}`} />
        {days < 0 ? `${interval} late` : days === 0 ? "Due today" : `In ${interval}`}
      </span>
    </>
  );
}

function Position({ row }: { row: PipelineRow }) {
  if (row.gapPct == null) return <>No source yet</>;
  const gap = Math.round(row.gapPct * 100);
  return (
    <>
      {row.gapPct === 0 ? "At or above index" : <><span className="figure">{gap || "<1"}%</span> below</>}
      {row.isBenchmark && <span className="block text-ink-soft">Benchmark</span>}
      {row.indexState === "PROVISIONAL" && <span className="block text-pending">Provisional</span>}
    </>
  );
}

function Uplift({ row }: { row: PipelineRow }) {
  return row.valueAtRisk == null ? <>No estimate</> : <Figure amount={row.valueAtRisk} />;
}

function Details({ row, compare, access }: { row: PipelineRow; compare: boolean; access: RenewalActionAccess }) {
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 text-sm [overflow-wrap:anywhere] sm:flex sm:flex-wrap sm:gap-x-7 [&_dt]:mb-1 [&_dt]:text-[13px] [&_dt]:text-ink-soft">
        <div className="col-span-2"><dt>Owner</dt><dd>{row.ownerName || "Not recorded"}</dd></div>
        <div><dt>Notice deadline</dt><dd className="figure">{formatDubaiDate(row.noticeGateAt)}</dd></div>
        <div><dt>Renewal date</dt><dd className="figure">{formatDubaiDate(row.renewalDate)}</dd></div>
        {!compare && <div className="col-span-2"><dt>Current annual rent</dt><dd><Figure amount={row.currentRent} /></dd></div>}
        {!compare && <div><dt>Index position</dt><dd><Position row={row} /></dd></div>}
        {!compare && <div className="max-sm:col-span-2"><dt>Est. uplift / year</dt><dd><Uplift row={row} /></dd></div>}
      </dl>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-ink-soft">{row.nextAction.reason}</p>
        <RecordLinkButton variant="primary" href={row.nextAction.href}>
          {renewalActionLinkText(row.nextAction, access)}
        </RecordLinkButton>
      </div>
    </>
  );
}

export function RenewalList({ rows, compare, access }: { rows: PipelineRow[]; compare: boolean; access: RenewalActionAccess }) {
  const columns = compare
    ? "grid-cols-[minmax(0,1fr)_auto_2.75rem] lg:grid-cols-[1.35fr_1fr_1fr_1fr_2.75rem]"
    : "grid-cols-[minmax(0,1fr)_auto_2.75rem] lg:grid-cols-[1.4fr_1.35fr_1fr_0.9fr_2.75rem]";
  return (
    <div className="rounded-md border border-sheet-line bg-white">
      <div aria-hidden className={`hidden items-center gap-x-4 rounded-t-md border-l-[3px] border-l-transparent bg-desk/50 py-3 pl-5 text-[13px] font-medium text-ink-soft lg:grid ${columns}`}>
        <span>Property &amp; unit</span>
        <span>{compare ? "Current annual rent" : "Next step"}</span>
        <span>{compare ? "Index position" : "Notice status"}</span>
        <span className={compare ? "text-right" : ""}>{compare ? "Est. uplift / year" : "Renewal date"}</span>
      </div>
      <ul aria-label={compare ? "Rent comparison" : "Renewal actions"} className="divide-y divide-rule lg:border-t lg:border-rule">
        {rows.map((row) => {
          const [community, ...place] = row.unit.split(" · ");
          const name = place.join(" · ") || community || "Unit";
          const action = row.nextAction;
          return (
            <RenewalRow
              key={row.tenancyId}
              unit={row.unit || "Unit"}
              columns={columns}
              details={<Details row={row} compare={compare} access={access} />}
            >
              <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <Link prefetch={false} className="relative z-10 font-semibold underline-offset-4 max-lg:inline-flex max-lg:min-h-11 max-lg:items-center hover:underline lg:text-[15px]" href={`/renewals/${row.tenancyId}`}>
                  {name}
                </Link>
                {place.length > 0 && <span className="mt-0.5 block text-[13px] text-ink-soft">{community}</span>}
              </div>
              {compare ? (
                <>
                  <div className="col-span-2 row-start-2 text-[13px] lg:col-span-1 lg:row-start-auto lg:text-sm">
                    <span className="lg:sr-only">Annual rent </span><Figure amount={row.currentRent} />
                  </div>
                  <div className="col-span-2 row-start-3 text-[13px] text-ink-soft lg:col-span-1 lg:row-start-auto lg:text-sm">
                    <span className="sr-only">Index position </span><Position row={row} />
                  </div>
                  <div className="col-start-2 row-start-1 text-right text-[13px] font-medium lg:col-start-4 lg:text-sm">
                    <span className="block text-xs font-normal text-ink-soft lg:sr-only">Est. uplift / year</span><Uplift row={row} />
                  </div>
                </>
              ) : (
                <>
                  <div className="col-span-2 row-start-2 text-sm lg:col-span-1 lg:row-start-auto">
                    <Link prefetch={false} className="relative z-10 font-medium max-lg:inline-flex max-lg:min-h-11 max-lg:items-center underline decoration-sheet-line underline-offset-[3px] hover:decoration-ink" href={action.href}>
                      {action.label}<span className="sr-only"> · {row.unit}</span>
                    </Link>
                    {action.urgency !== "NONE" && (
                      <span className={`mt-0.5 block text-xs ${action.urgency === "CRITICAL" ? "text-gap" : action.urgency === "WARN" ? "text-pending" : "text-ink-muted"}`}>
                        {{ CRITICAL: "Critical", WARN: "Needs attention", NORMAL: "Normal" }[action.urgency]}
                      </span>
                    )}
                  </div>
                  <div className="col-start-2 row-start-1 text-right text-xs lg:col-start-3 lg:text-left lg:text-[13px]">
                    <Notice row={row} />
                  </div>
                  <div className="hidden text-[13px] lg:block">
                    <span className="sr-only">Renewal date </span><span className="figure">{formatDubaiDate(row.renewalDate)}</span>
                  </div>
                </>
              )}
            </RenewalRow>
          );
        })}
      </ul>
    </div>
  );
}
