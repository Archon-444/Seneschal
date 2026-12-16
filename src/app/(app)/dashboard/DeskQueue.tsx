"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Chip, Figure, RecordLinkButton, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { formatDubaiDate } from "@/server/calculators/dates";
import type { DeskEntry, DeskModel } from "@/server/services/desk";

const SHOWN = 12;

function DueCell({ entry }: { entry: DeskEntry }) {
  if (!entry.dueAt) return <span className="text-ink-muted">No date</span>;
  // After service the notice date is context, not a new deadline.
  if (entry.renewal && !entry.gate) {
    return (
      <span className="flex flex-col">
        <span className="figure">{formatDubaiDate(entry.renewal.renewalDate)}</span>
        <span className="text-[12px] text-ink-muted">Renewal</span>
      </span>
    );
  }
  const days = entry.days ?? 0;
  return (
    <span className="flex flex-col">
      <span className="figure whitespace-nowrap text-ink">{formatDubaiDate(entry.dueAt)}</span>
      {/* A past date only counts down when it still binds (an overdue step);
          a renewal step past a gate that was met shows the date alone. */}
      {(entry.overdue || days >= 0) && (
        <span className={`figure whitespace-nowrap text-[12px] ${entry.overdue ? "text-gap" : "text-ink-muted"}`}>
          {days === 0 ? "today" : days < 0 ? `${Math.abs(days)} d late` : `in ${days} d`}
        </span>
      )}
    </span>
  );
}

/** A notice gate keeps its own colour; anything else overdue reads as a gap. */
function StateCell({ entry, idle }: { entry: DeskEntry; idle: { tone: "pending" | "neutral"; text: string } }) {
  if (entry.gate === "OPEN") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-ink-soft">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-[1px] bg-gate-open" />
        Gate open
      </span>
    );
  }
  if (entry.gate === "MISSED") return <Chip tone="gap">Gate missed</Chip>;
  if (entry.overdue) return <Chip tone="gap">Overdue</Chip>;
  return <Chip tone={idle.tone}>{idle.text}</Chip>;
}

function assignee(entry: DeskEntry) {
  return entry.assignment?.isMine ? "You" : entry.assignment?.name ?? "Unassigned";
}

function Preview({ entry, canReadProperties }: { entry: DeskEntry; canReadProperties: boolean }) {
  const { renewal } = entry;
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <p className="text-[13px] font-medium text-ink-soft">{entry.label}</p>
      <h2 className="mt-1 font-slab text-[23px] font-semibold leading-tight">{entry.subject}</h2>
      <dl className="mt-4 divide-y divide-rule border-y border-rule text-[13px] [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-x-3 [&>div]:py-2.5 [&_dd]:font-medium [&_dt]:text-ink-soft">
        {entry.assignment !== undefined && <div><dt>Follow-up</dt><dd>{assignee(entry)}</dd></div>}
        {entry.party && <div><dt>Waiting on</dt><dd>{entry.party}</dd></div>}
        {renewal?.approvalBlocked && <div><dt>Approval required</dt><dd>Owner</dd></div>}
        {entry.responsibleLayer && !entry.party && <div><dt>Responsible role</dt><dd>{entry.responsibleLayer}</dd></div>}
        {entry.dueAt && (!renewal || entry.gate) && (
          <div><dt>{renewal ? "Notice gate" : "Due"}</dt><dd className="figure">{formatDubaiDate(entry.dueAt)}</dd></div>
        )}
        {renewal && (
          <>
            <div><dt>Current annual rent</dt><dd><Figure amount={renewal.currentRent} /></dd></div>
            <div><dt>Renewal</dt><dd className="figure">{formatDubaiDate(renewal.renewalDate)}</dd></div>
          </>
        )}
      </dl>
      <p className="my-4 border-l-2 border-gold-500 bg-desk px-3 py-3 text-[13px] leading-relaxed">{entry.reason}</p>
      <div className="flex flex-wrap gap-2 [&>a]:grow">
        <RecordLinkButton variant="primary" href={entry.href}>{renewal?.linkText ?? (entry.party ? "Review follow-up" : "Open record")}</RecordLinkButton>
        {renewal && canReadProperties && <RecordLinkButton href={`/properties/${renewal.propertyId}`}>Property file</RecordLinkButton>}
      </div>
    </div>
  );
}

