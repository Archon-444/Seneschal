import Link from "next/link";
import { notFound } from "next/navigation";
import type { TenancyStatus } from "@prisma/client";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { paymentClearance } from "@/server/services/exhibits";
import { getProperty } from "@/server/services/properties";
import { getRenewalWorkspace } from "@/server/services/renewalWorkspace";
import { listDocuments } from "@/server/services/documents";
import { getEvidenceTimeline } from "@/server/services/evidenceReadModel";
import { daysBetween, formatDubaiDateTime, formatDubaiDate, todayInDubai } from "@/server/calculators/dates";
import {
  Callout,
  Chip,
  type ChipTone,
  Figure,
  FolderTabs,
  RecordCell,
  RecordField,
  RecordFootnote,
  recordInputClass,
  RecordLinkButton,
  RecordScope,
  RecordTable,
  SheetHeading,
  SheetNote,
} from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { Lifeline } from "@/components/record/Lifeline";
import { EvidenceRegister } from "@/components/record/EvidenceRegister";
import { createMoveInAction, acknowledgeMoveInOperatorAction, addMoveInPhotoAction } from "../../actions";
import { PaymentRow } from "./PaymentRow";
import { UploadForm } from "./UploadForm";

const TABS = [
  { value: "tenancy", label: "Tenancy" },
  { value: "payments", label: "Payments" },
  { value: "documents", label: "Documents" },
  { value: "evidence", label: "Evidence" },
] as const;
type Tab = (typeof TABS)[number]["value"];

const TENANCY_TONE: Record<TenancyStatus, ChipTone> = {
  ACTIVE: "onfile",
  RENEWED: "onfile",
  RENEWAL_DUE: "pending",
  NOTICE_SERVED: "pending",
  NEGOTIATING: "pending",
  ENDING: "neutral",
  DISPUTED: "gap",
  ARCHIVED: "neutral",
};

function words(value: string): string {
  return value.toLowerCase().replace(/_/g, " ");
}

