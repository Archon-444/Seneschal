import Link from "next/link";
import type { ReactNode } from "react";
import { Chip, type ChipTone, RecordButton, recordButtonClass, recordInputClass } from "@/components/record/kit";
import { formatAed } from "@/lib/money";
import { formatDubaiDate } from "@/server/calculators/dates";
import type { listPayments } from "@/server/services/payments";
import type { listProperties } from "@/server/services/properties";

type Properties = Awaited<ReturnType<typeof listProperties>>;
type Payments = Awaited<ReturnType<typeof listPayments>>;

const searches = {
  "/clients": { label: "Search clients", placeholder: "Search clients…" },
  "/contacts": { label: "Search contacts", placeholder: "Search contacts…" },
  "/properties": { label: "Search properties", placeholder: "Community, building, unit or Ejari…" },
};

export function PortfolioSearch({ path, q }: { path: keyof typeof searches; q: string }) {
  const { label, placeholder } = searches[path];
  const basis = path === "/contacts" ? "flex-[1_1_15rem]" : "flex-[1_1_11rem]";
  return (
    <form key={q} role="search" aria-label={label} action={path} method="get" className="mb-4 flex flex-wrap items-center gap-2">
      <input
        type="search"
        aria-label={label}
        name="q"
        defaultValue={q}
        placeholder={placeholder}
        className={`${recordInputClass} max-w-md ${basis} max-sm:!h-11`}
      />
      <RecordButton type="submit" variant="secondary">Search</RecordButton>
      {q && <a href={path} className={recordButtonClass("quiet", "min-h-11 sm:min-h-9")}>Clear search</a>}
    </form>
  );
}

/** The headings describe the desktop layout. Each row carries its own field
 * labels when it reflows into a list on a phone or is read aloud. */
export function PortfolioList({ label, columns, headings, children }: {
  label: string;
  columns: string;
  headings: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-md border border-sheet-line bg-white">
      <div aria-hidden className={`hidden gap-x-4 rounded-t-md bg-desk/50 px-5 py-3 text-[13px] font-medium text-ink-soft lg:grid ${columns}`}>
        {headings}
      </div>
      <ul aria-label={label} className="divide-y divide-rule text-sm [overflow-wrap:anywhere] lg:border-t lg:border-rule">
        {children}
      </ul>
    </div>
  );
}

export const portfolioRow = "grid items-center gap-x-3 gap-y-2 px-4 py-3.5 hover:bg-desk/40 focus-within:bg-desk/40 lg:gap-x-4 lg:px-5";
export const portfolioName = "font-semibold underline-offset-4 group-hover:underline lg:text-[15px]";

function Unit({ property, details }: { property: Properties[number] | Payments[number]["tenancy"]["property"]; details?: string }) {
  const { building, unitNo, community } = property;
  const place = [building, unitNo].filter(Boolean).join(" · ");
  const extra = [place && community, details].filter(Boolean).join(" · ");
  return (
    <span className="min-w-0">
      <span className={portfolioName}>{place || community}</span>
      {extra && <span className="mt-0.5 block text-[13px] text-ink-soft">{extra}</span>}
    </span>
  );
}

const tenancyTone: Record<string, ChipTone> = {
  ACTIVE: "onfile",
  RENEWED: "onfile",
  RENEWAL_DUE: "pending",
  NOTICE_SERVED: "pending",
  NEGOTIATING: "pending",
  DISPUTED: "gap",
};

