import { toUtcDateOnly } from "../calculators/dates";

// Only plain cheque counts support an even split. Never infer a count from
// dates, instalment amounts, percentages or mixed-method payment instructions.
export function agreedChequeCount(terms: { paymentSchedule: string; paymentMethod: string | null }): number | null {
  if (terms.paymentMethod?.trim() && !/^cheques?$/i.test(terms.paymentMethod.trim())) return null;
  const match = /^([1-9]|1[0-2])\s+cheques?$/i.exec(terms.paymentSchedule.trim());
  return match ? Number(match[1]) : null;
}

export function successorDates(
  start: Date,
  offer: { startDate?: Date | null; proposedStartDate?: Date | null; proposedEndDate?: Date | null; termMonths: number | null },
) {
  const startDate = toUtcDateOnly(offer.proposedStartDate ?? offer.startDate ?? start);
  const endDate = offer.proposedEndDate
    ? toUtcDateOnly(offer.proposedEndDate)
    : new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + (offer.termMonths ?? 12), startDate.getUTCDate() - 1));
  return { startDate, endDate };
}
