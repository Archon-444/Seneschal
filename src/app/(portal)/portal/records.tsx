import type { DeadlineKind, Document, Instrument, PaymentStatus } from "@prisma/client";
import { Chip, Sheet, SheetHeading, SheetNote, type ChipTone } from "@/components/record/kit";
import { documentDownloadHref } from "@/lib/documentDownload";
import { documentLabel, documentSize } from "@/lib/documentLabels";
import { formatAed } from "@/lib/money";
import { daysBetween, formatDubaiDate, isoDate } from "@/server/calculators/dates";
import type { listDeadlines } from "@/server/services/deadlines";
import { paymentSummary, type LeaseOnFile } from "@/server/services/portalHome";
import { viewReceiptAction } from "./tenancies/[id]/actions";

export function propertyLabel(p: { community: string; building: string | null; unitNo: string | null }): string {
  return [p.building, p.unitNo ? `Unit ${p.unitNo}` : null, p.community].filter(Boolean).join(" · ") || "Your unit";
}

export function DateStamp({ date }: { date: Date }) {
  return <time className="figure whitespace-nowrap" dateTime={isoDate(date)}>{formatDubaiDate(date)}</time>;
}

export const portalColumns = "grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]";
export const portalLink = "inline-flex min-h-11 items-center gap-2 text-sm font-medium text-ink underline decoration-sheet-line underline-offset-4 hover:decoration-ink";

