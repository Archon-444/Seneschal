import type { PaymentStatus } from "@prisma/client";
import { daysBetween, todayInDubai, toUtcDateOnly } from "../calculators/dates";

// The tenancy lifeline (design canvas "Seneschal UX Directions", Horizon): a
// tenancy drawn as a line running toward its notice gate, with a zoomed
// renewal window underneath. Pure: every input is a value the renewal
// workspace already loads, so the component needs no query and no schema.
// Positions are fractions of a lane (0 = left edge, 1 = right edge).

const DAY = 86_400_000;

export type GateState = "OPEN" | "MET" | "MISSED" | "CLOSED";

export interface LifelineInput {
  /** Dubai date-only "today". */
  today: Date;
  term: { start: Date; end: Date };
  payments: { seq: number; dueDate: Date; amount: number; status: PaymentStatus }[];
  /** The last day a change notice can be served (Decree 43 notice gate). */
  gateAt: Date;
  /** When the change notice was recorded as served with proof, if it was. */
  noticeServedAt: Date | null;
  renewedAt?: Date | null;
  /** Renewal steps already on record or still awaited, in any order. */
  steps: LifelineStepInput[];
  /** The next term, if terms are on the table: offered (dashed) or agreed. */
  next: { start: Date; end: Date; annualRent: number; agreed: boolean } | null;
}

export interface LifelineStepInput {
  key: string;
  label: string;
  /** Instant or date; read as a Dubai calendar day. */
  at: Date;
  detail?: string;
  /** An amount shown after the date (index figure, cheque). */
  amount?: number;
  /** Awaited steps (a reply-by date, a due cheque) draw hollow. */
  done: boolean;
}

export interface LifelineAxisTick {
  at: number;
  label: string;
}

export interface LifelineChequeMark {
  at: number;
  seq: number;
  dueDate: Date;
  amount: number;
  state: "CLEARED" | "RECEIVED" | "DEPOSITED" | "BOUNCED" | "DUE" | "LATE";
  label: string;
}

/** One marker in the window: the steps of one Dubai day, read together. */
export interface LifelineStep {
  /** The first step's key; a day's steps share one marker. */
  key: string;
  keys: string[];
  at: number;
  date: Date;
  /** What the marker reads: one step's label, two joined with " · ", or the
   *  first and a count when a day holds more. */
  label: string;
  /** Every step label of the day, for the list reading. */
  labels: string[];
  detail?: string;
  /** Shown only when the day holds one step with an amount. */
  amount?: number;
  done: boolean;
  gate: boolean;
  /** Label row under the line: a greedy pass keeps labels apart. */
  row: 0 | 1 | 2;
  /** Labels near the right edge read right-aligned so they stay inside. */
  alignEnd: boolean;
}

export interface Lifeline {
  today: Date;
  term: {
    start: Date;
    end: Date;
    from: Date;
    to: Date;
    ticks: LifelineAxisTick[];
    bar: { left: number; right: number };
    elapsed: number | null;
    today: number | null;
    gate: number;
    cheques: LifelineChequeMark[];
    next: { left: number; right: number; annualRent: number; agreed: boolean } | null;
    window: { left: number; right: number };
  };
  window: {
    from: Date;
    to: Date;
    ticks: LifelineAxisTick[];
    today: number | null;
    gate: number;
    progress: number;
    steps: LifelineStep[];
    /** Label rows in use (1 to 3), so the lane can size to its labels. */
    rows: number;
  };
  gate: {
    at: Date;
    state: GateState;
    /** Days the notice was served before the gate (MET), or days left (OPEN), or days past (MISSED). */
    days: number;
  };
}

// en-GB short month names, as formatDubaiDate writes them ("Sept").
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/** A Dubai calendar day for an instant or a stored date-only value. */
export function dubaiDay(value: Date): Date {
  // Date-only values are stored at UTC midnight; instants become the Dubai day
  // they fall on. Shifting a UTC-midnight value by +4h keeps the same day.
  return todayInDubai(value);
}

function addDays(date: Date, days: number): Date {
  return new Date(toUtcDateOnly(date).getTime() + days * DAY);
}

function startOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function nextMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

function lane(from: Date, to: Date) {
  const span = Math.max(1, daysBetween(from, to));
  return (date: Date) => daysBetween(from, date) / span;
}

