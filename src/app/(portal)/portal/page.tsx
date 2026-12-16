import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCtx, homePathFor } from "@/server/auth/request";
import { isPersonaRole, type AuthzContext } from "@/server/authz";
import { deadlineLabel, listDeadlines } from "@/server/services/deadlines";
import { listLandlordPortalUnits, listTenantPortalTenancies, paymentAttention, type LeaseOnFile } from "@/server/services/portalHome";
import { isLandlordVerified } from "@/server/services/landlords";
import { formatDubaiDate, todayInDubai } from "@/server/calculators/dates";
import { PageHeader, Card, KpiCard, Badge, Table, Td, Money, EmptyState, Reminder } from "@/components/ui";

// The persona home renders only contact-scoped tenancy, property and date records.
export default async function PortalHome() {
  const ctx = await requireCtx();
  // Belt-and-braces: the layout already bars operators, but never render persona
  // data for a non-persona ctx — the list services would fall back to workspace scope.
  if (!isPersonaRole(ctx.role)) redirect(homePathFor(ctx.role));
  if (!ctx.subjectContactId) return <EmptyState message="No contact record is linked to your account yet." />;

  return ctx.role === "LANDLORD" ? <LandlordHome ctx={ctx} /> : <TenantHome ctx={ctx} />;
}

function propertyLabel(p: { community: string; building: string | null; unitNo: string | null }): string {
  return [p.building, p.unitNo ? `Unit ${p.unitNo}` : null, p.community].filter(Boolean).join(" · ");
}

type PortalDeadlines = Awaited<ReturnType<typeof listDeadlines>>;

const PORTAL_DATE_LABEL: Partial<Record<PortalDeadlines[number]["kind"], string>> = {
  NOTICE_GATE: "Notice deadline",
  CHEQUE_DUE: "Cheque due",
  CONTRACT_EXPIRY: "Contract expiry",
  RENEWAL_DATE: "Renewal date",
};

function ComingUp({ deadlines }: { deadlines: PortalDeadlines }) {
  const shown = deadlines.slice(0, 8);
  const more = shown.slice(2);
  const renderDate = (d: PortalDeadlines[number]) => (
    <Reminder
      key={d.id}
      date={formatDubaiDate(d.dueAt)}
      title={PORTAL_DATE_LABEL[d.kind] ?? deadlineLabel(d)}
      sub={d.tenancy ? propertyLabel(d.tenancy.property) : undefined}
    />
  );
  return (
    <section className="mb-8" aria-label="Coming up">
      <h2 className="mb-3 text-base font-semibold text-navy-900">Coming up</h2>
      {shown.length === 0 ? (
        <EmptyState message="No upcoming deadlines." />
      ) : (
        <Card>
          {shown.slice(0, 2).map(renderDate)}
          {more.length > 0 && (
            <details className="group mt-2 border-t border-line">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium underline underline-offset-2">
                <span className="group-open:hidden">Show {more.length} more dates</span>
                <span className="hidden group-open:inline">Show fewer dates</span>
              </summary>
              {more.map(renderDate)}
              {deadlines.length > shown.length && <p className="pt-3 text-xs text-muted">Showing the next {shown.length} recorded dates.</p>}
            </details>
          )}
        </Card>
      )}
    </section>
  );
}