export function DeskQueue({ desk, heading, canReadProperties, canAssign, filtered }: {
  desk: DeskModel;
  heading: string;
  canReadProperties: boolean;
  canAssign: boolean;
  filtered: boolean;
}) {
  const groups = [
    { id: "needs-action", short: "Needs action", title: heading, items: desk.team, idle: { tone: "neutral", text: "Due" }, empty: "No steps are waiting in this view." },
    { id: "waiting", short: "Waiting on someone", title: "Waiting on someone", items: desk.chasing, idle: { tone: "pending", text: "Waiting" }, empty: "No outstanding replies, proofs or payments in this view." },
    { id: "upcoming", short: "Upcoming", title: "Next 30 days", items: desk.ahead, idle: { tone: "neutral", text: "Scheduled" }, empty: "No other dates in this view fall in the next 30 days." },
  ] as const;
  // Only resolve a preview from the scoped, filtered list. Browser Back can
  // restore it without fetching a record selected by an arbitrary URL.
  const key = useSearchParams().get("step");
  const entries = groups.flatMap((group) => group.items);
  const selected = entries.find((entry) => entry.key === key);
  const active = selected ?? entries.find((entry) => entry.overdue) ?? entries[0];

  function preview(entry: DeskEntry) {
    const url = new URL(window.location.href);
    if (entry === selected && window.matchMedia("(max-width: 1023px)").matches) url.searchParams.delete("step");
    else url.searchParams.set("step", entry.key);
    window.history.replaceState(null, "", url);
  }

  if (!active) {
    return (
      <Sheet label={heading}>
        <SheetHeading>{filtered ? "No matching tasks" : "No outstanding tasks"}</SheetHeading>
        <SheetNote>There are no steps, follow-ups or upcoming dates in this view.</SheetNote>
        {filtered && <RecordLinkButton className="mt-4" href="/dashboard">View team tasks</RecordLinkButton>}
        {filtered && canAssign && <Link className="ml-3 underline" href="/members/assignments">Check assignments</Link>}
      </Sheet>
    );
  }

  return (
    <>
    <nav aria-label="Jump to a Desk group" className="mb-4 flex flex-wrap gap-2">
      {groups.map(({ id, short, items }) => (
        <a key={id} href={`#desk-${id}`}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-sheet-line bg-white px-3 text-[13px] text-ink hover:underline">
          {short} <span className="figure font-semibold">{items.length}</span>
        </a>
      ))}
    </nav>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        {groups.map(({ id, title, items, idle, empty }) => {
          const overdue = items.filter((entry) => entry.overdue).length;
          const rows = (list: DeskEntry[]) => (
            <ul>
              {list.map((entry) => (
                <li key={entry.key} className="border-t border-rule">
                  <div className={`relative grid grid-cols-[1fr_auto_2.75rem] items-center gap-y-1 border-l-[3px] transition-colors py-3 pl-3 text-[13px] sm:grid-cols-[7.25rem_minmax(0,1fr)_2.75rem] ${entry === active ? "lg:border-l-gold-500 lg:bg-navy-50" : ""} ${entry === selected ? "bg-navy-50 border-l-gold-500" : "border-l-transparent hover:bg-navy-50/60"}`}>
                    <div className="sm:row-start-1 sm:self-start"><DueCell entry={entry} /></div>
                    <div className="sm:col-start-1 sm:row-start-2"><StateCell entry={entry} idle={idle} /></div>
                    <div className="col-span-2 row-start-2 min-w-0 [overflow-wrap:anywhere] sm:col-span-1 sm:col-start-2 sm:row-span-2 sm:row-start-1">
                      <Link href={entry.href} className="relative z-10 text-[14px] font-semibold leading-snug underline-offset-2 hover:underline">{entry.label}</Link>
                      <span className="mt-0.5 block text-ink-soft">{entry.subject}</span>
                      {entry.party && <span className="block text-ink-soft">Waiting on · {entry.party}</span>}
                      {entry.assignment !== undefined && <span className="block text-[12px] text-ink-muted">Follow-up · {assignee(entry)}</span>}
                    </div>
                    <button
                      type="button"
                      aria-label={`Preview ${entry.label} · ${entry.subject}`}
                      aria-pressed={entry === selected}
                      onClick={() => preview(entry)}
                      className="col-start-3 row-span-2 row-start-1 grid min-h-11 cursor-pointer place-items-center after:absolute after:inset-0"
                    >
                      <svg aria-hidden="true" viewBox="0 0 20 20" className={`size-5 transition-transform ${entry === selected ? "max-lg:rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m7 5 5 5-5 5"/></svg>
                    </button>
                  </div>
                  {entry === selected && <div className="px-3 py-4 lg:hidden"><Preview entry={entry} canReadProperties={canReadProperties} /></div>}
                </li>
              ))}
            </ul>
          );
          return (
            <div key={id} id={`desk-${id}`} tabIndex={-1} className="scroll-mt-20">
            <Sheet label={title} className="!px-0 !py-0">
              <SheetHeading className="!mb-0 px-4 py-3.5" meta={
                <><span className="figure">{items.length}</span>{overdue > 0 && <> · <span className="text-gap">{overdue} overdue</span></>}</>
              }>{title}</SheetHeading>
              {items.length === 0 && <SheetNote className="px-4 pb-4">{empty}</SheetNote>}
              {rows(items.slice(0, SHOWN))}
              {items.length > SHOWN && (
                <details className="group" open={items.slice(SHOWN).includes(active) || undefined}>
                  <summary className="cursor-pointer border-t border-rule px-4 py-3 text-[13px] font-medium underline underline-offset-2">
                    <span className="group-open:hidden">See all {items.length}</span>
                    <span className="hidden group-open:inline">Show first {SHOWN}</span>
                  </summary>
                  {rows(items.slice(SHOWN))}
                </details>
              )}
            </Sheet>
            </div>
          );
        })}
      </div>
      <Sheet label="Task preview" className="sticky top-5 hidden min-w-0 lg:block">
        <div aria-live="polite" aria-atomic="true"><Preview entry={active} canReadProperties={canReadProperties} /></div>
      </Sheet>
    </div>
    </>
  );
}