function inside(value: number): number | null {
  return value >= 0 && value <= 1 ? value : null;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Month ticks: the first tick and every January carry the year. */
function monthTicks(from: Date, to: Date, at: (date: Date) => number): LifelineAxisTick[] {
  const ticks: LifelineAxisTick[] = [];
  for (let month = nextMonth(addDays(from, -1)); month < to; month = nextMonth(month)) {
    const yearMark = ticks.length === 0 || month.getUTCMonth() === 0;
    const name = MONTHS[month.getUTCMonth()];
    ticks.push({
      at: at(month),
      label: yearMark ? `${name} ${String(month.getUTCFullYear()).slice(2)}` : name,
    });
  }
  return ticks;
}

/** Day ticks for the zoomed window: the 1st of each month inside it. */
function dayTicks(from: Date, to: Date, at: (date: Date) => number): LifelineAxisTick[] {
  const ticks: LifelineAxisTick[] = [];
  for (let month = nextMonth(addDays(from, -1)); month < to; month = nextMonth(month)) {
    ticks.push({ at: at(month), label: `1 ${MONTHS[month.getUTCMonth()]}` });
  }
  return ticks;
}

function gateDetail(state: GateState, days: number): string {
  const n = (count: number) => `${count} day${count === 1 ? "" : "s"}`;
  if (state === "CLOSED") return "renewed without recorded service";
  if (state === "MET") return days === 0 ? "notice served on the last day" : `notice served ${n(days)} early`;
  if (state === "OPEN") return days === 0 ? "last day to serve notice" : `${n(days)} left to serve notice`;
  return days === 0 ? "passed today without notice" : `passed ${n(days)} ago without notice`;
}

export function gateState(input: Pick<LifelineInput, "today" | "gateAt" | "noticeServedAt" | "renewedAt">): GateState {
  const gate = toUtcDateOnly(input.gateAt);
  if (input.noticeServedAt) {
    return dubaiDay(input.noticeServedAt) <= gate ? "MET" : "MISSED";
  }
  if (input.renewedAt && dubaiDay(input.renewedAt) <= gate) return "CLOSED";
  return toUtcDateOnly(input.today) > gate ? "MISSED" : "OPEN";
}

/** A rough label width in lane fractions, at the narrowest desktop lane. */
function labelSpan(step: { label: string; detail?: string; amount?: number }, laneWidthPx: number): number {
  // Second line: "04 Sept" + " · " + detail or "AED 96,000".
  const second = 7 + (step.detail ? 3 + step.detail.length : 0) + (step.amount != null ? 14 : 0);
  const chars = Math.max(step.label.length * 7.2, second * 6.6);
  return (chars + 24) / laneWidthPx;
}

type DatedStep = Omit<LifelineStepInput, "at"> & { at: number; date: Date };

/** Steps of one Dubai day share a marker; the gate keeps its own. */
function groupByDay(steps: DatedStep[]): Omit<LifelineStep, "row" | "alignEnd">[] {
  const groups: DatedStep[][] = [];
  for (const step of steps) {
    const last = groups.at(-1);
    const gate = step.key === "gate";
    if (last && !gate && last[0].key !== "gate" && last[0].date.getTime() === step.date.getTime()) last.push(step);
    else groups.push([step]);
  }
  return groups.map((group) => {
    const labels = group.map((step) => step.label);
    const details = group.map((step) => step.detail).filter(Boolean);
    const label = group.length <= 2 ? labels.join(" · ") : `${labels[0]} · ${group.length - 1} more`;
    return {
      key: group[0].key,
      keys: group.map((step) => step.key),
      at: group[0].at,
      date: group[0].date,
      label,
      labels,
      detail: group.length <= 2 && details.length ? details.join(" · ") : undefined,
      amount: group.length === 1 ? group[0].amount : undefined,
      done: group.every((step) => step.done),
      gate: group[0].key === "gate",
    };
  });
}

/** Greedy rows: each marker's label takes the first row whose last label has ended. */
function placeSteps(steps: DatedStep[], laneWidthPx: number): LifelineStep[] {
  const rowEnds: number[] = [-Infinity, -Infinity, -Infinity];
  const rows: (0 | 1 | 2)[] = [0, 1, 2];
  return groupByDay(steps).map((step) => {
    const span = labelSpan(step, laneWidthPx);
    const alignEnd = step.at + span > 1;
    const start = alignEnd ? step.at - span : step.at;
    const end = alignEnd ? step.at : step.at + span;
    const row = rows.find((candidate) => rowEnds[candidate] <= start) ?? rows.reduce((best, candidate) => (rowEnds[candidate] < rowEnds[best] ? candidate : best), 0 as 0 | 1 | 2);
    rowEnds[row] = end;
    return { ...step, row, alignEnd };
  });
}

function chequeState(status: PaymentStatus, due: Date, today: Date): LifelineChequeMark["state"] {
  switch (status) {
    case "CLEARED":
    case "RECEIVED":
    case "DEPOSITED":
    case "BOUNCED":
    case "LATE":
      return status;
    default:
      return due < today ? "LATE" : "DUE";
  }
}

/**
 * Build the lifeline for one tenancy.
 *
 * Term lane: a month before the term to two months after it (longer when an
 * offered or agreed next term needs room). Window lane: the renewal stretch,
 * from the earliest renewal step (or 60 days before the gate) to two weeks
 * after the gate or the last awaited step, padded by five days.
 */
export function buildLifeline(input: LifelineInput, options: { windowWidthPx?: number } = {}): Lifeline {
  const today = toUtcDateOnly(input.today);
  const start = toUtcDateOnly(input.term.start);
  const end = toUtcDateOnly(input.term.end);
  const gateAt = toUtcDateOnly(input.gateAt);

  const termFrom = startOfMonth(addDays(start, -15));
  const termTo = nextMonth(addDays(end, 45));
  const termAt = lane(termFrom, termTo);

  const recorded = input.steps.map((step) => ({ ...step, date: dubaiDay(step.at) }));
  const dates = recorded.map((step) => step.date.getTime());
  const firstStep = dates.length ? new Date(Math.min(...dates)) : null;
  const lastStep = dates.length ? new Date(Math.max(...dates)) : null;

  let windowFrom = addDays(gateAt, -60);
  if (firstStep && firstStep < windowFrom) windowFrom = addDays(firstStep, -5);
  if (windowFrom < start) windowFrom = start;
  let windowTo = addDays(gateAt, 14);
  if (lastStep && lastStep > addDays(windowTo, -5)) windowTo = addDays(lastStep, 9);
  if (today >= windowFrom && today > addDays(windowTo, -5) && today <= end) windowTo = addDays(today, 9);
  const windowAt = lane(windowFrom, windowTo);

  const cheques: LifelineChequeMark[] = input.payments
    .filter((payment) => payment.status !== "CANCELLED")
    .map((payment) => {
      const due = toUtcDateOnly(payment.dueDate);
      const state = chequeState(payment.status, due, today);
      const word = state === "LATE" ? "overdue" : state.toLowerCase();
      return {
        at: clamp(termAt(due)),
        seq: payment.seq,
        dueDate: due,
        amount: payment.amount,
        state,
        label: `Cheque ${payment.seq} ${word}`,
      };
    });

  const state = gateState(input);
  const days =
    state === "CLOSED" ? 0 : state === "MET" && input.noticeServedAt
      ? daysBetween(dubaiDay(input.noticeServedAt), gateAt)
      : state === "OPEN"
        ? daysBetween(today, gateAt)
        : daysBetween(gateAt, input.noticeServedAt ? dubaiDay(input.noticeServedAt) : today);

  // Cheques that fall inside the window read as steps there too.
  const chequeSteps = cheques
    .filter((cheque) => cheque.dueDate >= windowFrom && cheque.dueDate <= windowTo)
    .map((cheque) => ({
      key: `cheque-${cheque.seq}`,
      label: cheque.label,
      detail: undefined,
      at: cheque.dueDate,
      date: cheque.dueDate,
      done: cheque.state === "CLEARED",
      amount: cheque.amount,
    }));
  const gateStep = {
    key: "gate",
    label: `Gate · ${state.toLowerCase()}`,
    detail: gateDetail(state, days),
    at: gateAt,
    date: gateAt,
    done: state !== "OPEN",
  };
  const steps = [...recorded, ...chequeSteps, gateStep].sort(
    (a, b) => a.date.getTime() - b.date.getTime() || Number(b.done) - Number(a.done),
  );

  const windowToday = inside(windowAt(today));
  const placed = placeSteps(
    steps.map((step) => ({ ...step, at: clamp(windowAt(step.date)) })),
    options.windowWidthPx ?? 900,
  );

  return {
    today,
    term: {
      start,
      end,
      from: termFrom,
      to: termTo,
      ticks: monthTicks(termFrom, termTo, termAt),
      bar: { left: clamp(termAt(start)), right: clamp(termAt(addDays(end, 1))) },
      elapsed: today > start ? clamp(termAt(today > end ? addDays(end, 1) : today)) : null,
      today: inside(termAt(today)),
      gate: clamp(termAt(gateAt)),
      cheques,
      next: input.next
        ? {
            left: clamp(termAt(input.next.start)),
            right: clamp(termAt(addDays(input.next.end, 1))),
            annualRent: input.next.annualRent,
            agreed: input.next.agreed,
          }
        : null,
      window: { left: clamp(termAt(windowFrom)), right: clamp(termAt(windowTo)) },
    },
    window: {
      from: windowFrom,
      to: windowTo,
      ticks: dayTicks(windowFrom, windowTo, windowAt),
      today: windowToday,
      gate: clamp(windowAt(gateAt)),
      progress: windowToday ?? (today > windowTo ? 1 : 0),
      steps: placed,
      rows: Math.max(1, ...placed.map((step) => step.row + 1)),
    },
    gate: { at: gateAt, state, days },
  };
}
