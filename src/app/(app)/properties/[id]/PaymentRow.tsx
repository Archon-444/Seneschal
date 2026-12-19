import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Chip, type ChipTone, Figure, RecordCell } from "@/components/record/kit";
import { formatDubaiDate } from "@/server/calculators/dates";
import { transitionPaymentAction } from "../../actions";

const NEXT_ACTIONS: Record<string, { to: string; label: string }[]> = {
  SCHEDULED: [{ to: "RECEIVED", label: "Mark received" }],
  REQUESTED: [{ to: "RECEIVED", label: "Mark received" }],
  RECEIVED: [{ to: "DEPOSITED", label: "Mark deposited" }],
  DEPOSITED: [
    { to: "CLEARED", label: "Mark cleared" },
    { to: "BOUNCED", label: "Mark bounced" },
  ],
  LATE: [{ to: "RECEIVED", label: "Mark received" }],
  BOUNCED: [{ to: "RECEIVED", label: "Mark received" }],
};

// Record states: cleared is on file; received or deposited is under way; late
// or bounced is a gap; scheduled, requested and cancelled carry no state yet.
const STATUS_TONE: Record<string, ChipTone> = {
  CLEARED: "onfile",
  RECEIVED: "pending",
  DEPOSITED: "pending",
  LATE: "gap",
  BOUNCED: "gap",
};

function words(value: string): string {
  return value.toLowerCase().replace(/_/g, " ");
}

export interface PaymentRowData {
  id: string;
  seq: number;
  dueDate: Date;
  amount: string;
  instrument: string;
  chequeNo: string | null;
  bank: string | null;
  status: string;
}

export function PaymentRow({
  item,
  propertyId,
  canWrite,
}: {
  item: PaymentRowData;
  propertyId: string;
  canWrite: boolean;
}) {
  const actions = NEXT_ACTIONS[item.status] ?? [];
  return (
    <tr>
      <RecordCell className="figure text-ink-muted">{String(item.seq).padStart(2, "0")}</RecordCell>
      <RecordCell className="whitespace-nowrap">
        <time dateTime={item.dueDate.toISOString().slice(0, 10)} className="figure">
          {formatDubaiDate(item.dueDate)}
        </time>
      </RecordCell>
      <RecordCell className="whitespace-nowrap">
        <Figure amount={Number(item.amount)} />
      </RecordCell>
      <RecordCell>{words(item.instrument)}</RecordCell>
      <RecordCell className="figure">{item.chequeNo ?? "—"}</RecordCell>
      <RecordCell>{item.bank ?? "—"}</RecordCell>
      <RecordCell>
        <Chip tone={STATUS_TONE[item.status] ?? "neutral"}>{words(item.status)}</Chip>
      </RecordCell>
      <RecordCell>
        {canWrite ? <div className="flex flex-wrap gap-x-3 gap-y-1">
          {actions.map((a) =>
            a.to === "BOUNCED" ? (
              // Recording a bounce is a permanent register entry — gate it
              // behind a confirm. The dialog submits the SAME action.
              <ConfirmDialog
                key={a.to}
                trigger={<>{a.label}<span className="sr-only"> for payment {item.seq}</span></>}
                triggerClassName="text-[13px] text-gap underline-offset-2 max-sm:min-h-11 hover:underline"
                look="record"
                title="Record cheque as bounced?"
                message={`This records cheque ${item.chequeNo ?? `#${item.seq}`} as bounced in the register and its evidence log. Seneschal records status only — no funds are held or moved. If the bank later clears it, record it as received again.`}
                confirmLabel="Record bounced"
                tone="danger"
                action={transitionPaymentAction}
                hiddenFields={{ paymentItemId: item.id, propertyId, to: a.to }}
                successMessage={`Cheque ${item.chequeNo ?? `#${item.seq}`} recorded as bounced.`}
              />
            ) : (
              <form key={a.to} action={transitionPaymentAction}>
                <input type="hidden" name="paymentItemId" value={item.id} />
                <input type="hidden" name="propertyId" value={propertyId} />
                <input type="hidden" name="to" value={a.to} />
                <RecordSubmitButton variant="quiet" pendingLabel="Updating…">
                  {a.label}<span className="sr-only"> for payment {item.seq}</span>
                </RecordSubmitButton>
              </form>
            ),
          )}
        </div> : <span className="text-[13px] text-ink-muted">read only</span>}
      </RecordCell>
    </tr>
  );
}
