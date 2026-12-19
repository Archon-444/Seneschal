"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Chip, Figure, RecordLinkButton, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { formatDubaiDate } from "@/server/calculators/dates";
import type { DeskEntry, DeskFilter, DeskModel } from "@/server/services/desk";

const SHOWN = 12;

function relativeDue(days: number) {
  if (days === 0) return "Today";
  const interval = `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}`;
  return days < 0 ? `${interval} late` : `In ${interval}`;
}

type IdleState = { tone: "pending" | "neutral"; text: string };

function DueCell({ entry, idle, date }: { entry: DeskEntry; idle: IdleState; date: string | null }) {
  // After service the renewal date replaces the notice deadline. Never carry
  // its countdown into the new task.
  const renewalDate = entry.gate ? undefined : entry.renewal?.renewalDate;
  const days = entry.days;
  const countdown = !renewalDate && days !== null && (entry.overdue || days >= 0) ? relativeDue(days) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-ink-soft sm:flex-col sm:items-end">
      <span className="figure whitespace-nowrap font-medium text-ink sm:text-[13px]">
        {date ?? "No date"}
      </span>
      {renewalDate && <span>Renewal</span>}
      {entry.gate === "OPEN" && (
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 shrink-0 rounded-[1px] bg-gate-open" />
          Gate open
        </span>
      )}
      {entry.gate === "MISSED" && <Chip tone="gap">Gate missed</Chip>}
      {!entry.gate && (entry.overdue
        ? <Chip tone="gap"><span className="text-gap">{days !== null && days < 0 ? countdown : "Overdue"}</span></Chip>
        : <Chip tone={idle.tone}>{idle.text}</Chip>)}
      {countdown && (entry.gate || !entry.overdue) && (
        <span className={`figure text-[12px] ${entry.overdue ? "text-gap" : "text-ink-muted"}`}>{countdown}</span>
      )}
    </div>
  );
}

function assignee(entry: DeskEntry) {
  return entry.assignment?.isMine ? "You" : entry.assignment?.name ?? "Unassigned";
}

function previewAction({ renewal, href, party }: DeskEntry) {
  if (renewal?.linkText) return renewal.linkText;
  if (href === "/payments") return "Open payment register";
  if (href === "/calendar") return "Open calendar";
  if (href.startsWith("/proofs/")) return "Review proof request";
  if (href.startsWith("/renewals/")) return "Open renewal case";
  if (href.startsWith("/properties/")) return href.endsWith("?tab=payments") ? "Review payments" : "Open property file";
  return party ? "Review follow-up" : "Open record";
}

function TaskSummary({ entry, description }: { entry: DeskEntry; description: string }) {
  // Several rows can share the same action. Lead with the unit, except for
  // general proof requests and reminders whose title identifies the work.
  const titleFirst = entry.key.startsWith("proof:") || entry.subject === "Workspace";
  return (
    <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
      <div className="flex flex-col items-start gap-0.5 text-sm">
        <span className={titleFirst ? "order-last text-ink-soft" : "font-semibold"}>{entry.subject}</span>
        <Link
          href={entry.href}
          aria-label={description}
          className={`relative z-10 max-w-full underline decoration-sheet-line underline-offset-[3px] hover:decoration-ink max-sm:flex max-sm:min-h-11 max-sm:items-center ${titleFirst ? "font-semibold" : "text-ink-soft"}`}
        >
          {entry.label}
        </Link>
      </div>
      {entry.party && <span className="block text-ink-soft">Waiting on · {entry.party}</span>}
      {entry.assignment !== undefined && <span className="block text-ink-muted">Follow-up · {assignee(entry)}</span>}
    </div>
  );
}

function Preview({ entry, canReadProperties }: { entry: DeskEntry; canReadProperties: boolean }) {
  const { renewal } = entry;
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <h2 className="font-slab text-[22px] font-semibold leading-tight sm:text-[24px]">{entry.subject}</h2>
      <p className="mt-1.5 text-sm font-medium text-ink-soft">{entry.label}</p>
      <dl className="mt-4 divide-y divide-rule border-y border-rule text-sm [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-x-3 [&>div]:py-2.5 [&_dd]:font-medium [&_dt]:text-ink-soft">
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
      <p className="my-4 border-l-2 border-gold-500 bg-desk p-3 text-sm leading-relaxed">{entry.reason}</p>
      <div className="flex flex-wrap gap-2 [&>a]:grow">
        <RecordLinkButton variant="primary" href={entry.href}>{previewAction(entry)}</RecordLinkButton>
        {renewal && canReadProperties && <RecordLinkButton href={`/properties/${renewal.propertyId}`}>Property file</RecordLinkButton>}
      </div>
    </div>
  );
}

