import type { DeadlineKind } from "@prisma/client";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronDownIcon } from "@/components/icons";
import {
  RecordButton, RecordField, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote,
  recordButtonClass, recordInputClass,
} from "@/components/record/kit";
import { RecordActionForm } from "@/components/record/RecordActionForm";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { requireCtx } from "@/server/auth/request";
import { hasCapability, isDelegateRole } from "@/server/authz";
import { daysBetween, formatDubaiDate, isoDate, todayInDubai } from "@/server/calculators/dates";
import { deadlineLabel, deadlineNextAction, isManualDeadline, listDeadlines } from "@/server/services/deadlines";
import { listProperties } from "@/server/services/properties";
import { addCalendarEntryAction, completeDeadlineAction } from "../actions";

const labels: Record<DeadlineKind, string> = {
  NOTICE_GATE: "Notice deadline",
  CONTRACT_EXPIRY: "Contract expiry",
  RENEWAL_DATE: "Renewal date",
  TENANT_RESPONSE_DUE: "Tenant response due",
  EJARI_RENEWAL: "Ejari renewal",
  CHEQUE_DUE: "Cheque due",
  CHEQUE_FOLLOWUP: "Cheque follow-up",
  SERVICE_CHARGE_DUE: "Service charge due",
  INSURANCE_EXPIRY: "Insurance expiry",
  DOCUMENT_EXPIRY: "Document expiry",
  PERMIT_EXPIRY: "Permit expiry",
  APPROVAL_DUE: "Approval due",
  CUSTOM: "Custom",
};
const manualKinds: DeadlineKind[] = [
  "CUSTOM", "SERVICE_CHARGE_DUE", "INSURANCE_EXPIRY", "DOCUMENT_EXPIRY", "EJARI_RENEWAL", "APPROVAL_DUE",
];
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const inputClass = `${recordInputClass} max-sm:!h-11 max-sm:!text-base`;
const textLink = "inline-flex min-h-11 items-center text-[13px] text-ink-soft underline decoration-ink-muted underline-offset-4 hover:text-ink sm:min-h-7";
type View = "month" | "overdue" | "upcoming";
type Deadline = Awaited<ReturnType<typeof listDeadlines>>[number];

function calendarHref(month: string, kind?: DeadlineKind, view: View = "month") {
  const params = new URLSearchParams({ month });
  if (kind) params.set("kind", kind);
  if (view !== "month") params.set("view", view);
  return `/calendar?${params}`;
}

function entryTitle(entry: Deadline) {
  return isManualDeadline(entry) ? deadlineLabel(entry) : labels[entry.kind];
}

