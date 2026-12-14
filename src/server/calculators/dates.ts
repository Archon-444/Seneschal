// Deterministic date calculators (T3.1). Calculators decide; results carry
// { rule, version, inputs } so every Deadline row can cite its math.
//
// Date-only semantics: tenancy dates are stored as UTC midnight. All business
// reasoning happens in Asia/Dubai (UTC+4, no DST), so calendar-day arithmetic
// on the UTC-midnight representation is exact and DST-irrelevant. Display
// formatting converts to Asia/Dubai (see formatDubaiDate).

export const DUBAI_TZ = "Asia/Dubai";

export interface CalcResult {
  date: Date; // UTC midnight of the resulting calendar day
  rule: string;
  version: string;
  inputs: Record<string, unknown>;
}

/** Normalize any Date to UTC midnight of its calendar day (date-only). */
export function toUtcDateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addDaysUtc(d: Date, days: number): Date {
  const r = toUtcDateOnly(d);
  r.setUTCDate(r.getUTCDate() + days);
  return r;
}

/**
 * Notice gate: last day to serve notice = endDate − noticePeriodDays.
 * Default notice period is 90 days; contracts may override (fixture 2: 60).
 */
export function noticeGate(endDate: Date, noticePeriodDays: number): CalcResult {
  if (!Number.isInteger(noticePeriodDays) || noticePeriodDays <= 0) {
    throw new Error(`noticePeriodDays must be a positive integer, got ${noticePeriodDays}`);
  }
  const end = toUtcDateOnly(endDate);
  return {
    date: addDaysUtc(end, -noticePeriodDays),
    rule: "notice_gate",
    version: "v1",
    inputs: { endDate: isoDate(end), noticePeriodDays },
  };
}

/** Renewal date: the day after the contract ends (end + 1). */
export function renewalDate(endDate: Date): CalcResult {
  const end = toUtcDateOnly(endDate);
  return {
    date: addDaysUtc(end, 1),
    rule: "renewal_date",
    version: "v1",
    inputs: { endDate: isoDate(end) },
  };
}

/** Contract expiry deadline is the end date itself. */
export function contractExpiry(endDate: Date): CalcResult {
  const end = toUtcDateOnly(endDate);
  return {
    date: end,
    rule: "contract_expiry",
    version: "v1",
    inputs: { endDate: isoDate(end) },
  };
}

/** Cheque due deadline is the payment item's due date. */
export function chequeDue(dueDate: Date): CalcResult {
  const due = toUtcDateOnly(dueDate);
  return {
    date: due,
    rule: "cheque_due",
    version: "v1",
    inputs: { dueDate: isoDate(due) },
  };
}

/** ISO yyyy-mm-dd of a UTC-midnight date. */
export function isoDate(d: Date): string {
  return toUtcDateOnly(d).toISOString().slice(0, 10);
}

/** Today as a UTC-midnight date-only value, computed in Asia/Dubai. */
export function todayInDubai(now: Date = new Date()): Date {
  // Dubai is fixed UTC+4: shifting the instant by +4h then truncating gives the
  // Dubai calendar day without a timezone database.
  const shifted = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  return toUtcDateOnly(shifted);
}

/** Display formatting in Dubai local convention (dd MMM yyyy). `ar` renders the
 *  Arabic month name with Latin digits, as UAE documents do: "16 يناير 2027". */
export function formatDubaiDate(d: Date, locale: "en" | "ar" = "en"): string {
  if (locale === "ar") {
    return toUtcDateOnly(d).toLocaleDateString("ar-AE", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
      numberingSystem: "latn",
    });
  }
  return toUtcDateOnly(d).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Day and month without the year ("04 Sept"), for a scale that shows the year
 *  elsewhere (the tenancy lifeline). Same en-GB convention as formatDubaiDate. */
export function formatDubaiDayMonth(d: Date): string {
  return toUtcDateOnly(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

/**
 * Display a real timestamp (a time slot — e.g. Viewing.scheduledAt — NOT a
 * date-only contract date) in Dubai local convention: "15 Sept 2026, 14:30".
 * Dubai is fixed UTC+4 (no DST), so the +4h shift (same authority as
 * todayInDubai) makes both the calendar day and the wall-clock time exact —
 * including when the instant crosses midnight into the next Dubai day.
 * Display-only: never feed this back into date arithmetic.
 */
export function formatDubaiDateTime(d: Date, locale: "en" | "ar" = "en"): string {
  const shifted = new Date(d.getTime() + 4 * 60 * 60 * 1000);
  const datePart = formatDubaiDate(shifted, locale);
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${datePart}, ${hh}:${mm}`;
}

/** Whole calendar days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: Date, to: Date): number {
  const ms = toUtcDateOnly(to).getTime() - toUtcDateOnly(from).getTime();
  return Math.round(ms / 86_400_000);
}