export function DeskQueue({ desk, heading, canReadProperties, canAssign, filter }: {
  desk: DeskModel;
  heading: string;
  canReadProperties: boolean;
  canAssign: boolean;
  filter: DeskFilter;
}) {
  const groups = [
    { id: "needs-action", short: "Needs action", title: heading, items: desk.team, idle: { tone: "neutral", text: "Due" }, empty: "No steps are waiting in this view." },
    { id: "waiting", short: "Waiting", title: "Waiting on someone", items: desk.chasing, idle: { tone: "pending", text: "Waiting" }, empty: "No outstanding replies, proofs or payments in this view." },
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
    const filtered = filter !== "team";
    return (
      <Sheet label={heading}>
        <SheetHeading>
          {filter === "mine" ? "No tasks assigned to you" : filter === "unassigned" ? "No unassigned tasks" : "No outstanding tasks"}
        </SheetHeading>
        <SheetNote>
          {filtered ? "Open the team view to see tasks across all assignments."
            : "This view covers steps due now, outstanding replies and dates in the next 30 days."}
        </SheetNote>
        {filtered && <RecordLinkButton className="mt-4" href="/dashboard">View team tasks</RecordLinkButton>}
        {filtered && canAssign && <Link className="ml-3 underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center" href="/members/assignments">Check assignments</Link>}
      </Sheet>
    );
  }

  return (
    <>
      <nav aria-label="Jump to a Desk group" className="mb-4 grid grid-cols-3 divide-x divide-rule rounded-md border border-sheet-line bg-white sm:w-fit sm:grid-cols-none sm:grid-flow-col">
        {groups.map(({ id, short, items }) => (
          <a key={id} href={`#desk-${id}`}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 px-1 py-2 text-center text-[12px] font-medium hover:bg-navy-50 sm:flex-row sm:gap-2 sm:px-4 sm:text-sm">
            {short} <span className="figure font-semibold">{items.length}</span>
            <svg aria-hidden viewBox="0 0 16 16" className="hidden size-4 text-ink-muted sm:block" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M8 2v11m-5-5 5 5 5-5" />
            </svg>
          </a>
        ))}
      </nav>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          {groups.map(({ id, title, items, idle, empty }) => {
            const overdue = items.filter((entry) => entry.overdue).length;
            const rows = (list: DeskEntry[]) => (
              <ul>
                {list.map((entry) => {
                  const due = entry.gate ? entry.dueAt : entry.renewal?.renewalDate ?? entry.dueAt;
                  const date = due && formatDubaiDate(due);
                  const description = [entry.label, entry.subject, date].filter(Boolean).join(" · ");
                  return (
                    <li key={entry.key} className="border-t border-rule">
                      <div className={`relative flex items-center border-l-[3px] py-3 pl-3 text-[13px] motion-safe:transition-colors ${entry === active ? "lg:border-l-gold-500 lg:bg-navy-50" : ""} ${entry === selected ? "bg-navy-50 border-l-gold-500" : "border-l-transparent hover:bg-navy-50/60"}`}>
                        <div className="grid min-w-0 flex-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-3">
                          <TaskSummary entry={entry} description={description} />
                          <DueCell entry={entry} idle={idle} date={date} />
                        </div>
                        {/* On phones, keep the preview target separate from the direct task link. */}
                        <button
                          type="button"
                          aria-label={`Preview ${description}`}
                          aria-pressed={entry === selected}
                          onClick={() => preview(entry)}
                          className="grid size-11 shrink-0 cursor-pointer place-items-center text-ink-soft max-sm:mx-2 max-sm:rounded-md max-sm:border max-sm:border-sheet-line max-sm:bg-white sm:after:absolute sm:after:inset-0"
                        >
                          <svg aria-hidden="true" viewBox="0 0 20 20" className={`size-5 motion-safe:transition-transform ${entry === selected ? "max-lg:rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m7 5 5 5-5 5"/></svg>
                        </button>
                      </div>
                      {entry === selected && (
                        <div role="region" aria-label={`Preview for ${entry.subject}`} className="px-3 py-4 lg:hidden">
                          <Preview entry={entry} canReadProperties={canReadProperties} />
                        </div>
                      )}
                    </li>
                  );
                })}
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
                        <span className="sr-only"> in {title}</span>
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
