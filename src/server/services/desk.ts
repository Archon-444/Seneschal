import type { DeadlineKind, PaymentStatus, ProofStatus } from "@prisma/client";
import { type AuthzContext, hasCapability } from "../authz";
import { daysBetween, todayInDubai } from "../calculators/dates";
import { activationStatus, dashboardKpis, upcomingWindow } from "./dashboard";
import { deadlineLabel, deadlineNextAction, listDeadlines } from "./deadlines";
import { listPayments } from "./payments";
import { listProofRequests } from "./proofs";
import { listRenewalPipeline, type PipelineRow } from "./renewals";
import type { RenewalNextActionCode } from "./renewalNextAction";

// Custody's Desk (CLAUDE.md, screen order step 3): the home screen answers two
// questions — what is on my desk, and who am I chasing. buildDesk is a pure
// builder over rows the existing scoped services already return (same pattern
// as lifeline.ts / exhibits.ts): no query of its own, no schema. loadDesk only
// calls those services, each behind the capability it needs, so client and
// delegate scoping stay exactly where they already are.

/** A notice gate's colour on the desk: open (still ahead, notice not served)
 *  or missed (passed without notice). A met gate leaves the desk, so it never
 *  shows here. Everything else carries no gate mark. */
export type DeskGate = "OPEN" | "MISSED" | null;

export interface DeskEntry {
  key: string;
  /** What to do (mine) or what is outstanding (chasing). */
  label: string;
  reason: string;
  href: string;
  /** The unit or record it concerns. */
  subject: string;
  /** Who holds the next move, for chasing entries. */
  party: string | null;
  dueAt: Date | null;
  /** Days from today to dueAt; negative once passed. */
  days: number | null;
  overdue: boolean;
  gate: DeskGate;
}

export interface DeskInput {
  today: Date;
  pipeline: PipelineRow[];
  deadlines: {
    id: string;
    kind: DeadlineKind;
    dueAt: Date;
    tenancyId: string | null;
    propertyId: string | null;
    computedFrom: unknown;
    tenancy?: { property: { community: string; building?: string | null; unitNo: string | null } } | null;
  }[];
  proofs: {
    id: string;
    title: string;
    status: ProofStatus;
    dueAt: Date | null;
    assignedContactName: string;
  }[];
  payments: {
    id: string;
    seq: number;
    dueDate: Date;
    amount: unknown;
    status: PaymentStatus;
    tenancy: { property: { id: string; community: string; building?: string | null; unitNo: string | null } };
  }[];
}

export interface DeskModel {
  /** Steps the workspace owes, most pressing first. */
  mine: DeskEntry[];
  /** Steps someone else owes us: tenants, contacts asked for proof. */
  chasing: DeskEntry[];
  /** Scheduled dates in the next 30 days that are not already a step above. */
  ahead: DeskEntry[];
}

/** Renewal steps taken before the notice is served: the notice gate still binds. */
const PRE_NOTICE: RenewalNextActionCode[] = ["CAPTURE_INDEX", "VERIFY_INDEX_SOURCE", "OPEN_CASE", "SERVE_NOTICE"];
/** Renewal steps that sit with the tenant, not with us. */
const TENANT_HOLDS: RenewalNextActionCode[] = ["AWAIT_TENANT"];
/** Renewal steps that need nothing from anyone. */
const QUIET: RenewalNextActionCode[] = ["NO_ACTION", "REVIEW_COMPLETED_CASE"];
/** Deadline kinds the renewal pipeline already speaks for, per tenancy. */
const RENEWAL_KINDS: DeadlineKind[] = ["NOTICE_GATE", "CONTRACT_EXPIRY", "RENEWAL_DATE", "TENANT_RESPONSE_DUE"];
/** Proof requests that have gone out and not come back. */
const PROOF_OUT: ProofStatus[] = ["SENT", "WAITING_PROOF", "OVERDUE"];
/** Proof requests that came back and wait on our decision. */
const PROOF_IN: ProofStatus[] = ["SUBMITTED"];

const unitOf = (p: { community: string; building?: string | null; unitNo: string | null }) =>
  [p.community, p.building, p.unitNo].filter(Boolean).join(" · ");

function byPressure(a: DeskEntry, b: DeskEntry): number {
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  const ad = a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const bd = b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  return ad - bd || a.key.localeCompare(b.key);
}

