import { RecordScope } from "./record/kit";

type Layout = "desk" | "renewals" | "portfolio" | "payments" | "record" | "portal" | "form" | "list";

function Lines({ rows, compact = false }: { rows: number; compact?: boolean }) {
  return (
    <div className="divide-y divide-rule rounded-md border border-sheet-line bg-white">
      <div className="hidden px-5 py-4 sm:block"><div className="skeleton h-3 w-28" /></div>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="grid grid-cols-[minmax(0,1fr)_25%] items-start gap-4 px-4 py-5 sm:items-center sm:px-5">
          <div className="space-y-3">
            <div className={`skeleton h-3.5 ${index % 2 ? "w-3/5" : "w-4/5"}`} />
            <div className="skeleton h-3 w-2/5" />
            {!compact && <div className="skeleton h-3 w-3/4 sm:hidden" />}
          </div>
          <div className="skeleton h-3 w-full max-w-28 justify-self-end" />
        </div>
      ))}
    </div>
  );
}

function Content({ layout }: { layout: Layout }) {
  if (layout === "form" || layout === "record") return (
    <div className={layout === "form" ? "max-w-3xl" : "space-y-5"}>
      {layout === "record" && <div className="skeleton h-28" />}
      <div className="rounded-md border border-sheet-line bg-white p-5 sm:p-6">
        <div className="skeleton mb-6 h-5 w-40" />
        <div className="grid gap-5 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i}>
              <div className="skeleton mb-2 h-3 w-24" />
              <div className="skeleton h-11 sm:h-9" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
  if (layout === "portal") return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <Lines rows={4} />
      <Lines rows={3} compact />
    </div>
  );
  return (
    <>
      {(layout === "desk" || layout === "payments" || layout === "renewals") && (
        <div className="mb-4 flex gap-5 border-b border-rule py-4 max-sm:hidden">
          {[1, 2, 3].map((n) => <div key={n} className="skeleton h-3 w-20" />)}
        </div>
      )}
      {layout === "renewals" && <div className="mb-4 flex flex-col gap-2 sm:hidden">
        <div className="skeleton h-11" /><div className="skeleton h-11" />
      </div>}
      {(layout === "portfolio" || layout === "desk" || layout === "payments") && (
        <div className="skeleton mb-4 h-11 max-w-lg" />
      )}
      {layout === "desk" ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Lines rows={5} />
          <div className="hidden lg:block"><Lines rows={3} compact /></div>
        </div>
      ) : <Lines rows={6} compact={layout === "portfolio"} />}
    </>
  );
}

/** Announce the destination once. Placeholders carry no figures or active controls. */
export function SkeletonPage({ label = "Loading records…", layout = "list" }: { label?: string; layout?: Layout }) {
  return (
    <RecordScope>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-5">
        <div className="min-w-0">
          <div aria-hidden="true" className="skeleton mb-3 mt-1 h-6 w-36" />
          <p role="status" className="text-sm leading-relaxed text-ink-soft">{label}</p>
        </div>
        {(layout === "desk" || layout === "renewals") && <div aria-hidden="true" className="skeleton h-12 w-full sm:w-64" />}
      </div>
      <div aria-hidden="true"><Content layout={layout} /></div>
    </RecordScope>
  );
}
