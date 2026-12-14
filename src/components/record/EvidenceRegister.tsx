import Link from "next/link";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import type { getEvidenceTimeline } from "@/server/services/evidenceReadModel";

type PresentedEvent = NonNullable<Awaited<ReturnType<typeof getEvidenceTimeline>>>["events"][number];

/** The numbered evidence register: one entry per append-only event. Numbers
 *  are chronological: oldest first counts up from 001; newest first counts
 *  down from the total, so an entry keeps its number either way. It renders
 *  what it is handed and writes nothing. */
export function EvidenceRegister({
  events,
  order = "asc",
  total = events.length,
}: {
  events: PresentedEvent[];
  order?: "asc" | "desc";
  /** All entries in the record, when `events` is its newest page. */
  total?: number;
}) {
  return (
    <ol>
      <li aria-hidden className="grid grid-cols-[3rem_9.5rem_minmax(0,1fr)] gap-x-4 pb-2 text-[12px] text-ink-muted">
        <span>No.</span>
        <span>Dubai time</span>
        <span>Entry</span>
      </li>
      {events.map((event, index) => (
        <li
          key={event.id}
          id={`event-${event.id}`}
          className="grid scroll-mt-24 grid-cols-[3rem_9.5rem_minmax(0,1fr)] gap-x-4 border-t border-rule py-3 text-[13.5px]"
        >
          <span className="figure text-ink-muted">{String(order === "asc" ? index + 1 : total - index).padStart(3, "0")}</span>
          <time dateTime={event.occurredAt.toISOString()} className="figure text-ink-soft">
            {formatDubaiDateTime(event.occurredAt)}
          </time>
          <div className="min-w-0">
            <h3 className="font-semibold text-ink">{event.title}</h3>
            <p className="mt-0.5 text-ink-soft">{event.summary}</p>
            <p className="mt-1 text-[12px] text-ink-muted">
              {event.actorLabel}
              {event.onBehalfOfLabel && <> for {event.onBehalfOfLabel}</>}
              {" · "}
              {event.scopeHref ? (
                <Link href={event.scopeHref} className="text-ink-soft underline-offset-2 hover:underline">
                  {event.scopeLabel}
                </Link>
              ) : (
                event.scopeLabel
              )}
            </p>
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
              </p>
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}
