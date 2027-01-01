import { requireCtx } from "@/server/auth/request";
import { getEvidenceFilterOptions, getEvidenceTimeline } from "@/server/services/evidenceReadModel";
import {
  APPROVED_EVIDENCE_TYPES,
  EVIDENCE_CATEGORIES,
  titleForEvidenceType,
} from "@/server/services/evidencePresenter";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { EvidenceRegister } from "@/components/record/EvidenceRegister";
import { RecordScope, RecordFootnote, Sheet, SheetHeading, recordInputClass, recordButtonClass } from "@/components/record/kit";

type EvidenceSearchParams = {
  type?: string;
  category?: string;
  actor?: string;
  from?: string;
  to?: string;
  client?: string;
  property?: string;
  tenancy?: string;
  renewal?: string;
  proof?: string;
  q?: string;
  page?: string;
  print?: string;
  event?: string;
};

function dubaiBoundary(value: string | undefined, end = false) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T${end ? "23:59:59.999" : "00:00:00.000"}+04:00`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function queryHref(current: EvidenceSearchParams, patch: Partial<EvidenceSearchParams>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...current, ...patch })) {
    if (value && key !== "page" && key !== "print") params.set(key, value);
  }
  const query = params.toString();
  return `/evidence${query ? `?${query}` : ""}`;
}

export default async function EvidencePage({ searchParams }: { searchParams: Promise<EvidenceSearchParams> }) {
  const params = await searchParams;
  const ctx = await requireCtx();
  const print = params.print === "1";
  const page = Math.max(1, Number(params.page) || 1);
  const [timeline, options] = await Promise.all([
    getEvidenceTimeline(ctx, {
      type: params.type,
      category: params.category,
      actor: params.actor,
      from: dubaiBoundary(params.from),
      to: dubaiBoundary(params.to, true),
      client: params.client,
      property: params.property,
      tenancy: params.tenancy,
      renewal: params.renewal,
      proof: params.proof,
      q: params.q,
      page: print ? 1 : page,
      pageSize: print ? 100 : 40,
      sort: print ? "asc" : "desc",
      event: params.event,
    }),
    getEvidenceFilterOptions(ctx),
  ]);
  const activeFilters = Object.entries(params).filter(([key, value]) => value && !["page", "print"].includes(key)).length;
  const categories = [
    { value: "", label: "All records" },
    ...EVIDENCE_CATEGORIES,
  ];
  const pageHref = (target: number) => {
    const search = new URLSearchParams(queryHref(params, {}).split("?")[1]);
    search.set("page", String(target));
    return `/evidence?${search}`;
  };
  const printParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value && key !== "page" && key !== "print") printParams.set(key, value);
  printParams.set("print", "1");

  return (
    <RecordScope>
      {!print && (
        <WorkspaceHeader
          title="Evidence"
          summary={<><span className="figure">{timeline.total.toLocaleString("en-AE")}</span> matching events · newest first</>}
          actions={<a href={`/evidence?${printParams}`} className={recordButtonClass("secondary")}>Print-ready view</a>}
        />
      )}

      {print && (
        <header className="mb-8 border-b border-sheet-line pb-5">
          <div className="text-[12px] font-medium text-ink-muted">Seneschal · record of activity</div>
          <h1 className="mt-2 font-slab text-[28px] font-semibold text-ink">Evidence record</h1>
          <p className="mt-2 text-sm text-ink-muted">
            Generated <span className="figure">{formatDubaiDateTime(new Date())}</span> Dubai · <span className="figure">{timeline.total}</span> matching events.
            Events appear in chronological order.
          </p>
          {timeline.totalPages > 1 && (
            <p className="mt-2 text-xs font-semibold text-pending">This bounded print view contains the first 100 chronological events. Use filters or the existing evidence-pack export for a narrower case record.</p>
          )}
          <div className="mt-4 print:hidden"><a className={recordButtonClass("secondary")} href={queryHref(params, {})}>Back to interactive evidence</a></div>
        </header>
      )}

      {!print && (
        <>
          <div className="hidden min-[1440px]:block [&>nav]:!gap-x-3">
            <WorkspaceFilters
              label="Evidence categories"
              items={categories.map(({ value, label }) => ({
                href: queryHref(params, { category: value, type: undefined }),
                label,
                active: (params.category ?? "") === value && !params.type,
              }))}
            />
          </div>
          <form method="get" className="mb-3 flex max-w-md items-end gap-2 min-[1440px]:hidden">
            {Object.entries(params).map(([key, value]) =>
              value && !["type", "category", "page", "print"].includes(key)
                ? <input type="hidden" key={key} name={key} value={value} />
                : null,
            )}
            <label className="min-w-0 flex-1 text-[13px] text-ink-soft">
              Category
              <select name="category" defaultValue={params.type ? "" : params.category} className={`${recordInputClass} mt-1 !h-11`}>
                {categories.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button className={recordButtonClass("secondary", "!min-h-11")}>Show</button>
          </form>

          <details id="filters" open={activeFilters > (params.category ? 1 : 0)} className="group mb-4 rounded-md border border-sheet-line bg-white">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              Filters{activeFilters > 0 ? ` · ${activeFilters} active` : ""}
              <svg aria-hidden viewBox="0 0 16 16" className="size-4 text-ink-muted group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="m3 6 5 5 5-5" />
              </svg>
            </summary>
            <form method="get" className="grid grid-cols-1 gap-4 border-t border-rule p-4 sm:grid-cols-2 xl:grid-cols-4 max-sm:[&_input]:h-11 max-sm:[&_select]:h-11">
              {params.category && <input type="hidden" name="category" value={params.category} />}
              <Filter label="Search event titles">
                <input name="q" defaultValue={params.q} className={recordInputClass} placeholder="e.g. notice served" />
              </Filter>
              <Filter label="Event type">
                <select name="type" defaultValue={params.type ?? ""} className={recordInputClass}>
                  <option value="">All event types</option>
                  {APPROVED_EVIDENCE_TYPES.map((type) => <option key={type} value={type}>{titleForEvidenceType(type)}</option>)}
                </select>
              </Filter>
              <Filter label="Actor layer">
                <select name="actor" defaultValue={params.actor ?? ""} className={recordInputClass}>
                  <option value="">All actor layers</option>
                  {options.actorTypes.map((actor) => <option key={actor} value={actor}>{actor.toLowerCase().replace(/_/g, " ")}</option>)}
                </select>
              </Filter>
              <Filter label="Client">
                <select name="client" defaultValue={params.client ?? ""} className={recordInputClass}>
                  <option value="">All clients</option>
                  {options.clients.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </Filter>
              <Filter label="From (Dubai date)"><input type="date" name="from" defaultValue={params.from} className={recordInputClass} /></Filter>
              <Filter label="To (Dubai date)"><input type="date" name="to" defaultValue={params.to} className={recordInputClass} /></Filter>
              <Filter label="Property">
                <select name="property" defaultValue={params.property ?? ""} className={recordInputClass}>
                  <option value="">All properties</option>
                  {options.properties.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </Filter>
              <Filter label="Tenancy">
                <select name="tenancy" defaultValue={params.tenancy ?? ""} className={recordInputClass}>
                  <option value="">All tenancies</option>
                  {options.tenancies.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </Filter>
              <Filter label="Renewal case">
                <select name="renewal" defaultValue={params.renewal ?? ""} className={recordInputClass}>
                  <option value="">All renewal cases</option>
                  {options.renewals.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </Filter>
              <Filter label="Proof request">
                <select name="proof" defaultValue={params.proof ?? ""} className={recordInputClass}>
                  <option value="">All proof requests</option>
                  {options.proofs.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </Filter>
              <div className="flex flex-wrap items-end gap-2 col-span-full">
                <button className={recordButtonClass()}>Apply filters</button>
                {activeFilters > 0 && <a className={recordButtonClass("secondary")} href="/evidence">Reset</a>}
              </div>
            </form>
          </details>
        </>
      )}

      <Sheet label="Workspace evidence" className="max-sm:!px-3">
        {timeline.events.length === 0 ? (
          <>
            <SheetHeading>{activeFilters > 0 ? "No evidence matches these filters" : "No evidence yet"}</SheetHeading>
            {activeFilters > 0 ? (
              <a className={recordButtonClass("quiet")} href="/evidence">Reset filters</a>
            ) : <p className="text-sm text-ink-soft">Evidence appears here as activity is recorded.</p>}
          </>
        ) : (
          <EvidenceRegister events={timeline.events} total={timeline.total}
            offset={(timeline.page - 1) * timeline.pageSize} order={print ? "asc" : "desc"} workspace print={print} />
        )}
      </Sheet>
      {!print && timeline.totalPages > 1 && (
        <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          {timeline.page > 1 && <a className={recordButtonClass("secondary")} href={pageHref(timeline.page - 1)}>Previous</a>}
          <span className="figure">Page {timeline.page} of {timeline.totalPages}</span>
          {timeline.page < timeline.totalPages && <a className={recordButtonClass("secondary")} href={pageHref(timeline.page + 1)}>Next</a>}
        </nav>
      )}
      {!print && timeline.events.length > 5 && (
        <a className={recordButtonClass("quiet", "mt-2 min-h-11 underline")} href="#filters">Back to filters</a>
      )}
      <RecordFootnote>
        Numbers follow the filtered record in chronological order. Times are shown in Dubai time.
        Corrections are linked to the original entries.
      </RecordFootnote>
    </RecordScope>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="min-w-0 text-[13px] font-medium text-ink-soft">{label}<span className="mt-1 block font-normal">{children}</span></label>;
}
