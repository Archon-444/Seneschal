import Link from "next/link";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import type { getEvidenceTimeline } from "@/server/services/evidenceReadModel";

type PresentedEvent = NonNullable<Awaited<ReturnType<typeof getEvidenceTimeline>>>["events"][number];

const mobileTarget = "max-sm:flex max-sm:min-h-11 max-sm:items-center";

/** The numbered evidence register: one entry per append-only event. Numbers
 *  are chronological: oldest first counts up from 001; newest first counts
 *  down from the total, so an entry keeps its number either way. It renders
 *  what it is handed and writes nothing. */
export function EvidenceRegister({
  events,
  order = "asc",
  total = events.length,
  offset = 0,
  workspace = false,
  print = false,
}: {
  events: PresentedEvent[];
  order?: "asc" | "desc";
  /** All entries in the record, when `events` is its newest page. */
  total?: number;
  offset?: number;
  workspace?: boolean;
  print?: boolean;
}) {
  const Heading = workspace ? "h2" : "h3";
  const entryNumber = (index: number) => String(order === "asc" ? offset + index + 1 : total - offset - index).padStart(3, "0");
  return (
    <ol aria-label="Evidence register">
      <li aria-hidden className="hidden sm:grid sm:grid-cols-[3rem_9.5rem_minmax(0,1fr)] gap-x-4 pb-2 text-[12px] text-ink-muted">
        <span>No.</span>
        <span>Dubai time</span>
        <span>Entry</span>
      </li>
      {events.map((event, index) => (
        <li
          key={event.id}
          id={`event-${event.id}`}
          className="grid scroll-mt-24 grid-cols-[3rem_minmax(0,1fr)] gap-x-4 gap-y-1 sm:grid-cols-[3rem_9.5rem_minmax(0,1fr)] print:break-inside-avoid border-t border-rule py-3 text-[13.5px]"
        >
          <span className="figure text-ink-muted">{entryNumber(index)}</span>
          <time dateTime={event.occurredAt.toISOString()} className="figure text-ink-soft">
            {formatDubaiDateTime(event.occurredAt)}<span className="sr-only"> Dubai time</span>
          </time>
          <div className="col-span-2 min-w-0 [overflow-wrap:anywhere] sm:col-span-1">
            <Heading className="font-semibold text-ink">{event.title}</Heading>
            <p className="mt-0.5 text-ink-soft">{event.summary}</p>
            <p className="mt-1 text-[12px] text-ink-muted">
              {event.actorLabel}
              {event.onBehalfOfLabel && <> for {event.onBehalfOfLabel}</>}
              <span className={event.scopeHref ? "max-sm:hidden" : undefined}> · </span>
              {event.scopeHref ? (
                <Link href={event.scopeHref} className={`${mobileTarget} text-ink-soft underline underline-offset-2 hover:text-ink`}>
                  {event.scopeLabel}
                </Link>
              ) : (
                event.scopeLabel
              )}
            </p>
            {workspace && event.relatedLinks.length > 0 && (
              <ul aria-label="Related records" className="mt-1 flex flex-wrap gap-x-4 text-[12.5px] text-ink-soft">
                {event.relatedLinks.map((item, i) => (
                  <li key={i} className="min-w-0">
                    {item.href ? (
                      <Link href={item.href} className={mobileTarget}>
                        <span>
                          {item.detail && <span className="text-ink-muted">{item.detail} · </span>}
                          <span className="underline underline-offset-2">{item.label}</span>
                        </span>
                      </Link>
                    ) : (
                      <>{item.detail && <span className="text-ink-muted">{item.detail} · </span>}{item.label}</>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {event.provenance.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[12px] text-ink-muted">
                {event.provenance.map((item) => (
                  <li key={item} className="break-words">
                    {item}
                  </li>
                ))}
              </ul>
            )}
            {event.correctionState.map((state) => (
              <p key={state.kind} className="mt-1 text-[12px] font-medium text-seal">
                {state.label}
                {workspace && state.eventIds.map((id) => (
                  <a key={id} className={`${mobileTarget} underline underline-offset-2 sm:ml-2`} href={`/evidence?event=${encodeURIComponent(id)}#event-${id}`}>
                    Event {id.slice(0, 8)}…
                  </a>
                ))}
              </p>
            ))}
            {workspace && !print && (
              <details className="mt-2 text-xs text-ink-soft print:hidden">
                <summary className="w-fit cursor-pointer py-1 font-medium max-sm:min-h-11 max-sm:py-3.5">
                  Technical details<span className="sr-only"> for entry {entryNumber(index)} · {event.title}</span>
                </summary>
                <pre className="mt-1 whitespace-pre-wrap break-all rounded-sm bg-desk p-3 text-[11.5px] leading-relaxed">
                  {JSON.stringify(event.technicalDetails, null, 2)}
                </pre>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