export function PropertyList({ properties, clientNames, q }: {
  properties: Properties;
  // Client dashboards already identify the client. On the portfolio, null
  // means the role can read the property but not the principal's name.
  clientNames?: Map<string, string> | null;
  q?: string;
}) {
  const showClient = clientNames !== undefined;
  const columns = showClient
    ? "lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_8rem_8.5rem_6.5rem]"
    : "lg:grid-cols-[minmax(0,1.5fr)_8rem_8.5rem_6.5rem]";
  const suffix = !showClient ? "?from=client" : q ? `?q=${encodeURIComponent(q)}` : "";
  return (
    <PortfolioList
      label="Properties"
      columns={columns}
      headings={
        <>
          <span>Property &amp; unit</span>
          {showClient && <span>Client</span>}
          <span>Latest tenancy</span>
          <span className="text-right">Annual rent</span>
          <span className="text-right">Ends</span>
        </>
      }
    >
      {properties.map((property) => {
        const tenancy = property.tenancies[0];
        const { bedrooms, propertyType, clientPrincipalId } = property;
        const rooms = bedrooms === 0 ? "Studio" : bedrooms != null ? `${bedrooms} BR` : "";
        const client = clientPrincipalId ? clientNames === null ? "Assigned scope" : clientNames?.get(clientPrincipalId) : null;
        return (
          <li key={property.id}>
            <Link prefetch={false} href={`/properties/${property.id}${suffix}`} className={`group ${portfolioRow} ${columns}`}>
              <Unit property={property} details={[propertyType, rooms].filter(Boolean).join(" · ")} />
              {showClient && <span className="text-[13px] text-ink-soft"><span className="lg:sr-only">Client · </span>{client ?? "—"}</span>}
              <span>
                <span className="sr-only">Latest tenancy </span>
                {tenancy ? <Chip tone={tenancyTone[tenancy.status]}>{tenancy.status.toLowerCase().replaceAll("_", " ")}</Chip> : <Chip>No tenancy on file</Chip>}
              </span>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px] lg:contents">
                <span className="lg:text-right">
                  <span className="block text-xs text-ink-soft lg:sr-only">Annual rent </span>
                  <span className="figure">{tenancy ? formatAed(String(tenancy.annualRent)) : "—"}</span>
                </span>
                <span className="lg:text-right">
                  <span className="block text-xs text-ink-soft lg:sr-only">Ends </span>
                  <span className="figure">{tenancy ? formatDubaiDate(tenancy.endDate) : "—"}</span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </PortfolioList>
  );
}

const paymentTone: Record<string, ChipTone> = {
  CLEARED: "onfile", RECEIVED: "pending", DEPOSITED: "pending", LATE: "gap", BOUNCED: "gap",
};

export function isProblemPayment(payment: Payments[number]) {
  return payment.status === "LATE" || payment.status === "BOUNCED";
}

export function PaymentList({ payments, from }: { payments: Payments; from: "payments" | "problem" | "client" }) {
  const columns = "lg:grid-cols-[minmax(0,1.4fr)_6.5rem_minmax(0,1fr)_8.5rem_6rem]";
  return (
    <PortfolioList
      label="Payment items"
      columns={columns}
      headings={
        <>
          <span>Property &amp; unit</span>
          <span>Due</span>
          <span>Instrument &amp; bank</span>
          <span className="text-right">Amount</span>
          <span>Status</span>
        </>
      }
    >
      {payments.map((payment) => {
        const instrument = { CHEQUE: "Cheque", TRANSFER: "Transfer", DDS: "DDS" }[payment.instrument];
        const { tenancy } = payment;
        const details = `Payment #${payment.seq}${tenancy.archivedAt ? " · Archived tenancy" : ""}`;
        const fields = (
            <>
              <Unit property={tenancy.property} details={details} />
              <span className="text-[13px]">
                <span className="text-ink-soft lg:sr-only">Due </span>
                <span className="figure">{formatDubaiDate(payment.dueDate)}</span>
              </span>
              <span className="text-[13px] text-ink-soft">
                {instrument}{payment.chequeNo && <span className="figure"> {payment.chequeNo}</span>}
                {payment.bank && <span className="lg:block"><span className="lg:hidden"> · </span>{payment.bank}</span>}
              </span>
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 lg:contents">
                <span className="figure font-medium lg:text-right lg:text-[13px]">
                  <span className="sr-only">Amount </span>{formatAed(String(payment.amount))}
                </span>
                <Chip tone={paymentTone[payment.status]}>{payment.status.toLowerCase()}</Chip>
              </span>
            </>
        );
        return (
          <li key={payment.id} className={isProblemPayment(payment) ? "bg-gap-tint/40" : ""}>
            {tenancy.archivedAt ? (
              <div className={`${portfolioRow} ${columns}`}>{fields}</div>
            ) : (
              <Link
                prefetch={false}
                href={`/properties/${tenancy.propertyId}?tab=payments&from=${from}&tenancyId=${tenancy.id}`}
                className={`group ${portfolioRow} ${columns}`}
              >
                {fields}
              </Link>
            )}
          </li>
        );
      })}
    </PortfolioList>
  );
}
