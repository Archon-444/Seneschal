import type { FlagStatus, RiskCode } from "@prisma/client";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { listRiskReviews } from "@/server/services/riskReview";
import { riskFlagReason } from "@/server/services/risk";
import { formatDubaiDate } from "@/server/calculators/dates";
import { Chip, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import Link from "next/link";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { ackFlagAction } from "../actions";

const flagTitles: Record<RiskCode, string> = {
  MISSING_EJARI: "Missing Ejari",
  MISSING_END_DATE: "Missing end date",
  CHEQUE_TOTAL_MISMATCH: "Cheque total differs from rent",
  NOTICE_GATE_WITHIN_30D: "Notice deadline within 30 days",
  PROOF_OVERDUE: "Proof overdue",
  AGENT_UNRESPONSIVE: "No reply from agent",
  PAYMENT_LATE: "Late payment",
  INVOICE_WITHOUT_QUOTE: "Invoice without a quote",
  MAINTENANCE_DONE_WITHOUT_TENANT_CONFIRMATION: "Maintenance awaiting tenant confirmation",
  DOCUMENT_EXPIRED: "Expired document",
  APPROVAL_PENDING_TOO_LONG: "Overdue approval",
  TENANCY_OVERLAP: "Overlapping tenancies",
  PROPOSED_INCREASE_ABOVE_INDEX_BAND: "Proposed increase above index band",
  RENEWAL_NOTICE_WINDOW_MISSED: "Renewal notice window missed",
};

type RiskView = "open" | "acknowledged" | "history";

const VIEWS: { value: RiskView; label: string; statuses: FlagStatus[] }[] = [
  { value: "open", label: "Open", statuses: ["OPEN"] },
  { value: "acknowledged", label: "Acknowledged", statuses: ["ACKNOWLEDGED"] },
  { value: "history", label: "History", statuses: ["CLEARED"] },
];

export default async function RiskPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const ctx = await requireCtx();
  const params = await searchParams;
  const selected = VIEWS.find((item) => item.value === params.view) ?? VIEWS[0];
  const canAcknowledge = hasCapability(ctx, "riskflags.ack");
  const flags = await listRiskReviews(ctx, selected.statuses);

  const description = {
    open: "Acknowledging a flag records your review. It stays active until the issue is cleared.",
    acknowledged: "These flags have been reviewed and still need resolution.",
    history: "Cleared flags stay here with their original rule and dates.",
  }[selected.value];

  return (
    <RecordScope>
      <WorkspaceHeader title="Risk flags" summary={description} />
      <WorkspaceFilters label="Risk views" items={VIEWS.map((item) => ({
        href: item.value === "open" ? "/risk" : `/risk?view=${item.value}`,
        label: item.label,
        active: selected.value === item.value,
        count: selected.value === item.value ? flags.length : undefined,
      }))} />
      {flags.length === 0 ? (
        <Sheet>
          <SheetHeading>{selected.value === "history" ? "No cleared risk flags" : `No ${selected.label.toLowerCase()} risk flags`}</SheetHeading>
          <SheetNote>{selected.value === "open" ? "No flags need a first review." : "Select Open to check for new flags."}</SheetNote>
        </Sheet>
      ) : (
        <ul className="divide-y divide-rule rounded-md border border-sheet-line bg-white [overflow-wrap:anywhere]">
          {flags.map((flag) => (
            <li key={flag.id} className="grid items-center gap-x-6 gap-y-2 px-4 py-4 text-[13px] sm:px-5 lg:grid-cols-[minmax(0,1fr)_12rem_minmax(16rem,0.8fr)]">
              <div>
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold">{flagTitles[flag.code]}</h2>
                  {flag.status === "CLEARED" ? <Chip tone="onfile">Cleared</Chip> : (
                    <Chip tone={flag.severity === "CRITICAL" ? "gap" : flag.severity === "WARN" ? "pending" : "neutral"}>
                      {{ CRITICAL: "Critical", WARN: "Warning", INFO: "Info" }[flag.severity]}
                    </Chip>
                  )}
                </div>
                <p className="text-ink-soft">{riskFlagReason(flag.code)}</p>
              </div>
              <div className="text-ink-soft">
                <p>Raised <span className="figure">{formatDubaiDate(flag.raisedAt)}</span></p>
                {flag.clearedAt && <p>Cleared <span className="figure">{formatDubaiDate(flag.clearedAt)}</span></p>}
                {flag.ruleVersion && <p className="text-xs">Rule <span className="figure">{flag.ruleVersion}</span></p>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-5 lg:justify-end">
                {flag.record?.href ? (
                  <Link href={flag.record.href} className="inline-flex min-h-11 items-center font-medium underline decoration-sheet-line underline-offset-4 hover:decoration-ink">
                    {flag.record.label}
                  </Link>
                ) : <span className="text-ink-soft">{flag.record?.label ?? "Record unavailable"}</span>}
                {flag.status === "OPEN" && canAcknowledge && (
                  <form action={ackFlagAction}>
                    <input type="hidden" name="id" value={flag.id} />
                    <RecordSubmitButton variant="secondary" pendingLabel="Acknowledging…">Acknowledge</RecordSubmitButton>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!canAcknowledge && selected.value === "open" && flags.length > 0 && (
        <SheetNote className="mt-3">Open flags can be acknowledged by an authorized manager or fiduciary.</SheetNote>
      )}
    </RecordScope>
  );
}
