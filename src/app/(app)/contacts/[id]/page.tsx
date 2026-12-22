import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { AuthzError, hasCapability } from "@/server/authz";
import { formatDubaiDate } from "@/server/calculators/dates";
import { getContactDetail } from "@/server/services/contacts";
import { hasActiveMessagingConsent } from "@/server/services/consent";
import { Chip, Figure, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PortfolioList, portfolioName, portfolioRow } from "../../_components/PortfolioList";
import { ProofStatus } from "../../proofs/ProofStatus";
import {
  grantMessagingConsentAction,
  revokeMessagingConsentAction,
  verifyLandlordAction,
  revokeLandlordVerificationAction,
} from "../../actions";

const contractColumns = "lg:grid-cols-[minmax(0,1.4fr)_7rem_8.5rem_minmax(0,1fr)]";
const proofColumns = "lg:grid-cols-[minmax(0,1fr)_8rem_8rem]";

export default async function ContactDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const ctx = await requireCtx();
  let detail;
  try {
    detail = await getContactDetail(ctx, id);
  } catch (error) {
    if (error instanceof AuthzError) notFound();
    throw error;
  }
  const { contact, tenancies, proofRequests } = detail;
  const canMessage = hasCapability(ctx, "messaging.manage") && !!contact.phone;
  const messagingOptedIn = canMessage && await hasActiveMessagingConsent({ contactId: id }, ctx.workspaceId);
  const canVerify = hasCapability(ctx, "landlords.verify") && contact.kind === "OWNER";
  const isVerified = !!contact.verifiedAt;
  const canSelectContract = hasCapability(ctx, "payments.read");
  const kind = contact.kind[0] + contact.kind.slice(1).toLowerCase().replaceAll("_", " ");
  const facts = [
    { label: "Email", value: contact.email },
    { label: "Phone", value: contact.phone, figure: true },
    { label: "Emirates ID", value: contact.emiratesId, figure: true },
    { label: "Nationality", value: contact.nationality },
    { label: "License no", value: contact.licenseNo, figure: true },
    { label: "Licensing authority", value: contact.licensingAuthority },
  ];

  return (
    <RecordScope>
      <div className="max-w-5xl [overflow-wrap:anywhere]">
        <a href={q ? `/contacts?q=${encodeURIComponent(q)}` : "/contacts"}
          className="mb-2 inline-flex min-h-11 items-center text-[13px] text-ink-soft underline underline-offset-2 hover:text-ink sm:min-h-6">
          {q ? "Back to contact search" : "All contacts"}
        </a>
        <WorkspaceHeader
          title={contact.name}
          summary={<>{kind}{contact.company && ` · ${contact.company}`}</>}
          actions={isVerified && <Chip tone="onfile">Verified landlord</Chip>}
        />
        <Sheet label="Contact details">
          <SheetHeading>Contact details</SheetHeading>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {facts.map(({ label, value, figure }) => (
              <div key={label} className="min-w-0">
                <dt className="text-[13px] text-ink-soft">{label}</dt>
                <dd className={figure ? "figure" : undefined}>{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {contact.notes && <p className="mt-4 whitespace-pre-line text-sm text-ink-soft">{contact.notes}</p>}

          {canVerify && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
              <div className="min-w-0 flex-[1_1_20rem]">
                <SheetHeading level={3} className="!mb-1">Landlord verification</SheetHeading>
                <SheetNote>
                  {contact.verifiedAt
                    ? <>Identity and ownership verified on <span className="figure">{formatDubaiDate(contact.verifiedAt)}</span>.</>
                    : "Confirm identity and ownership before verifying this landlord."}
                </SheetNote>
              </div>
              <form action={isVerified ? revokeLandlordVerificationAction : verifyLandlordAction}>
                <input type="hidden" name="contactId" value={id} />
                <RecordSubmitButton variant={isVerified ? "secondary" : "primary"} pendingLabel="Saving…">
                  {isVerified ? "Revoke verification" : "Verify landlord"}
                </RecordSubmitButton>
              </form>
            </div>
          )}
          {canMessage && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
              <div className="min-w-0 flex-[1_1_20rem]">
                <SheetHeading level={3} className="!mb-1">WhatsApp messaging</SheetHeading>
                <SheetNote>
                  {messagingOptedIn
                    ? "Opted in. Notifications use WhatsApp where enabled, otherwise email."
                    : "Email only. Record an opt-in after the contact agrees to WhatsApp messages."}
                </SheetNote>
              </div>
              <form action={messagingOptedIn ? revokeMessagingConsentAction : grantMessagingConsentAction}>
                <input type="hidden" name="contactId" value={id} />
                <RecordSubmitButton variant="secondary" pendingLabel="Saving…">
                  {messagingOptedIn ? "Revoke consent" : "Record opt-in"}
                </RecordSubmitButton>
              </form>
            </div>
          )}
        </Sheet>

        <section className="mt-6">
          <SheetHeading meta={<span className="figure">{tenancies.length}</span>}>Contracts</SheetHeading>
          {tenancies.length ? (
            <PortfolioList
              label="Contracts"
              columns={contractColumns}
              headings={<><span>Property &amp; role</span><span>Term</span><span className="text-right">Annual rent</span><span>Ejari</span></>}
            >
              {tenancies.map((tenancy) => {
                const { property } = tenancy;
                const archived = tenancy.archivedAt || tenancy.status === "ARCHIVED";
                const role = tenancy.landlordContactId === id ? "Landlord" : "Tenant";
                const fields = (
                  <>
                    <span>
                      <span className={archived ? "font-semibold" : portfolioName}>
                        {[property.community, property.building, property.unitNo].filter(Boolean).join(" · ")}
                      </span>
                      <span className="mt-0.5 block text-[13px] text-ink-soft">
                        {role}{archived ? " · Archived tenancy" : !canSelectContract ? " · View property" : ""}
                      </span>
                    </span>
                    <span className="text-[13px]">
                      <span className="sr-only">Term </span>
                      <span className="figure">{formatDubaiDate(tenancy.startDate)}</span>
                      <span className="lg:sr-only"> to </span>
                      <span className="figure lg:block">{formatDubaiDate(tenancy.endDate)}</span>
                    </span>
                    <span className="text-[13px] lg:text-right">
                      <span className="text-ink-soft lg:sr-only">Annual rent </span>
                      <Figure amount={Number(tenancy.annualRent)} />
                    </span>
                    <span className="text-[13px]">
                      <span className="text-ink-soft lg:sr-only">Ejari </span>
                      <span className="figure">{tenancy.ejariNo ?? "—"}</span>
                    </span>
                  </>
                );
                // The property file only honours a specific tenancy for payment readers.
                const suffix = canSelectContract ? `?tab=tenancy&tenancyId=${tenancy.id}` : "";
                return (
                  <li key={tenancy.id}>
                    {archived ? <div className={`${portfolioRow} ${contractColumns}`}>{fields}</div> : (
                      <Link prefetch={false} href={`/properties/${property.id}${suffix}`} className={`group ${portfolioRow} ${contractColumns}`}>
                        {fields}
                      </Link>
                    )}
                  </li>
                );
              })}
            </PortfolioList>
          ) : (
            <Sheet><SheetNote>No contracts for this contact in your view.</SheetNote></Sheet>
          )}
        </section>

        {hasCapability(ctx, "proofs.read") && proofRequests.length > 0 && (
          <section className="mt-6">
            <SheetHeading>Assigned proof requests</SheetHeading>
            <PortfolioList label="Assigned proof requests" columns={proofColumns}
              headings={<><span>Request</span><span>Due</span><span>Status</span></>}>
              {proofRequests.map((request) => (
                <li key={request.id}>
                  <Link href={`/proofs/${request.id}`} prefetch={false} className={`group ${portfolioRow} ${proofColumns}`}>
                    <span className={portfolioName}>{request.title}</span>
                    <span className="text-[13px]">
                      {request.dueAt
                        ? <><span className="text-ink-soft lg:sr-only">Due </span><span className="figure">{formatDubaiDate(request.dueAt)}</span></>
                        : "No due date"}
                    </span>
                    <ProofStatus status={request.status} />
                  </Link>
                </li>
              ))}
            </PortfolioList>
          </section>
        )}
      </div>
    </RecordScope>
  );
}