export default async function CalendarPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireCtx();
  if (!hasCapability(ctx, "deadlines.read")) notFound();

  const query = await searchParams;
  const today = todayInDubai();
  const todayKey = isoDate(today);
  const currentMonth = todayKey.slice(0, 7);
  const month = typeof query.month === "string" && monthPattern.test(query.month) ? query.month : currentMonth;
  const kind = (Object.keys(labels) as DeadlineKind[]).find((key) => key === query.kind);
  const view = query.view === "overdue" || query.view === "upcoming" ? query.view : "month";
  const [year, number] = month.split("-").map(Number);
  const monthStart = new Date(Date.UTC(year, number - 1, 1));
  const nextMonth = new Date(Date.UTC(year, number, 1));
  const monthName = monthStart.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const canWrite = hasCapability(ctx, "deadlines.write");
  const requiresProperty = isDelegateRole(ctx.role);
  const [all, properties] = await Promise.all([
    listDeadlines(ctx, kind ? { kind } : undefined),
    hasCapability(ctx, "properties.read") ? listProperties(ctx) : [],
  ]);
  const propertyNames = new Map(properties.map((p) => [
    p.id, [p.building, p.unitNo, p.community].filter(Boolean).join(" · ") || "Property",
  ]));
  const canAdd = canWrite && (!requiresProperty || properties.length > 0);
  const adding = canAdd && query.entry === "new";

  const inMonth = all.filter((d) => d.dueAt >= monthStart && d.dueAt < nextMonth);
  const overdue = all.filter((d) => d.dueAt < today);
  const upcoming = all.filter((d) => d.dueAt >= today);
  const entries = view === "month" ? inMonth : view === "overdue" ? overdue : upcoming;
  const byDay = new Map<string, Deadline[]>();
  for (const entry of entries) {
    const key = isoDate(entry.dueAt);
    const group = byDay.get(key);
    if (group) group.push(entry);
    else byDay.set(key, [entry]);
  }

  const href = calendarHref(month, kind, view);
  const clear = calendarHref(month, undefined, view);

  async function markDone(target: string, data: FormData) {
    "use server";
    await completeDeadlineAction(data);
    // A streamed refresh can retain a completed row. Read the agenda again,
    // keeping the selected filter and the closest remaining day in view.
    return `${href}#${target}`;
  }

  async function saveEntry(data: FormData) {
    "use server";
    const date = String(data.get("dueAt"));
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) || isoDate(new Date(date)) !== date ||
        !String(data.get("title") ?? "").trim() || !manualKinds.some((key) => key === data.get("kind"))) {
      throw new Error("Invalid calendar entry");
    }
    await addCalendarEntryAction(data);
    // Show the saved date even if the previous view or filter would hide it.
    return `${calendarHref(date.slice(0, 7), data.get("kind") === kind ? kind : undefined)}#day-${date}`;
  }

  return (
    <RecordScope>
      <WorkspaceHeader title="Calendar"
        summary={<>Today in Dubai · <time className="figure" dateTime={todayKey}>{formatDubaiDate(today)}</time></>}
        actions={canAdd && !adding && (
          <a href={`${href}&entry=new#new-entry`} className={recordButtonClass()}>Add entry</a>
        )}
      />

      {requiresProperty && canWrite && !canAdd && (
        <SheetNote className="mb-4">You can add entries once a property is assigned to you.</SheetNote>
      )}

      {adding && (
        <div id="new-entry" className="mb-5 scroll-mt-24">
          <Sheet label="New calendar entry">
            <SheetHeading>Add a calendar entry</SheetHeading>
            <RecordActionForm save={saveEntry} checkHref="/calendar" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <RecordField label="Title" required className="!min-w-0">
                <input name="title" required pattern=".*\S.*" className={inputClass} placeholder="Service charge reminder" />
              </RecordField>
              <RecordField label="Due date" required className="!min-w-0">
                <input name="dueAt" type="date" required min="1000-01-01" max="9999-12-31"
                  defaultValue={month === currentMonth ? todayKey : `${month}-01`} className={`${inputClass} figure`} />
              </RecordField>
              <RecordField label="Entry type" className="!min-w-0">
                <select name="kind" className={inputClass} defaultValue={kind && manualKinds.includes(kind) ? kind : "CUSTOM"}>
                  {manualKinds.map((key) => <option key={key} value={key}>{labels[key]}</option>)}
                </select>
              </RecordField>
              <RecordField label={requiresProperty ? "Property" : "Property (optional)"} required={requiresProperty}
                hint={requiresProperty ? "Choose one of your assigned properties." : undefined} className="!min-w-0">
                <select name="propertyId" required={requiresProperty} className={inputClass}>
                  <option value="">{requiresProperty ? "Select a property" : "Workspace"}</option>
                  {[...propertyNames].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </RecordField>
              <div className="col-span-full mt-1 flex items-center gap-4">
                <RecordSubmitButton pendingLabel="Adding…">Add entry</RecordSubmitButton>
                <a href={href} className={recordButtonClass("quiet")}>Cancel</a>
              </div>
            </RecordActionForm>
          </Sheet>
        </div>
      )}

      <WorkspaceFilters label="Calendar views" items={[
        { label: "Month", count: inMonth.length, href: calendarHref(month, kind), active: view === "month" },
        { label: "Overdue", count: overdue.length, href: calendarHref(month, kind, "overdue"), active: view === "overdue" },
        { label: "Upcoming", count: upcoming.length, href: calendarHref(month, kind, "upcoming"), active: view === "upcoming" },
      ]} />

      <section id="calendar-entries" tabIndex={-1} className="scroll-mt-24 rounded-md border border-sheet-line bg-white" aria-label="Calendar entries">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-5 sm:py-4">
          {view === "month" ? (
            <nav aria-label="Month navigation" className="flex w-full items-center justify-between gap-1 sm:w-auto sm:gap-2">
              <MonthArrow direction="Previous" month={isoDate(new Date(Date.UTC(year, number - 2, 1))).slice(0, 7)} kind={kind} />
              <h2 className="figure text-center text-[13px] font-semibold sm:min-w-40 sm:text-[17px]">{monthName}</h2>
              <MonthArrow direction="Next" month={isoDate(nextMonth).slice(0, 7)} kind={kind} />
              <a href={calendarHref(currentMonth, kind)} className={recordButtonClass("quiet", "min-w-11 sm:ml-2")}>Today</a>
            </nav>
          ) : (
            <h2 className="font-slab text-xl font-semibold">{view === "overdue" ? "Overdue" : "Today and upcoming"}</h2>
          )}

          <form method="get" action="/calendar" className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <input type="hidden" name="month" value={month} />
            {view !== "month" && <input type="hidden" name="view" value={view} />}
            <select name="kind" aria-label="Filter by entry type" key={kind ?? ""} defaultValue={kind ?? ""}
              className={`${inputClass} flex-1 sm:!w-52`}>
              <option value="">All entry types</option>
              {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <RecordButton type="submit" variant="secondary">Apply</RecordButton>
            {kind && <a href={clear} className={recordButtonClass("quiet", "min-w-11")}>Clear</a>}
          </form>
        </div>

        {view === "month" && (
          <MonthGrid start={monthStart} days={daysBetween(monthStart, nextMonth)} today={todayKey} byDay={byDay} />
        )}

        {entries.length === 0 ? (
          <div className="border-t border-rule px-5 py-7 text-center">
            <SheetNote>
              {kind ? "No entries match this filter." : view === "month" ? "No deadlines this month." :
                view === "overdue" ? "Nothing overdue." : "No upcoming deadlines."}
            </SheetNote>
            {kind && <a href={clear} className={recordButtonClass("quiet")}>Show all entry types</a>}
            {!kind && view === "month" && upcoming.length > 0 && (
              <a href={calendarHref(month, kind, "upcoming")} className={recordButtonClass("quiet", "mt-2")}>View upcoming deadlines</a>
            )}
          </div>
        ) : (
          <div aria-label="Agenda" role="region">
            {view === "month" && (
              <div className="hidden items-center justify-between border-t border-sheet-line px-5 py-3 lg:flex">
                <h2 className="font-slab text-[19px] font-semibold">Month agenda</h2>
                <span className="text-[13px] text-ink-soft">{byDay.size} {byDay.size === 1 ? "day" : "days"} with entries</span>
              </div>
            )}
            {[...byDay].map(([day, items], index, days) => {
              const remainingDay = items.length > 1 ? day : (days[index + 1] ?? days[index - 1])?.[0];
              const target = remainingDay ? `day-${remainingDay}` : "calendar-entries";
              const date = items[0].dueAt;
              const delta = daysBetween(today, date);
              return (
                <section key={day} id={`day-${day}`} tabIndex={-1} aria-labelledby={`date-${day}`}
                  className="grid scroll-mt-24 border-t border-rule target:bg-desk/40 sm:grid-cols-[11rem_1fr]">
                  <h3 id={`date-${day}`} className="flex items-baseline justify-between gap-1 bg-desk/50 px-4 py-2 sm:flex-col sm:justify-start sm:border-r sm:border-rule sm:bg-transparent sm:px-5 sm:py-4">
                    <time className="figure text-sm font-semibold" dateTime={day}>{formatDubaiDate(date)}</time>
                    <span className={`text-[13px] ${delta < 0 ? "font-medium text-gap" : delta === 0 ? "font-semibold" : "text-ink-soft"}`}>
                      {delta < 0 ? `${-delta} ${delta === -1 ? "day" : "days"} overdue` :
                        delta === 0 ? "Today" : delta === 1 ? "Tomorrow" : `In ${delta} days`}
                    </span>
                  </h3>
                  <ul className="min-w-0 divide-y divide-rule">
                    {items.map((d) => {
                      const propertyId = d.propertyId ?? d.tenancy?.propertyId;
                      const name = propertyId && propertyNames.get(propertyId);
                      const manual = isManualDeadline(d);
                      const action = deadlineNextAction(d);
                      return (
                        <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 px-4 py-3 sm:px-5">
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <div className="text-sm font-semibold">
                              {entryTitle(d)}
                              {manual && <span className="ml-2 text-xs font-normal text-ink-muted">Manual{d.kind !== "CUSTOM" && ` · ${labels[d.kind]}`}</span>}
                            </div>
                            {name ? (
                              <Link className={textLink} href={`/properties/${propertyId}`}>{name}</Link>
                            ) : <SheetNote>{propertyId ? "Property unavailable" : "Workspace"}</SheetNote>}
                          </div>
                          {manual && canWrite && (
                            <RecordActionForm save={markDone.bind(null, target)} checkHref={href}>
                              <input type="hidden" name="id" value={d.id} />
                              <input type="hidden" name="status" value="DONE" />
                              <RecordSubmitButton variant="secondary" pendingLabel="Saving…">Mark done</RecordSubmitButton>
                            </RecordActionForm>
                          )}
                          {!manual && action.href.startsWith("/renewals/") && hasCapability(ctx, "renewals.read") && (
                            <RecordLinkButton href={action.href}>Review renewal</RecordLinkButton>
                          )}
                          {!manual && action.href === "/payments" && hasCapability(ctx, "payments.read") && (
                            <RecordLinkButton href={action.href}>View payments</RecordLinkButton>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </section>
    </RecordScope>
  );
}

function MonthArrow({ direction, month, kind }: { direction: "Previous" | "Next"; month: string; kind?: DeadlineKind }) {
  if (!monthPattern.test(month)) return <span className="w-11" />;
  return (
    <a aria-label={`${direction} month`} href={calendarHref(month, kind)} className={recordButtonClass("secondary", "w-11 !px-0")}>
      <ChevronDownIcon className={direction === "Previous" ? "rotate-90" : "-rotate-90"} />
    </a>
  );
}

function MonthGrid({ start, days, today, byDay }: {
  start: Date;
  days: number;
  today: string;
  byDay: Map<string, Deadline[]>;
}) {
  const offset = (start.getUTCDay() + 6) % 7; // Monday first
  const cells = Math.ceil((offset + days) / 7) * 7;
  return (
    <div className="hidden grid-cols-7 border-t border-sheet-line lg:grid" role="region" aria-label="Month grid">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((weekday) => (
        <div key={weekday} className="bg-desk/60 px-2.5 py-2 text-xs font-medium text-ink-soft">{weekday}</div>
      ))}
      {Array.from({ length: cells }, (_, index) => {
        const day = index - offset + 1;
        const rule = `border-t border-rule ${index % 7 ? "border-l" : ""}`;
        if (day < 1 || day > days) return <div key={index} className={`${rule} bg-desk/50`} />;
        const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), day));
        const key = isoDate(date);
        const items = byDay.get(key) ?? [];
        const isToday = key === today;
        const cell = `${rule} min-h-[5.25rem] min-w-0 p-2 ${isToday ? "ring-1 ring-inset ring-ink" : index % 7 >= 5 ? "bg-desk/20" : ""}`;
        const number = (
          <div className="flex items-center gap-1">
            <time dateTime={key} className={`figure inline-flex h-5 min-w-5 items-center justify-center text-xs ${isToday ? "rounded-sm bg-ink font-semibold text-white" : "text-ink-soft"}`}>{day}</time>
            {isToday && <span className="text-xs font-semibold">Today</span>}
          </div>
        );
        if (!items.length) return <div key={key} className={cell}>{number}</div>;
        return (
          <a key={key} href={`#day-${key}`} className={`${cell} hover:bg-desk focus-visible:z-10`}
            aria-label={`${formatDubaiDate(date)}, ${items.length} ${items.length === 1 ? "entry" : "entries"}. View agenda`}>
            {number}
            {items.slice(0, 2).map((entry) => (
              <div key={entry.id} title={entryTitle(entry)} className={`mt-1 truncate border-l-2 pl-1.5 text-[12px] leading-[18px] ${
                key < today ? "border-gap bg-gap-tint text-gap" : entry.kind === "NOTICE_GATE" ? "border-gate-open bg-desk/70" : "border-ink-soft bg-desk/70"
              }`}>{entryTitle(entry)}</div>
            ))}
            {items.length > 2 && <span className="mt-1 block text-xs font-medium text-ink-soft">+{items.length - 2} more</span>}
          </a>
        );
      })}
    </div>
  );
}