export function buildDesk(input: DeskInput): DeskModel {
  const { today } = input;
  const days = (at: Date | null) => (at ? daysBetween(today, at) : null);
  const mine: DeskEntry[] = [];
  const chasing: DeskEntry[] = [];
  const ahead: DeskEntry[] = [];

  const renewalTenancies = new Set<string>();
  for (const row of input.pipeline) {
    const action = row.nextAction;
    if (QUIET.includes(action.code)) continue;
    renewalTenancies.add(row.tenancyId);
    const dueAt = action.dueAt ?? row.noticeGateAt;
    const d = days(dueAt);
    // A missed gate surfaces as REVIEW_CASE once it has passed unserved.
    const preNotice = PRE_NOTICE.includes(action.code) || (action.code === "REVIEW_CASE" && row.gatePassed);
    const entry: DeskEntry = {
      key: `renewal:${row.tenancyId}`,
      label: action.label,
      reason: action.reason,
      href: action.href,
      subject: row.unit || "Unit",
      party: null,
      dueAt,
      days: d,
      overdue: preNotice && row.gatePassed,
      gate: preNotice ? (row.gatePassed ? "MISSED" : "OPEN") : null,
    };
    if (TENANT_HOLDS.includes(action.code)) {
      chasing.push({ ...entry, label: "Response to renewal offer", party: "Tenant", gate: null, overdue: false });
    } else {
      mine.push(entry);
    }
  }

  for (const deadline of input.deadlines) {
    // The pipeline already carries the renewal step for this tenancy, with its
    // canonical label; don't list the same gate twice.
    if (deadline.tenancyId && renewalTenancies.has(deadline.tenancyId) && RENEWAL_KINDS.includes(deadline.kind)) continue;
    const next = deadlineNextAction(deadline);
    const d = days(deadline.dueAt) ?? 0;
    const entry: DeskEntry = {
      key: `deadline:${deadline.id}`,
      label: d < 0 ? next.label : deadlineLabel(deadline).charAt(0) + deadlineLabel(deadline).slice(1).toLowerCase(),
      reason: next.reason,
      href: next.href,
      subject: deadline.tenancy?.property ? unitOf(deadline.tenancy.property) : "Workspace",
      party: null,
      dueAt: deadline.dueAt,
      days: d,
      overdue: d < 0,
      gate: deadline.kind === "NOTICE_GATE" ? (d < 0 ? "MISSED" : "OPEN") : null,
    };
    (d < 0 ? mine : ahead).push(entry);
  }

  for (const proof of input.proofs) {
    const d = days(proof.dueAt);
    const overdue = proof.status === "OVERDUE" || (d != null && d < 0);
    if (PROOF_OUT.includes(proof.status)) {
      chasing.push({
        key: `proof:${proof.id}`,
        label: proof.title,
        reason: "Proof requested and not yet returned.",
        href: `/proofs/${proof.id}`,
        subject: "Proof request",
        party: proof.assignedContactName,
        dueAt: proof.dueAt,
        days: d,
        overdue,
        gate: null,
      });
    } else if (PROOF_IN.includes(proof.status)) {
      mine.push({
        key: `proof:${proof.id}`,
        label: `Review proof: ${proof.title}`,
        reason: "Proof was returned and waits for a recorded decision.",
        href: `/proofs/${proof.id}`,
        subject: proof.assignedContactName,
        party: null,
        dueAt: proof.dueAt,
        days: d,
        overdue: false,
        gate: null,
      });
    }
  }

  for (const payment of input.payments) {
    if (payment.status !== "LATE" && payment.status !== "BOUNCED") continue;
    chasing.push({
      key: `payment:${payment.id}`,
      label: payment.status === "BOUNCED" ? `Cheque ${payment.seq} bounced` : `Cheque ${payment.seq} late`,
      reason: "Record-keeping only: Seneschal never holds funds.",
      href: `/properties/${payment.tenancy.property.id}?tab=payments`,
      subject: unitOf(payment.tenancy.property),
      party: "Tenant",
      dueAt: payment.dueDate,
      days: days(payment.dueDate),
      overdue: true,
      gate: null,
    });
  }

  mine.sort(byPressure);
  chasing.sort(byPressure);
  ahead.sort(byPressure);
  return { mine, chasing, ahead };
}

/** Everything the Desk shows for this caller, each source behind its own
 *  capability and scoped by the service that owns it. */
export async function loadDesk(ctx: AuthzContext) {
  const can = (c: Parameters<typeof hasCapability>[1]) => hasCapability(ctx, c);
  const today = todayInDubai();
  const window = upcomingWindow(today);
  const [kpis, pipeline, deadlines, proofs, payments, activation] = await Promise.all([
    dashboardKpis(ctx),
    can("renewals.read") ? listRenewalPipeline(ctx) : Promise.resolve([]),
    // Overdue (anything before today) plus the next 30 days: the same window
    // the old dashboard's "next 30 days" figure promised.
    can("deadlines.read") ? listDeadlines(ctx, { to: window.to }) : Promise.resolve([]),
    can("proofs.read") ? listProofRequests(ctx) : Promise.resolve([]),
    can("payments.read")
      ? Promise.all([listPayments(ctx, { status: "LATE" }), listPayments(ctx, { status: "BOUNCED" })]).then((p) => p.flat())
      : Promise.resolve([]),
    can("clients.write") ? activationStatus(ctx) : Promise.resolve(null),
  ]);
  return {
    today,
    kpis,
    desk: buildDesk({ today, pipeline, deadlines, proofs, payments }),
    activation,
    showTeamStep: can("members.read"),
    canReport: can("reports.read"),
  };
}
