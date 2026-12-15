import type { NoticeStatus, PaymentStatus } from "@prisma/client";
import { dubaiDay, type GateState } from "./lifeline";

// The renewal bundle (design canvas "Seneschal UX Directions", Record): a
// renewal is a bundle of exhibits A to G, and a gap is an empty slot you can
// see. This is the fixed map from what is already on record to each exhibit.
// Pure: no query, no new state, nothing written.

export type ExhibitLetter = "A" | "B" | "C" | "D" | "E" | "F" | "G";

/** ON_FILE: recorded. IN_PROGRESS: started, not finished. GAP: needed now and
 *  missing (drawn in red). NOT_YET: not due yet (an empty slot). */
export type ExhibitState = "ON_FILE" | "IN_PROGRESS" | "GAP" | "NOT_YET";

export interface Exhibit {
  letter: ExhibitLetter;
  title: string;
  state: ExhibitState;
  /** One short line under the title: a fact or what is missing. May be empty
   *  when the amount and date say it all. */
  note: string;
  /** The Dubai calendar day in the note (UTC midnight), rendered mono by the component. */
  date?: Date;
  amount?: number;
  /** The workspace view that shows this exhibit. */
  view: "case" | "terms" | "evidence" | "details";
}

export interface ExhibitInput {
  contractOnFile: boolean;
  ejariNo: string | null;
  payments: { status: PaymentStatus }[];
  index: { capturedAt: Date; marketRentAvg: number; provisional: boolean } | null;
  notice: { status: NoticeStatus; servedAt: Date | null } | null;
  gate: GateState;
  offers: { party: "LANDLORD" | "TENANT"; status: string; sentToTenantAt: Date | null; createdAt: Date; annualRent: number }[];
  successor: { startDate: Date; createdAt: Date } | null;
}

export function paymentClearance(payments: ExhibitInput["payments"]) {
  const live = payments.filter((payment) => payment.status !== "CANCELLED");
  const cleared = live.filter((payment) => payment.status === "CLEARED").length;
  return { live, cleared, summary: `${cleared} of ${live.length} cleared` };
}

const PROBLEM: PaymentStatus[] = ["BOUNCED", "LATE"];

export function buildExhibitBundle(input: ExhibitInput): Exhibit[] {
  const { live, cleared, summary } = paymentClearance(input.payments);
  const problems = live.filter((payment) => PROBLEM.includes(payment.status)).length;

  const accepted = input.offers.find((offer) => offer.status === "ACCEPTED") ?? null;
  const counter = [...input.offers].reverse().find((offer) => offer.party === "TENANT" && offer.status === "COUNTERED") ?? null;
  const sent = [...input.offers].reverse().find((offer) => offer.sentToTenantAt) ?? null;
  const drafted = input.offers.find((offer) => offer.party === "LANDLORD") ?? null;

  const contract: Exhibit = input.contractOnFile
    ? { letter: "A", title: "Contract", state: "ON_FILE", note: "on file", view: "details" }
    : { letter: "A", title: "Contract", state: "GAP", note: "not uploaded", view: "details" };

  const ejari: Exhibit = input.ejariNo
    ? { letter: "B", title: "Ejari", state: "ON_FILE", note: input.ejariNo, view: "details" }
    : { letter: "B", title: "Ejari", state: "GAP", note: "no number recorded", view: "details" };

  const cheques: Exhibit =
    live.length === 0
      ? { letter: "C", title: "Cheques", state: "NOT_YET", note: "no schedule recorded", view: "details" }
      : problems
        ? { letter: "C", title: "Cheques", state: "GAP", note: `${summary} · ${problems === 1 ? "one needs" : problems + " need"} attention`, view: "details" }
        : {
            letter: "C",
            title: "Cheques",
            state: cleared === live.length ? "ON_FILE" : "IN_PROGRESS",
            note: summary,
            view: "details",
          };

  const index: Exhibit = !input.index
    ? { letter: "D", title: "Index figure", state: input.gate === "OPEN" ? "NOT_YET" : "GAP", note: "no source captured", view: "case" }
    : input.index.provisional
      ? { letter: "D", title: "Index figure", state: "IN_PROGRESS", note: "provisional", amount: input.index.marketRentAvg, view: "details" }
      : { letter: "D", title: "Index figure", state: "ON_FILE", note: "", amount: input.index.marketRentAvg, date: dubaiDay(input.index.capturedAt), view: "details" };

  const notice: Exhibit =
    input.notice?.status === "SERVED"
      ? { letter: "E", title: "Notice", state: "ON_FILE", note: "served", date: input.notice.servedAt ? dubaiDay(input.notice.servedAt) : undefined, view: "case" }
      : input.notice?.status === "SERVICE_RECORDED_PENDING_EVIDENCE"
        ? { letter: "E", title: "Notice", state: "IN_PROGRESS", note: "awaiting proof", view: "case" }
        : input.gate === "MISSED"
          ? { letter: "E", title: "Notice", state: "GAP", note: "not served before the gate", view: "case" }
          : { letter: "E", title: "Notice", state: "NOT_YET", note: input.gate === "CLOSED" ? "no service recorded" : "not served yet", view: "case" };

  const offer: Exhibit = accepted
    ? { letter: "F", title: "Offer and answer", state: "ON_FILE", note: "agreed", amount: accepted.annualRent, view: "terms" }
    : counter
      ? { letter: "F", title: "Offer and answer", state: "IN_PROGRESS", note: "tenant countered", amount: counter.annualRent, view: "terms" }
      : sent
        ? { letter: "F", title: "Offer and answer", state: "IN_PROGRESS", note: "answer pending", view: "terms" }
        : drafted
          ? { letter: "F", title: "Offer and answer", state: "IN_PROGRESS", note: "drafted, not sent", view: "terms" }
          : { letter: "F", title: "Offer and answer", state: "NOT_YET", note: "no terms yet", view: "terms" };

  const next: Exhibit = input.successor
    ? { letter: "G", title: "Next tenancy", state: "ON_FILE", note: "starts", date: dubaiDay(input.successor.startDate), view: "evidence" }
    : { letter: "G", title: "Next tenancy", state: "NOT_YET", note: accepted ? "ready to create" : "after agreement", view: "terms" };

  return [contract, ejari, cheques, index, notice, offer, next];
}
