import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import {
  listBenchmarks,
  listRenewalPipeline,
  type RenewalPipelineSort,
  type RenewalPipelineView,
} from "@/server/services/renewals";
import { Figure, RecordButton, RecordFootnote, recordButtonClass, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { EmptyTenancyList } from "../_components/EmptyTenancyList";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { Benchmarks } from "./Benchmarks";
import { RenewalList, hasOpenNotice } from "./RenewalList";

const VIEWS: { value: RenewalPipelineView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "urgent", label: "Urgent" },
  { value: "missing-index", label: "Missing source" },
  { value: "awaiting-evidence", label: "Awaiting evidence" },
  { value: "awaiting-tenant", label: "Awaiting tenant" },
  { value: "ready-to-complete", label: "Ready to complete" },
  { value: "completed", label: "Completed" },
];

const SORTS: { value: RenewalPipelineSort; label: string }[] = [
  { value: "notice-gate", label: "Notice deadline" },
  { value: "urgency", label: "Urgency" },
  { value: "renewal-date", label: "Renewal date" },
  { value: "uplift", label: "Estimated uplift" },
  { value: "property", label: "Property" },
];

function renewalHref(view: RenewalPipelineView, sort: RenewalPipelineSort, compare: boolean) {
  const params = new URLSearchParams();
  if (view !== "all") params.set("view", view);
  if (sort !== "urgency") params.set("sort", sort);
  if (compare) params.set("mode", "rents");
  const query = params.toString();
  return `/renewals${query ? `?${query}` : ""}`;
}

export default async function RenewalsPage({ searchParams }: {
  searchParams: Promise<{ view?: string; sort?: string; mode?: string }>;
}) {
  const ctx = await requireCtx();
  const params = await searchParams;
  const canWrite = hasCapability(ctx, "renewals.write");
  if (params.view === "benchmarks" && canWrite) return <Benchmarks entries={await listBenchmarks(ctx)} />;

  const { value: view, label: viewLabel } = VIEWS.find((item) => item.value === params.view) ?? VIEWS[0];
  const sort = SORTS.find((item) => item.value === params.sort)?.value ?? "urgency";
  const compare = params.mode === "rents";
  const rows = await listRenewalPipeline(ctx, { withinDays: 120, view, sort });
  const closing = rows.filter((row) => hasOpenNotice(row) && !row.gatePassed && row.daysToGate <= 30).length;
  const openCases = rows.filter((row) => row.stage && !["RENEWED", "DECLINED", "LAPSED"].includes(row.stage)).length;
  const estimates = rows.filter((row) => row.valueAtRisk !== null);

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Renewals"
        summary={
          <>
            <span className="figure">{rows.length}</span> {rows.length === 1 ? "renewal" : "renewals"} in view
            {compare ? (
              estimates.length ? (
                <> · Estimated annual uplift <Figure amount={estimates.reduce((sum, row) => sum + (row.valueAtRisk ?? 0), 0)} /> across <span className="figure">{estimates.length}</span> {estimates.length === 1 ? "tenancy" : "tenancies"}</>
              ) : " · No uplift estimates"
            ) : (
              <> · <span className="figure">{openCases}</span> open {openCases === 1 ? "case" : "cases"} · <span className="figure">{closing}</span> notice {closing === 1 ? "deadline" : "deadlines"} within 30 days</>
            )}
          </>
        }
        actions={
          <nav aria-label="Renewal display" className="grid w-full grid-cols-2 rounded-md border border-sheet-line bg-white p-1 sm:w-auto">
            {[false, true].map((rents) => (
              <a
                key={String(rents)}
                href={renewalHref(view, sort, rents)}
                aria-current={compare === rents ? "page" : undefined}
                className={`grid min-h-11 place-items-center rounded-sm px-2 text-[13px] font-semibold sm:min-h-9 sm:px-4 sm:text-sm ${
                  compare === rents ? "bg-ink text-white" : "hover:bg-desk"
                }`}
              >
                {rents ? "Compare rents" : "Next actions"}
              </a>
            ))}
          </nav>
        }
      />

      <div className="hidden md:block">
        <WorkspaceFilters
          label="Renewal views"
          items={VIEWS.map(({ value, label }) => ({ label, active: view === value, href: renewalHref(value, sort, compare) }))}
        />
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        {canWrite && <Link className="hidden py-2 text-sm underline underline-offset-4 md:block" href="/renewals?view=benchmarks">Community benchmarks</Link>}
        <form key={`${view}-${sort}`} method="get" className="grid w-full grid-cols-[1fr_auto] items-center gap-2 text-[13px] text-ink-soft md:ml-auto md:flex md:w-auto md:items-center">
          {compare && <input type="hidden" name="mode" value="rents" />}
          <label className="col-span-2 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-1 md:hidden">
            Show
            <select name="view" defaultValue={view} className={`${recordInputClass} !h-11`}>
              {VIEWS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="col-start-1 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-1 md:flex md:gap-2">
            Sort by
            <select name="sort" defaultValue={sort} className={`${recordInputClass} max-md:!h-11 md:!w-auto`}>
              {SORTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <RecordButton type="submit" variant="secondary" className="max-md:min-h-11">Apply</RecordButton>
        </form>
      </div>

      {rows.length ? (
        <RenewalList rows={rows} compare={compare} access={{ canWrite, canDecide: hasCapability(ctx, "renewals.decide") }} />
      ) : view === "all" ? (
        <EmptyTenancyList ctx={ctx} kind="renewals" />
      ) : (
        <Sheet>
          <SheetHeading>No matching renewals</SheetHeading>
          <SheetNote>No renewals match “{viewLabel}”. Showing all renewals keeps your current sort order.</SheetNote>
          <a href={renewalHref("all", sort, compare)} className={recordButtonClass("secondary", "mt-4")}>Show all renewals</a>
        </Sheet>
      )}

      {canWrite && <Link className="mt-3 inline-flex min-h-11 items-center text-sm underline underline-offset-4 md:hidden" href="/renewals?view=benchmarks">Community benchmarks</Link>}
      <RecordFootnote>
        Index-based position is an estimate from a recorded DLD Smart Rental Index figure under Decree No. (43) of
        2013. Seneschal is not a broker or legal adviser. Review official sources before serving a notice or agreeing terms.
      </RecordFootnote>
    </RecordScope>
  );
}
