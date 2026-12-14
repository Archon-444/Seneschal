import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { loadDesk, type DeskEntry } from "@/server/services/desk";
import { formatDubaiDate } from "@/server/calculators/dates";
import {
  Chip,
  RecordFootnote,
  RecordLinkButton,
  RecordScope,
  Sheet,
  SheetHeading,
  SheetNote,
} from "@/components/record/kit";
import { GettingStarted } from "./GettingStarted";

// Custody's Desk (CLAUDE.md, screen order step 3) replaces the old overview:
// what is on my desk, and who am I chasing. The rows come from buildDesk over
// the same scoped services the overview used; this page only lays them out.

const SHOWN = 12;

function DueCell({ entry }: { entry: DeskEntry }) {
  if (!entry.dueAt) return <span className="text-ink-muted">No date</span>;
  const days = entry.days ?? 0;
  return (
    <span className="flex flex-col">
      <span className="figure whitespace-nowrap text-ink">{formatDubaiDate(entry.dueAt)}</span>
      {/* A past date only counts down when it still binds (an overdue step);
          a renewal step past a gate that was met shows the date alone. */}
      {(entry.overdue || days >= 0) && (
        <span className={`figure whitespace-nowrap text-[12px] ${entry.overdue ? "text-gap" : "text-ink-muted"}`}>
          {days === 0 ? "today" : days < 0 ? `${Math.abs(days)} d over` : `in ${days} d`}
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

function StepLink({ entry }: { entry: DeskEntry }) {
  return (
    <Link href={entry.href} title={entry.reason} className="font-medium text-ink underline-offset-2 hover:underline">
      {entry.label}
    </Link>
  );
}

function More({ total, href, noun }: { total: number; href: string; noun: string }) {
  if (total <= SHOWN) return null;
  return (
    <p className="mt-3 text-[13px] text-ink-soft">
      <span className="figure">{total - SHOWN}</span> more {noun}.{" "}
      <Link href={href} className="font-medium text-ink underline underline-offset-2">
        See all
      </Link>
    </p>
  );
}

/** One list for every sheet: due date, the step and what it concerns, its
 *  state. Three columns from sm up; on a phone the date and state share the
 *  top line and the step runs full width beneath. */
function DeskList({ entries, idle, chasing = false }: { entries: DeskEntry[]; idle: { tone: "pending" | "neutral"; text: string }; chasing?: boolean }) {
  return (
    <ul>
      {entries.slice(0, SHOWN).map((entry) => (
        <li
          key={entry.key}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-t border-rule py-2.5 text-[13.5px] sm:grid-cols-[7.5rem_minmax(0,1fr)_7rem]"
        >
          <div className="sm:order-1">
            <DueCell entry={entry} />
          </div>
          <div className="justify-self-end sm:order-3 sm:justify-self-start">
            <StateCell entry={entry} idle={idle} />
          </div>
          <div className="col-span-2 min-w-0 sm:order-2 sm:col-span-1">
            {chasing && <span className="block font-medium text-ink">{entry.party ?? "Unassigned"}</span>}
            <StepLink entry={entry} />
            <span className="block text-[12.5px] text-ink-soft">{entry.subject}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function DeskPage() {
  const ctx = await requireCtx();
  const { today, kpis, desk, activation, showTeamStep, canReport } = await loadDesk(ctx);
  const overdueMine = desk.mine.filter((e) => e.overdue).length;
  const overdueChasing = desk.chasing.filter((e) => e.overdue).length;

  return (
    <RecordScope>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-slab text-[28px] font-semibold leading-tight text-ink">Desk</h1>
          <p className="mt-1 text-[13.5px] text-ink-soft">
            <span className="figure">{formatDubaiDate(today)}</span> · <span className="figure">{kpis.properties}</span>{" "}
            {kpis.properties === 1 ? "property" : "properties"} · <span className="figure">{kpis.tenancies}</span> active{" "}
            {kpis.tenancies === 1 ? "tenancy" : "tenancies"}
          </p>
        </div>
        {canReport && <RecordLinkButton href="/reports">Monthly report</RecordLinkButton>}
      </header>

      {activation && (
        <GettingStarted
          hasClient={activation.hasClient}
          hasTenancy={activation.hasTenancy}
          hasTeam={activation.hasTeam}
          showTeamStep={showTeamStep}
        />
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Sheet label="On my desk">
          <SheetHeading
            meta={
              desk.mine.length > 0 ? (
                <>
                  <span className="figure">{desk.mine.length}</span> {desk.mine.length === 1 ? "step" : "steps"}
                  {overdueMine > 0 && (
                    <>
                      {" "}· <span className="figure text-gap">{overdueMine}</span> overdue
                    </>
                  )}
                </>
              ) : undefined
            }
          >
            On my desk
          </SheetHeading>
          {desk.mine.length === 0 ? (
            <SheetNote>Nothing is waiting on this workspace today.</SheetNote>
          ) : (
            <DeskList entries={desk.mine} idle={{ tone: "neutral", text: "Due" }} />
          )}
          <More total={desk.mine.length} href="/renewals?sort=urgency" noun="steps in the renewal queue and calendar" />
        </Sheet>

        <Sheet label="Chasing">
          <SheetHeading
            meta={
              desk.chasing.length > 0 ? (
                <>
                  <span className="figure">{desk.chasing.length}</span> outstanding
                  {overdueChasing > 0 && (
                    <>
                      {" "}· <span className="figure text-gap">{overdueChasing}</span> overdue
                    </>
                  )}
                </>
              ) : undefined
            }
          >
            Chasing
          </SheetHeading>
          {desk.chasing.length === 0 ? (
            <SheetNote>No one owes this workspace a reply, a proof or a payment.</SheetNote>
          ) : (
            <DeskList entries={desk.chasing} idle={{ tone: "pending", text: "Waiting" }} chasing />
          )}
          <More total={desk.chasing.length} href="/proofs" noun="items outstanding" />
        </Sheet>
      </div>

      <Sheet label="Next 30 days" className="mt-4">
        <SheetHeading
          meta={
            <>
              <span className="figure">{formatDubaiDate(today)}</span> to{" "}
              <span className="figure">{formatDubaiDate(new Date(today.getTime() + 30 * 86_400_000))}</span>
            </>
          }
        >
          Next 30 days
        </SheetHeading>
        {desk.ahead.length === 0 ? (
          <SheetNote>No other dates fall in the next 30 days.</SheetNote>
        ) : (
          <DeskList entries={desk.ahead} idle={{ tone: "neutral", text: "Scheduled" }} />
        )}
        <More total={desk.ahead.length} href="/calendar" noun="dates on the calendar" />
      </Sheet>

      <RecordFootnote>
        Seneschal keeps the record and the evidence. It does not hold funds, broker deals, or give legal advice.
        Figures are rule-based; review before acting.
      </RecordFootnote>
    </RecordScope>
  );
}