async function TenantHome({ ctx }: { ctx: AuthzContext }) {
  const today = todayInDubai();
  const [tenancies, deadlines] = await Promise.all([listTenantPortalTenancies(ctx), listDeadlines(ctx, { from: today })]);

  return (
    <div>
      <PageHeader
        eyebrow="Your tenancy"
        title="Tenant portal"
        subtitle="Your tenancy records, payments and upcoming dates. Seneschal never holds funds."
      />

      <ComingUp deadlines={deadlines} />
      {tenancies.length === 0 ? (
        <EmptyState message="No tenancy record is linked to your account yet." />
      ) : (
        <div className="space-y-8">
          {tenancies.map((tenancy) => {
            const items = tenancy.paymentItems;
            const next = paymentAttention(items, today);
            const paymentLabel = next?.state === "overdue" ? "Overdue payment" :
              next?.state === "bounced" ? "Bounced payment" : "Next payment";
            const paymentSub = next
              ? `${next.state === "upcoming" ? "Due" : "Was due"} ${formatDubaiDate(next.item.dueDate)}`
              : items.length ? "No outstanding payment recorded" : "No payment schedule on file";
            return (
              <section key={tenancy.id}>
                <h2 className="mb-3 text-base font-semibold text-navy-900">
                  <Link href={`/portal/tenancies/${tenancy.id}`} className="hover:underline">{propertyLabel(tenancy.property)}</Link>
                </h2>
                <div className="mb-5 grid gap-4 sm:grid-cols-3">
                  <KpiCard label="Annual rent" value={<Money amount={String(tenancy.annualRent)} />} />
                  <KpiCard
                    label="Tenancy"
                    value={<span className="text-lg">{formatDubaiDate(tenancy.startDate)} → {formatDubaiDate(tenancy.endDate)}</span>}
                    sub={tenancy.ejariNo ? `Ejari ${tenancy.ejariNo}` : "Ejari not recorded"}
                  />
                  <KpiCard
                    label={paymentLabel}
                    value={next ? <Money amount={String(next.item.amount)} /> : "—"}
                    sub={paymentSub}
                    tone={next && next.state !== "upcoming" ? "warn" : "default"}
                  />
                </div>
                {items.length > 0 && <Table stack headers={["#", "Due", "Amount", "Instrument", "Status"]}>
                  {items.map((p) => (
                    <tr key={p.id}>
                      <Td label="#" className="figure">{p.seq}</Td>
                      <Td label="Due" className="figure">{formatDubaiDate(p.dueDate)}</Td>
                      <Td label="Amount"><Money amount={String(p.amount)} /></Td>
                      <Td label="Instrument">{p.instrument}{p.chequeNo ? ` · ${p.chequeNo}` : ""}</Td>
                      <Td label="Status"><Badge value={p.status} /></Td>
                    </tr>
                  ))}
                </Table>}
              </section>
            );
          })}

        </div>
      )}
    </div>
  );
}

const leaseLabel: Record<LeaseOnFile, string> = {
  current: "Current lease on file",
  future: "Future lease on file",
  none: "No current lease on file",
};

async function LandlordHome({ ctx }: { ctx: AuthzContext }) {
  const today = todayInDubai();
  const [properties, deadlines, verified] = await Promise.all([
    listLandlordPortalUnits(ctx, today),
    listDeadlines(ctx, { from: today }),
    isLandlordVerified(ctx.workspaceId, ctx.subjectContactId),
  ]);
  const current = properties.filter((p) => p.leaseState === "current").length;
  const future = properties.filter((p) => p.leaseState === "future").length;
  const none = properties.length - current - future;

  return (
    <div>
      <PageHeader
        eyebrow="Your portfolio"
        title="Landlord portal"
        subtitle="Lease records for the units you own, plus upcoming dates. Lease dates don’t confirm whether a unit is occupied."
        actions={verified ? <Badge value="VERIFIED LANDLORD" /> : undefined}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Units owned" value={properties.length} />
        <KpiCard label="Current lease" value={current} />
        <KpiCard label="Future lease" value={future} />
        <KpiCard label="No current or future lease" value={none} />
      </div>

      <ComingUp deadlines={deadlines} />
      {properties.length === 0 ? (
        <EmptyState message="No owned properties are linked to your account yet." />
      ) : (
        <Table stack headers={["Property", "Type", "Bedrooms", "Lease on file"]}>
          {properties.map((p) => (
            <tr key={p.id}>
              <Td label="Property" className="font-semibold text-navy-900">{propertyLabel(p)}</Td>
              <Td label="Type">{p.propertyType ?? "—"}</Td>
              <Td label="Bedrooms" className="figure">{p.bedrooms ?? "—"}</Td>
              <Td label="Lease on file">
                <span className="font-medium">{leaseLabel[p.leaseState]}</span>
                {p.lease && <div className="text-xs text-slate-600">
                  {p.leaseState === "current" ? `Ends ${formatDubaiDate(p.lease.endDate)}` : `Starts ${formatDubaiDate(p.lease.startDate)}`}
                </div>}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