export default async function PropertyDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; from?: string; q?: string; tenancyId?: string; uploaded?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const ctx = await requireCtx();
  const canReadPayments = hasCapability(ctx, "payments.read");
  const tabs = TABS.filter((candidate) => candidate.value !== "payments" || canReadPayments);
  const tab: Tab = tabs.find((candidate) => candidate.value === query.tab)?.value ?? "tenancy";
  const canWriteTenancies = hasCapability(ctx, "tenancies.write");
  const canReadMoveIn = hasCapability(ctx, "movein.read");
  const canWriteMoveIn = hasCapability(ctx, "movein.write");
  const canAcknowledgeMoveIn = hasCapability(ctx, "movein.acknowledge");
  const canWritePayments = hasCapability(ctx, "payments.write");
  const canWriteDocuments = hasCapability(ctx, "documents.write");
  const canReadEvidence = hasCapability(ctx, "evidence.read");
  const canExportEvidence = hasCapability(ctx, "evidence.export");

  let property;
  try {
    property = await getProperty(ctx, id);
  } catch {
    notFound();
  }
  // A payment can belong to a previous contract on this unit. Never silently
  // show the latest schedule in place of a requested, unavailable tenancy.
  const latest = property!.tenancies.find((t) => !t.archivedAt);
  const requested = canReadPayments ? query.tenancyId : undefined;
  const tenancy = requested ? property!.tenancies.find((t) => !t.archivedAt && t.id === requested) : latest;
  if (requested && !tenancy) notFound();
  const [docs, evidence] = await Promise.all([
    listDocuments(ctx, { scopeType: "PROPERTY", scopeId: id }).then(async (propertyDocs) =>
      tenancy
        ? [...propertyDocs, ...(await listDocuments(ctx, { scopeType: "TENANCY", scopeId: tenancy.id }))]
        : propertyDocs,
    ),
    canReadEvidence ? getEvidenceTimeline(ctx, { property: id, pageSize: 100 }) : Promise.resolve(null),
  ]);
  const tenancyFull = tenancy
    ? await import("@/server/services/tenancies").then((m) => m.getTenancy(ctx, tenancy.id))
    : null;
  // Landlord, tenant and the renewal workspace (risk, lifeline) only depend on
  // tenancyFull and are independent of each other: resolve them together.
  const { getContact } = await import("@/server/services/contacts");
  const [landlord, tenant, workspace] = await Promise.all([
    tenancyFull?.landlordContactId
      ? getContact(ctx, tenancyFull.landlordContactId).catch(() => null)
      : Promise.resolve(null),
    tenancyFull?.tenantContactId
      ? getContact(ctx, tenancyFull.tenantContactId).catch(() => null)
      : Promise.resolve(null),
    // A role without renewals.read sees the file without the lifeline.
    tenancyFull ? getRenewalWorkspace(ctx, tenancyFull.id).catch(() => null) : Promise.resolve(null),
  ]);
  const renewalRisk = workspace?.risk ?? null;

  const { listMyMoveIns } = await import("@/server/services/moveIn");
  const moveIns = tenancyFull && canReadMoveIn ? await listMyMoveIns(ctx) : [];
  const moveIn = tenancyFull ? moveIns.find((m) => m.tenancyId === tenancyFull.id) ?? null : null;

  const p = property!;
  // Only allow known origins. A client return is derived from the scoped
  // property itself, never a client ID or destination supplied in the URL.
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const origin = query.from === "client" && p.clientPrincipalId && hasCapability(ctx, "clients.read")
    ? { label: "Back to client", href: `/clients/${p.clientPrincipalId}`, params: "&from=client" }
    : query.from === "problem" && canReadPayments
    ? { label: "Back to late & bounced", href: "/payments?status=problem", params: "&from=problem" }
    : query.from === "payments" && canReadPayments
    ? { label: "Back to payments", href: "/payments", params: "&from=payments" }
    : q
    ? { label: "Back to property search", href: `/properties?q=${encodeURIComponent(q)}`, params: `&q=${encodeURIComponent(q)}` }
    : { label: "Properties", href: "/properties", params: "" };
  const selection = requested ? `&tenancyId=${encodeURIComponent(requested)}` : "";
  const title = [p.community, p.building, p.unitNo].filter(Boolean).join(" · ");
  const kind = `${p.propertyType ?? "property"}${p.bedrooms != null ? ` · ${p.bedrooms || "studio"}${p.bedrooms ? " BR" : ""}` : ""}`;
  const daysToEnd = tenancyFull ? daysBetween(todayInDubai(), tenancyFull.endDate) : null;
  const approachingRenewal = daysToEnd != null && daysToEnd >= 0 && daysToEnd <= 120;
  const pos = renewalRisk?.position ?? null;
  const rentVsMarketPct = pos ? Math.round((1 - pos.currentRent / pos.marketRentAvg) * 100) : 0;
  const assetFacts = [
    p.usage ? { label: "Usage", value: p.usage } : null,
    p.plotNo ? { label: "Plot", value: p.plotNo } : null,
    p.makaniNo ? { label: "Makani", value: p.makaniNo } : null,
    p.dewaPremiseNo ? { label: "DEWA premises", value: p.dewaPremiseNo } : null,
    p.sizeSqm != null ? { label: "Area", value: `${Number(p.sizeSqm)} s.m` } : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);

  return (
    <RecordScope>
      <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-ink-muted [overflow-wrap:anywhere]">
        <a href={origin.href} className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink sm:min-h-0">
          {origin.label}
        </a>{" "}
        / {title}
      </nav>
      {tenancy && tenancy.id !== latest?.id && (
        <div className="mb-3">
          <Callout tone="pending">
            Viewing an earlier tenancy.{" "}
            <a href={`/properties/${id}?tab=${tab}${origin.params}`} className="font-medium underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">View latest tenancy</a>
          </Callout>
        </div>
      )}

      <header className="mb-5 flex flex-wrap [overflow-wrap:anywhere] items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <h1 className="font-slab text-[30px] font-semibold leading-tight tracking-[-0.01em]">{title}</h1>
          <p className="mt-1.5 text-[13.5px] text-ink-soft">
            {kind}
            {tenancyFull ? (
              <>
                {" · "}contract <span className="figure whitespace-nowrap">{formatDubaiDate(tenancyFull.startDate)}</span> –{" "}
                <span className="figure whitespace-nowrap">{formatDubaiDate(tenancyFull.endDate)}</span>
                {" · "}
                <Chip tone={TENANCY_TONE[tenancyFull.status]}>{words(tenancyFull.status)}</Chip>
              </>
            ) : (
              <>
                {" · "}
                <Chip>no active tenancy</Chip>
              </>
            )}
          </p>
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t border-sheet-line pt-4">
          {workspace && (
            <div className="max-w-xl">
              <p className="text-[15px] font-semibold">{workspace.risk.nextAction.label}</p>
              <p className="mt-1 text-[13px] text-ink-soft">{workspace.risk.nextAction.reason}</p>
              {approachingRenewal && <p className="mt-1 text-[12.5px] text-ink-soft">
                <span className="figure">{daysToEnd}</span> days to expiry
              </p>}
            </div>
          )}
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
            {!tenancy && canWriteTenancies && (
              <RecordLinkButton variant="primary" href={`/tenancies/new?propertyId=${id}`}>
                Add tenancy
              </RecordLinkButton>
            )}
            {tenancyFull && workspace && (
              <RecordLinkButton variant="primary" href={workspace.risk.nextAction.href}>
                Open renewal case
              </RecordLinkButton>
            )}
            {tenancyFull && canExportEvidence && (
              <RecordLinkButton href={`/api/v1/tenancies/${tenancyFull.id}/evidence-pack.pdf`}>Download evidence pack</RecordLinkButton>
            )}
          </div>
        </div>
      </header>

      {workspace && (
        <div className="mb-6">
          <Lifeline line={workspace.lifeline} />
        </div>
      )}

      <FolderTabs
        label="Property file views"
        current={tab}
        tabs={tabs.map((candidate) => ({
          ...candidate,
          href: `/properties/${id}?tab=${candidate.value}${origin.params}${selection}`,
        }))}
      >
        {tab === "tenancy" && (
          <div className="grid grid-cols-1 gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
            <div className="min-w-0 space-y-8">
              {tenancyFull ? (
                <>
                  <section>
                    <SheetHeading>Tenancy</SheetHeading>
                    <dl className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2 sm:grid-cols-3 sm:gap-x-8">
                      <Fact label="Status">
                        <Chip tone={TENANCY_TONE[tenancyFull.status]}>{words(tenancyFull.status)}</Chip>
                      </Fact>
                      <Fact label="Term">
                        <span className="figure whitespace-nowrap">{formatDubaiDate(tenancyFull.startDate)}</span> –{" "}
                        <span className="figure whitespace-nowrap">{formatDubaiDate(tenancyFull.endDate)}</span>
                      </Fact>
                      <Fact label="Annual rent">
                        <Figure amount={Number(tenancyFull.annualRent)} />
                      </Fact>
                      <Fact label="Deposit">
                        {tenancyFull.depositAmount ? <Figure amount={Number(tenancyFull.depositAmount)} /> : "—"}
                      </Fact>
                      <Fact label="Ejari">
                        {tenancyFull.ejariNo ? <span className="figure">{tenancyFull.ejariNo}</span> : <span className="text-gap">missing</span>}
                      </Fact>
                      <Fact label="Notice period">
                        <span className="figure">{tenancyFull.noticePeriodDays} days</span>
                        {tenancyFull.noticePeriodDays !== 90 && <span className="ml-1 text-[12.5px] text-pending">contract override</span>}
                      </Fact>
                      <Fact label="Landlord">
                        {landlord ? (
                          <Link href={`/contacts/${landlord.id}`} className="underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                            {landlord.name}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </Fact>
                      <Fact label="Tenant">
                        {tenant ? (
                          <Link href={`/contacts/${tenant.id}`} className="underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                            {tenant.name}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </Fact>
                    </dl>
                  </section>

                  <section>
                    <SheetHeading meta={`${tenancyFull.deadlines.length} open`}>Open deadlines</SheetHeading>
                    {tenancyFull.deadlines.length === 0 ? (
                      <SheetNote>No open deadlines on this tenancy.</SheetNote>
                    ) : (
                      <RecordTable label="Tenancy deadlines" headers={["Due", "Kind", "Rule"]}>
                        {tenancyFull.deadlines.map((deadline) => (
                          <tr key={deadline.id}>
                            <RecordCell className="whitespace-nowrap">
                              <time dateTime={deadline.dueAt.toISOString().slice(0, 10)} className="figure">
                                {formatDubaiDate(deadline.dueAt)}
                              </time>
                            </RecordCell>
                            <RecordCell>{words(deadline.kind)}</RecordCell>
                            <RecordCell className="figure text-[12px] text-ink-muted">
                              {(deadline.computedFrom as { rule?: string } | null)?.rule ?? "—"}
                            </RecordCell>
                          </tr>
                        ))}
                      </RecordTable>
                    )}
                  </section>
                </>
              ) : (
                <Callout title="No active tenancy">Add one to generate the deadline calendar.</Callout>
              )}
            </div>

            <div className="min-w-0 space-y-8">
              {evidence && evidence.events.length > 0 && (
                <section aria-label="Recent activity">
                  <SheetHeading>Recent activity</SheetHeading>
                  <ol className="mb-3 divide-y divide-rule border-y border-rule">
                    {evidence.events.slice(0, 3).map((event) => (
                      <li key={event.id} className="py-2.5">
                        <time dateTime={event.occurredAt.toISOString()} className="figure text-xs text-ink-muted">
                          {formatDubaiDateTime(event.occurredAt)}
                        </time>
                        <Link href={`/properties/${id}?tab=evidence#event-${event.id}`}
                          className="mt-1 flex items-center text-[13.5px] font-medium underline-offset-2 hover:underline max-sm:min-h-11">
                          {event.title}
                        </Link>
                      </li>
                    ))}
                  </ol>
                  <Link href={`/properties/${id}?tab=evidence`} className="font-medium underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                    View evidence history
                  </Link>
                </section>
              )}
              {pos && renewalRisk?.latestIndex && tenancyFull && (
                <section>
                  <SheetHeading level={3}>Market position</SheetHeading>
                  <dl className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-x-6 gap-y-4">
                    <Fact label="Rent vs market">
                      <span className="figure">
                        {Math.abs(rentVsMarketPct)}% {rentVsMarketPct >= 0 ? "below" : "above"}
                      </span>
                    </Fact>
                    <Fact label="Increase band (Decree 43)">
                      <span className="figure">{pos.bandPct}%</span>
                    </Fact>
                    <Fact label="Index-based ceiling est.">
                      <Figure amount={pos.ceiling} />
                    </Fact>
                    <Fact label="Estimated value at risk">
                      <Figure amount={pos.valueAtRisk} />
                      /yr
                    </Fact>
                  </dl>
                  <SheetNote className="mt-3">
                    Estimated from the captured index{renewalRisk.latestIndex.isBenchmark ? " (community benchmark)" : ""}, source
                    captured <span className="figure">{formatDubaiDate(todayInDubai(renewalRisk.latestIndex.capturedAt))}</span>.{" "}
                    <Link href={`/renewals/${tenancyFull.id}?view=details`} className="text-ink underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                      Full report
                    </Link>
                  </SheetNote>
                </section>
              )}

              {tenancyFull && canReadMoveIn && (
                <section>
                  <SheetHeading level={3} meta={moveIn ? <Chip tone={moveIn.status === "COMPLETED" ? "onfile" : "pending"}>{words(moveIn.status)}</Chip> : undefined}>
                    Move-in handover
                  </SheetHeading>
                  {!moveIn && canWriteMoveIn ? (
                    <form action={createMoveInAction} className="space-y-3">
                      <input type="hidden" name="tenancyId" value={tenancyFull.id} />
                      <input type="hidden" name="propertyId" value={id} />
                      <RecordField label="Condition notes">
                        <input name="notes" className={recordInputClass} placeholder="e.g. two scratches on the kitchen counter" />
                      </RecordField>
                      <RecordSubmitButton variant="secondary" pendingLabel="Recording…">
                        Record move-in
                      </RecordSubmitButton>
                    </form>
                  ) : moveIn ? (
                    <div className="space-y-3 text-[13.5px]">
                      <dl className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-x-6 gap-y-3">
                        <Fact label="Landlord">
                          {moveIn.landlordAckAt ? (
                            <>
                              acknowledged <span className="figure">{formatDubaiDate(todayInDubai(moveIn.landlordAckAt))}</span>
                            </>
                          ) : (
                            <span className="text-pending">pending</span>
                          )}
                        </Fact>
                        <Fact label="Tenant">
                          {moveIn.tenantAckAt ? (
                            <>
                              acknowledged <span className="figure">{formatDubaiDate(todayInDubai(moveIn.tenantAckAt))}</span>
                            </>
                          ) : (
                            <span className="text-pending">pending</span>
                          )}
                        </Fact>
                      </dl>
                      {canAcknowledgeMoveIn && (!moveIn.landlordAckAt || !moveIn.tenantAckAt) && (
                        <div className="flex flex-wrap gap-2">
                          {!moveIn.landlordAckAt && <AckButton id={moveIn.id} propertyId={id} party="LANDLORD" label="Acknowledge as landlord" />}
                          {!moveIn.tenantAckAt && <AckButton id={moveIn.id} propertyId={id} party="TENANT" label="Acknowledge as tenant" />}
                        </div>
                      )}
                      {canWriteMoveIn && (
                        <form action={addMoveInPhotoAction} className="flex flex-wrap items-end gap-2">
                          <input type="hidden" name="id" value={moveIn.id} />
                          <input type="hidden" name="propertyId" value={id} />
                          <label className="flex flex-col gap-1 text-[13px] text-ink-soft">
                            <span>Photo</span>
                            <input name="file" type="file" required className="block max-w-[14rem] text-[13px] text-ink" />
                          </label>
                          <RecordSubmitButton variant="secondary" pendingLabel="Uploading…">
                            Add photo
                          </RecordSubmitButton>
                        </form>
                      )}
                      {!canWriteMoveIn && !canAcknowledgeMoveIn && (
                        <SheetNote>Move-in changes and acknowledgements are completed by an authorized operator or party.</SheetNote>
                      )}
                    </div>
                  ) : (
                    <SheetNote>No move-in record has been created. An authorized operator can record the handover.</SheetNote>
                  )}
                </section>
              )}

              {assetFacts.length > 0 && (
                <section>
                  <SheetHeading level={3}>Property</SheetHeading>
                  <dl className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-x-6 gap-y-3">
                    {assetFacts.map((fact) => (
                      <Fact key={fact.label} label={fact.label}>
                        <span className="figure">{fact.value}</span>
                      </Fact>
                    ))}
                  </dl>
                </section>
              )}
            </div>
          </div>
        )}

        {tab === "payments" &&
          (tenancyFull ? (
            <section>
              <SheetHeading
                meta={paymentClearance(tenancyFull.paymentItems).summary}
              >
                Payment schedule
              </SheetHeading>
              {tenancyFull.paymentItems.length > 0 && (
                <SheetNote className="mb-3 sm:hidden">Scroll across for cheque details and payment status.</SheetNote>
              )}
              {tenancyFull.paymentItems.length === 0 ? (
                <SheetNote>No instalments recorded for this tenancy.</SheetNote>
              ) : (
                <RecordTable label="Payment schedule" headers={["No.", "Due", "Amount", "Instrument", "Cheque no", "Bank", "Status", "Actions"]}>
                  {tenancyFull.paymentItems.map((item) => (
                    <PaymentRow
                      key={item.id}
                      item={{
                        id: item.id,
                        seq: item.seq,
                        dueDate: item.dueDate,
                        amount: String(item.amount),
                        instrument: item.instrument,
                        chequeNo: item.chequeNo,
                        bank: item.bank,
                        status: item.status,
                      }}
                      propertyId={id}
                      canWrite={canWritePayments}
                    />
                  ))}
                </RecordTable>
              )}
              <SheetNote className="mt-4">Record-keeping only — Seneschal never holds funds.</SheetNote>
            </section>
          ) : (
            <Callout title="No payment schedule">There&apos;s no tenancy on this unit yet.</Callout>
          ))}

        {tab === "documents" && (
          <div className="space-y-8">
            <section>
              <SheetHeading>Add a document</SheetHeading>
              {canWriteDocuments ? (
                <UploadForm
                  scopeType={tenancy ? "TENANCY" : "PROPERTY"} scopeId={tenancy?.id ?? id}
                  back={`/properties/${id}?tab=documents${origin.params}${selection}`}
                  uploadedId={docs.find((doc) => doc.id === query.uploaded)?.id}
                />
              ) : (
                <SheetNote>Documents can be uploaded by an authorized operator. You can review the files already on record below.</SheetNote>
              )}
            </section>
            <section>
              <SheetHeading meta={`${docs.length} on file`}>Documents on file</SheetHeading>
              {docs.length === 0 ? (
                <SheetNote>No documents on file for this property.</SheetNote>
              ) : (
                <RecordTable label="Property documents" headers={["File", "Kind", "Uploaded", "SHA-256"]}>
                  {docs.map((doc) => (
                    <tr key={doc.id}>
                      <RecordCell>
                        <Link href={`/vault/${doc.id}`} className="text-ink underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                          {doc.fileName}
                        </Link>
                      </RecordCell>
                      <RecordCell>{words(doc.kind)}</RecordCell>
                      <RecordCell className="whitespace-nowrap">
                        <time dateTime={doc.createdAt.toISOString()} className="figure">
                          {formatDubaiDate(todayInDubai(doc.createdAt))}
                        </time>
                      </RecordCell>
                      <RecordCell className="figure text-[12px] text-ink-muted">{doc.sha256.slice(0, 16)}…</RecordCell>
                    </tr>
                  ))}
                </RecordTable>
              )}
            </section>
          </div>
        )}

        {tab === "evidence" &&
          (!canReadEvidence || !evidence ? (
            <Callout title="Evidence detail is restricted">
              Your role can review the property record, but the evidence ledger requires evidence-read access.
            </Callout>
          ) : evidence.events.length === 0 ? (
            <Callout title="No evidence yet">Actions on this property will appear here.</Callout>
          ) : (
            <section>
              <SheetHeading meta={<RecordLinkButton href={`/evidence?property=${id}`}>Open filtered evidence</RecordLinkButton>}>
                Property evidence
              </SheetHeading>
              <SheetNote className="mb-4">
                Newest first
                {evidence.total > evidence.events.length && (
                  <>
                    ; the latest <span className="figure">{evidence.events.length}</span> of{" "}
                    <span className="figure">{evidence.total}</span> entries
                  </>
                )}
                . Entries are never edited; a correction is a new entry that points to the one it corrects.
              </SheetNote>
              <EvidenceRegister events={evidence.events} order="desc" total={evidence.total} />
            </section>
          ))}
      </FolderTabs>

      {pos && tab === "tenancy" && (
        <RecordFootnote>
          Decree No. (43) of 2013 figures are estimates anchored to a recorded source. Seneschal provides software and a
          record — it is not a broker or legal adviser.
        </RecordFootnote>
      )}
    </RecordScope>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <dt className="text-[12px] text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-[14px] text-ink">{children}</dd>
    </div>
  );
}

function AckButton({ id, propertyId, party, label }: { id: string; propertyId: string; party: "LANDLORD" | "TENANT"; label: string }) {
  return (
    <form action={acknowledgeMoveInOperatorAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="propertyId" value={propertyId} />
      <input type="hidden" name="party" value={party} />
      <RecordSubmitButton variant="secondary" pendingLabel="Saving…">
        {label}
      </RecordSubmitButton>
    </form>
  );
}
