import Link from "next/link";
import { formatDubaiDayMonth } from "@/server/calculators/dates";
import type { Exhibit, ExhibitState } from "@/server/services/exhibits";
import { Figure } from "./kit";

// The renewal bundle: exhibits A to G in one strip. A filled tile is on file, a
// hatched tile is in progress, a dashed slot is not due yet, a red outline is a
// gap that needs filling now.

const TILE: Record<ExhibitState, string> = {
  ON_FILE: "bg-onfile text-white",
  IN_PROGRESS: "border-[1.5px] border-pending text-pending [background:repeating-linear-gradient(135deg,var(--color-pending-tint)_0_3px,#fff_3px_6px)]",
  NOT_YET: "border border-dashed border-sheet-line bg-white text-ink-muted",
  GAP: "border-[1.5px] border-gap bg-white text-gap",
};

const STATE_WORD: Record<ExhibitState, string> = {
  ON_FILE: "on file",
  IN_PROGRESS: "in progress",
  NOT_YET: "not due yet",
  GAP: "missing",
};

export function ExhibitStrip({
  exhibits,
  title,
  hrefFor,
  current,
}: {
  exhibits: Exhibit[];
  title: string;
  hrefFor: (exhibit: Exhibit) => string;
  current?: Exhibit["view"];
}) {
  const filed = exhibits.filter((exhibit) => exhibit.state === "ON_FILE").length;
  return (
    <nav aria-label={title} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-slab text-[19px] font-semibold">{title}</h2>
        <span className="text-[13px] text-ink-soft">
          <span className="figure">{filed}</span> of <span className="figure">{exhibits.length}</span> exhibits on file
        </span>
      </div>
      <ol className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-1.5 rounded-lg bg-white/60 p-1.5 sm:grid-cols-4 xl:grid-cols-7">
        {exhibits.map((exhibit) => {
          const active = current === exhibit.view && exhibit.state !== "ON_FILE" && exhibit.state !== "NOT_YET";
          return (
            <li key={exhibit.letter} className="min-w-0">
              <Link
                href={hrefFor(exhibit)}
                aria-current={active ? "step" : undefined}
                className={`flex h-full min-w-0 flex-col gap-1 rounded-md px-3 py-2.5 hover:bg-white ${
                  exhibit.state === "GAP" ? "bg-gap-tint/40" : ""
                } ${active ? "bg-white ring-[1.5px] ring-ink" : ""}`}
              >
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className={`figure inline-flex h-[1.375rem] w-[1.375rem] shrink-0 items-center justify-center rounded-[3px] text-[12px] font-semibold ${TILE[exhibit.state]}`}
                  >
                    {exhibit.letter}
                  </span>
                  <b title={exhibit.title} className={`[overflow-wrap:anywhere] sm:truncate text-[13px] font-semibold ${exhibit.state === "NOT_YET" ? "text-ink-soft" : "text-ink"}`}>
                    <span className="sr-only">Exhibit {exhibit.letter}, </span>
                    {exhibit.title}
                  </b>
                </span>
                <span title={exhibit.note || undefined} className={`[overflow-wrap:anywhere] sm:truncate text-[12px] ${exhibit.state === "GAP" ? "text-gap" : "text-ink-muted"}`}>
                  <span className="sr-only">{STATE_WORD[exhibit.state]}: </span>
                  {[
                    exhibit.note ? <span key="note">{exhibit.note}</span> : null,
                    exhibit.amount != null ? <Figure key="amount" amount={exhibit.amount} /> : null,
                    exhibit.date ? (
                      <time key="date" dateTime={exhibit.date.toISOString().slice(0, 10)} className="figure">
                        {formatDubaiDayMonth(exhibit.date)}
                      </time>
                    ) : null,
                  ]
                    .filter(Boolean)
                    .flatMap((part, index) => (index === 0 ? [part] : [" · ", part]))}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