export function FileList({ files, label }: {
  files: Pick<Document, "id" | "fileName" | "kind" | "sizeBytes">[];
  label?: string;
}) {
  return (
    <ul className="divide-y divide-rule">
      {files.map((file) => (
        <li key={file.id}>
          <a href={documentDownloadHref(file.id)} className="group flex min-h-11 items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium underline decoration-sheet-line underline-offset-4 group-hover:decoration-ink">
                Download <bdi>{file.fileName}</bdi>
              </span>
              <span className="mt-1 block text-[13px] text-ink-muted">
                {label ?? documentLabel(file.kind)} · <span className="figure">{documentSize(file.sizeBytes)}</span>
              </span>
            </span>
            <span aria-hidden>↓</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

const dateLabels: Record<DeadlineKind, string> = {
  NOTICE_GATE: "Notice deadline", CHEQUE_DUE: "Payment due", CONTRACT_EXPIRY: "Contract expiry",
  RENEWAL_DATE: "Renewal date", CHEQUE_FOLLOWUP: "Payment follow-up", SERVICE_CHARGE_DUE: "Service charge due",
  INSURANCE_EXPIRY: "Insurance expiry", DOCUMENT_EXPIRY: "Document expiry", APPROVAL_DUE: "Approval due",
  TENANT_RESPONSE_DUE: "Tenant response due", EJARI_RENEWAL: "Ejari renewal", PERMIT_EXPIRY: "Permit expiry",
  CUSTOM: "Reminder",
};

type ListedDate = Awaited<ReturnType<typeof listDeadlines>>[number];
type Deadline = Pick<ListedDate, "id" | "kind" | "dueAt" | "propertyId"> & { tenancy?: ListedDate["tenancy"] };

export function UpcomingDates({ dates, today, units, lease = "all", detail = false }: {
  dates: Deadline[];
  today: Date;
  units?: Map<string, string>;
  lease?: LeaseOnFile | "all";
  detail?: boolean;
}) {
  function entry(d: Deadline) {
    const days = daysBetween(today, d.dueAt);
    const unit = d.tenancy ? propertyLabel(d.tenancy.property) : d.propertyId && units?.get(d.propertyId);
    const filter = lease === "all" ? "" : `?lease=${lease}`;
    const destination = d.kind === "CHEQUE_DUE" || d.kind === "CHEQUE_FOLLOWUP" ? "#payments" : "";
    // Manual titles and notes can contain internal instructions for operators.
    const content = (
      <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[13px]">
          <DateStamp date={d.dueAt} />
          <span className={days <= 1 ? "font-semibold text-pending" : "text-ink-muted"}>
            {days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`}
          </span>
        </div>
        <div className="mt-1 flex justify-between gap-2 text-sm font-semibold">
          {dateLabels[d.kind]}
          {!detail && d.tenancy && <span aria-hidden>→</span>}
        </div>
        {!detail && unit && <p className="mt-0.5 text-[13px] text-ink-soft">{unit}</p>}
      </>
    );
    return (
      <li key={d.id} className="border-t border-rule">
        {!detail && d.tenancy ? (
          <a className="block py-3 hover:bg-desk/70" href={`/portal/tenancies/${d.tenancy.id}${filter}${destination}`}>{content}</a>
        ) : <div className="py-3">{content}</div>}
      </li>
    );
  }

  return (
    <Sheet label="Upcoming dates">
      <SheetHeading meta="Dubai time">Upcoming dates</SheetHeading>
      {dates.length === 0 ? <SheetNote>No upcoming dates on file.</SheetNote> : (
        <ol>{dates.slice(0, 3).map(entry)}</ol>
      )}
      {dates.length > 3 && (
        <details className="group border-t border-rule">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
            <span className="group-open:hidden">Show {dates.length - 3} more {dates.length === 4 ? "date" : "dates"}</span>
            <span className="hidden group-open:inline">Show fewer dates</span>
          </summary>
          <ol start={4}>{dates.slice(3).map(entry)}</ol>
        </details>
      )}
    </Sheet>
  );
}

type Payment = {
  id: string; seq: number; status: PaymentStatus; amount: { toString(): string };
  instrument: Instrument; chequeNo: string | null; dueDate: Date;
};
const methods = { CHEQUE: "Cheque", TRANSFER: "Transfer", DDS: "Direct debit" };
const labels = {
  bounced: "Bounced payment", overdue: "Overdue payment", upcoming: "Next payment",
  cleared: "All active payments cleared",
  cancelled: "All scheduled payments cancelled", missing: "No payment schedule on file",
};

export function PaymentFocus({ summary, today }: {
  summary: ReturnType<typeof paymentSummary<Payment>>;
  today: Date;
}) {
  const { processing, ...focus } = summary;
  const single = processing.length === 1 ? processing[0] : null;
  return (
    <div className="space-y-2">
      {focus.state !== "processing" && <PaymentHeadline item={focus.item} state={focus.state} today={today} />}
      {processing.length > 0 && (
        <div className="border-s-[3px] border-pending bg-pending-tint/50 px-4 py-3">
          <p className="text-sm font-semibold">Awaiting clearance</p>
          {single ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="figure text-[22px] font-semibold leading-tight sm:text-[26px]">{formatAed(String(single.amount))}</p>
              <div className="text-[13px]">
                <p>{single.status === "DEPOSITED" ? "Deposited" : "Received"} · Payment <span className="figure">{single.seq}</span></p>
                <p className="mt-1 text-ink-soft">Due date · <DateStamp date={single.dueDate} /></p>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-sm">{processing.length} payments received or deposited. See the payment schedule for amounts and dates.</p>
          )}
        </div>
      )}
    </div>
  );
}

function PaymentHeadline({ item, state, today }: { item: Payment | null; state: keyof typeof labels; today: Date }) {
  const late = state === "bounced" || state === "overdue";
  const tint = late ? "border-gap bg-gap-tint/50" : state === "cleared" ? "border-onfile bg-onfile-tint/60"
    : "border-ink bg-desk/75";
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-s-[3px] px-4 py-3 ${tint}`}>
      <div>
        <p className={`text-sm font-semibold ${late ? "text-gap" : ""}`}>{labels[state]}</p>
        {item && <p className="figure mt-1 text-[22px] font-semibold leading-tight sm:text-[26px]">{formatAed(String(item.amount))}</p>}
      </div>
      {item && (
        <div className="text-[13px] text-ink-soft">
          <p className="font-medium text-ink">
            {daysBetween(today, item.dueDate) < 0 ? "Was due" : +today === +item.dueDate ? "Due today" : "Due"} <DateStamp date={item.dueDate} />
          </p>
          <p className="mt-1">{methods[item.instrument]} · Payment <span className="figure">{item.seq}</span></p>
        </div>
      )}
    </div>
  );
}

const statusTone: Record<PaymentStatus, ChipTone> = {
  RECEIVED: "pending", DEPOSITED: "pending", REQUESTED: "pending", CLEARED: "onfile",
  CANCELLED: "neutral", SCHEDULED: "neutral", BOUNCED: "gap", LATE: "gap",
};

export function Schedule({ items, receipts, today }: {
  items: Payment[];
  receipts?: Map<string, string>;
  today: Date;
}) {
  return (
    <ol aria-label="Payment schedule" className="divide-y divide-rule text-[13px]">
      {items.map((p) => {
        const receipt = receipts?.get(p.id);
        const overdue = p.status === "LATE" || (p.dueDate < today && (p.status === "SCHEDULED" || p.status === "REQUESTED"));
        return (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_8rem] sm:gap-x-4">
            <div className="flex w-full min-w-0 flex-wrap items-baseline justify-between gap-x-2 sm:block">
              <p><span className="sm:sr-only">Due </span><DateStamp date={p.dueDate} /></p>
              <p className="text-ink-muted sm:mt-1">
                <span className="sr-only">Payment </span><span className="figure"><span aria-hidden>#</span>{p.seq}</span> · {methods[p.instrument]}
                {p.chequeNo && <span className="figure"><span className="sr-only"> number</span> {p.chequeNo}</span>}
              </p>
            </div>
            <p className="figure text-right text-sm font-semibold"><span className="sr-only">Amount </span>{formatAed(String(p.amount))}</p>
            <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-x-3">
              <Chip tone={overdue ? "gap" : statusTone[p.status]}>
                {overdue ? "Overdue" : p.status[0] + p.status.slice(1).toLowerCase()}
              </Chip>
              {receipt && (
                <form action={viewReceiptAction} className="max-sm:w-full">
                  <input type="hidden" name="documentId" value={receipt} />
                  <button type="submit" className={portalLink}>View receipt<span className="sr-only"> for payment {p.seq}</span></button>
                </form>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
