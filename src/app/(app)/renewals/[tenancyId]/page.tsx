import { notFound } from "next/navigation";
import { deliveryLabel } from "@/server/notify/delivery";
import { canActOnRenewal, renewalActionLinkText } from "@/lib/renewalActionCopy";
import { renewalApprovalRequired } from "@/server/services/workspace";
import { ownerSignOffStatus } from "@/server/services/approvals";
import Link from "next/link";
import { hasCapability } from "@/server/authz";
import { requireCtx } from "@/server/auth/request";
import { agreedChequeCount, successorDates } from "@/server/services/renewalTerms";
import { getRenewalWorkspace } from "@/server/services/renewalWorkspace";
import type { RenewalWorkspaceTask } from "@/server/services/renewalWorkspace";
import type { RenewalRisk } from "@/server/services/renewals";
import type { Exhibit } from "@/server/services/exhibits";
import { formatDubaiDate, formatDubaiDateTime, isoDate, todayInDubai } from "@/server/calculators/dates";
import {
  Callout,
  Chip,
  type ChipTone,
  Cite,
  CiteNotes,
  Figure,
  FolderTabs,
  RecordCell,
  RecordField,
  RecordFootnote,
  recordInputClass,
  recordButtonClass,
  RecordLinkButton,
  RecordScope,
  RecordTable,
  SheetHeading,
  SheetNote,
} from "@/components/record/kit";
import { EvidenceRegister } from "@/components/record/EvidenceRegister";
import { Lifeline } from "@/components/record/Lifeline";
import { ExhibitStrip } from "@/components/record/ExhibitStrip";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import {
  acceptOfferAction,
  captureIndexAction,
  confirmNoticeServiceAction,
  mintRenewedTenancyAction,
  openRenewalCaseAction,
  proposeOfferAction,
  sendOfferToTenantAction,
  serveNoticeAction,
} from "../../actions";
import { ResendProposalForm } from "./ResendProposalForm";
import { RecordActionForm } from "@/components/record/RecordActionForm";
import { RequestOwnerApprovalForm } from "./RequestOwnerApprovalForm";

// The renewal case, in the Record look (CLAUDE.md, screen order step 2): the
// action brief and working view first, with timeline and exhibits below.
// Every write still goes through the same server
// actions and services; this page only changes how the record reads.

type WorkspaceView = "case" | "terms" | "evidence" | "details";

const VIEWS: { value: WorkspaceView; label: string }[] = [
  { value: "case", label: "Case" },
  { value: "terms", label: "Terms" },
  { value: "evidence", label: "Evidence" },
  { value: "details", label: "Details" },
];

export default async function RenewalWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenancyId: string }>;
  searchParams: Promise<{ view?: string; receipt?: string }>;
}) {
  const { tenancyId } = await params;
  const query = await searchParams;
  const ctx = await requireCtx();

  let workspace;
  try {
    workspace = await getRenewalWorkspace(ctx, tenancyId);
  } catch {
    notFound();
  }

  const view = VIEWS.some((candidate) => candidate.value === query.view)
    ? (query.view as WorkspaceView)
    : "case";
  const { risk, tasks, lifeline, exhibits, events, successor, capabilities } = workspace!;
  const currentOffer = risk.offers.at(-1);
  const [signOff, approvalRequired] = view === "terms" && capabilities.canDecide && currentOffer && !risk.renewalCase?.renewedTenancyId
    ? await Promise.all([ownerSignOffStatus(ctx, currentOffer.id), renewalApprovalRequired(ctx)])
    : [null, false] as const;
  const receipt = tasks.find((task) => task.code === query.receipt)?.receipt;
  const t = risk.tenancy;
  const property = t.property;
  const unit = [property.community, property.building, property.unitNo].filter(Boolean).join(" · ") || "Unit";
  const action = risk.nextAction;
  const canAct = canActOnRenewal(action, capabilities);
  const responsible = action.responsibleLayer;
  const isClosed = action.code === "REVIEW_COMPLETED_CASE" || action.code === "NO_ACTION";
  const isWaiting = action.code === "AWAIT_TENANT";
  const showNoticeDate = !isClosed && !isWaiting && risk.currentNotice?.status !== "SERVED";
  const renewalYear = new Date(t.endDate.getTime() + 86_400_000).getUTCFullYear();
  const hrefFor = (exhibit: Exhibit) => `/renewals/${tenancyId}?view=${exhibit.view}`;

  return (
    <RecordScope>
      <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-ink-muted [overflow-wrap:anywhere]">
        <Link href="/renewals" className="text-ink-soft underline underline-offset-2 hover:text-ink max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
          Renewals
        </Link>{" "}
        / {hasCapability(ctx, "properties.read") ? (
          <Link href={`/properties/${property.id}`} className="text-ink-soft underline underline-offset-2 hover:text-ink max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
            {unit} · Property file
          </Link>
        ) : unit}
      </nav>

      <header className="mb-5 flex flex-wrap [overflow-wrap:anywhere] items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <h1 className="font-slab text-[30px] font-semibold leading-tight tracking-[-0.01em]">{unit}</h1>
          <p className="mt-1.5 text-[13.5px] text-ink-soft">
            Renewal case
            {" · "}contract <span className="figure whitespace-nowrap">{formatDubaiDate(t.startDate)}</span> – <span className="figure whitespace-nowrap">{formatDubaiDate(t.endDate)}</span>
            {t.ejariNo && (
              <>
                {" · "}Ejari <span className="figure">{t.ejariNo}</span>
              </>
            )}
            {" · "}
            <Chip tone={caseTone(risk)}>{caseStatusWords(risk)}</Chip>
          </p>
        </div>
      </header>

      <section aria-labelledby="case-brief" className="mb-5 rounded-md border border-sheet-line bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="case-brief" className="text-[15px] font-semibold">
            {isClosed ? "Case outcome" : isWaiting ? "Waiting on tenant" : "Next step"}
          </h2>
          {!isClosed && !isWaiting && (action.urgency === "CRITICAL" || action.urgency === "WARN") && (
            <Chip tone={action.urgency === "CRITICAL" ? "gap" : "pending"}>
              {action.urgency === "CRITICAL" ? "Urgent" : "Needs review"}
            </Chip>
          )}
          {!canAct && <Chip tone="neutral">View only</Chip>}
          {action.approvalBlocked && <Chip tone="pending">Owner sign-off required</Chip>}
        </div>
        <p className="mt-2 text-sm leading-relaxed text-ink">{action.reason}</p>
        {(responsible || showNoticeDate) && (
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
            {responsible && <div><dt className="text-ink-soft">{isWaiting ? "Waiting on" : "Responsible role"}</dt><dd className="font-medium">{responsible}</dd></div>}
            {showNoticeDate && <div><dt className="text-ink-soft">{risk.gatePassed ? "Notice deadline passed" : "Notice deadline"}</dt><dd className="figure font-medium">{formatDubaiDate(risk.noticeGateAt)} · Dubai</dd></div>}
          </dl>
        )}
        {receipt && (
          <p id="saved-step" role="status" className="mt-4 scroll-mt-24 border-l-2 border-onfile bg-onfile-tint px-4 py-3 text-sm text-ink">
            <strong className="text-onfile">Saved</strong> · {receipt.label} · <span className="figure">{formatDubaiDateTime(receipt.at)}</span>
          </p>
        )}
        <div className="mt-4 flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
          <a className={recordButtonClass("primary")} href={action.href}>{renewalActionLinkText(action, capabilities)}</a>
          {capabilities.canExportEvidence && (
            <RecordLinkButton href={`/api/v1/tenancies/${tenancyId}/evidence-pack.pdf`}>Download evidence pack</RecordLinkButton>
          )}
        </div>
      </section>

      <div className="mt-6">
        <FolderTabs
          label="Renewal workspace views"
          current={view}
          tabs={VIEWS.map((candidate) => ({ ...candidate, href: `/renewals/${tenancyId}?view=${candidate.value}` }))}
        >
          {view === "case" && <CaseView risk={risk} tasks={tasks} tenancyId={tenancyId} canWrite={capabilities.canWrite} canDecide={capabilities.canDecide} />}
          {view === "terms" && (
            <TermsView approvalRequired={approvalRequired} signOff={signOff} risk={risk} tenancyId={tenancyId} canWrite={capabilities.canWrite} canDecide={capabilities.canDecide} />
          )}
          {view === "evidence" && (
            <EvidenceView
              events={events}
              successor={successor}
              tenancyId={tenancyId}
              canReadEvidence={capabilities.canReadEvidence}
              canExportEvidence={capabilities.canExportEvidence}
            />
          )}
          {view === "details" && <DetailsView risk={risk} successor={successor} />}
        </FolderTabs>
      </div>

      <div className="mt-6 space-y-5">
        <details className="rounded-md border border-sheet-line bg-white">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold">View tenancy timeline</summary>
          <div className="px-3 pb-3"><Lifeline line={lifeline} /></div>
        </details>
        <ExhibitStrip exhibits={exhibits} title={`Renewal ${renewalYear} bundle`} hrefFor={hrefFor} current={view} />
      </div>

      <RecordFootnote>
        Decree No. (43) of 2013 figures are estimates anchored to a recorded source. Seneschal provides software and a
        record — it is not a broker or legal adviser. Review official sources before acting.
      </RecordFootnote>
    </RecordScope>
  );
}

function caseStatusWords(risk: RenewalRisk): string {
  const status = risk.renewalCase?.status;
  if (!status) return "case not open";
  return status.toLowerCase().replace(/_/g, " ");
}

function caseTone(risk: RenewalRisk): ChipTone {
  const status = risk.renewalCase?.status;
  if (!status) return "neutral";
  if (status === "RENEWED" || status === "AGREED") return "onfile";
  if (status === "LAPSED") return "gap";
  if (status === "DECLINED") return "neutral";
  return "pending";
}

// ── Case ────────────────────────────────────────────────────────────────────

const URGENCY_TONE: Record<string, ChipTone> = { CRITICAL: "gap", WARN: "pending", NORMAL: "neutral" };

const STEP_WORD: Record<RenewalWorkspaceTask["state"], string> = {
  COMPLETED: "Done",
  CURRENT: "Current",
  BLOCKED: "Awaiting",
  FUTURE: "Later",
  NOT_APPLICABLE: "Not applicable",
};

const STEP_TONE: Record<RenewalWorkspaceTask["state"], ChipTone> = {
  COMPLETED: "onfile",
  CURRENT: "pending",
  BLOCKED: "pending",
  FUTURE: "neutral",
  NOT_APPLICABLE: "neutral",
};

function CaseView({
  risk,
  tasks,
  tenancyId,
  canWrite,
  canDecide,
}: {
  risk: RenewalRisk;
  tasks: RenewalWorkspaceTask[];
  tenancyId: string;
  canWrite: boolean;
  canDecide: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <section id="active-task" tabIndex={-1} className="scroll-mt-24" aria-labelledby="active-task-title">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="active-task-title" className="font-slab text-[22px] font-semibold leading-tight">
            {risk.nextAction.label}
          </h2>
          {risk.nextAction.urgency !== "NONE" && (
            <Chip tone={URGENCY_TONE[risk.nextAction.urgency] ?? "neutral"}>
              {risk.nextAction.urgency.toLowerCase()} priority
            </Chip>
          )}
        </div>
        <SheetNote className="mb-5 max-w-2xl">{risk.nextAction.reason}</SheetNote>
        <ActiveTask risk={risk} tenancyId={tenancyId} canWrite={canWrite} canDecide={canDecide} />
      </section>

      <section aria-labelledby="steps-title">
        <SheetHeading meta={<><span className="figure">{tasks.filter((task) => task.state === "COMPLETED").length}</span> of <span className="figure">{tasks.length}</span> done</>}>
          <span id="steps-title">Renewal steps</span>
        </SheetHeading>
        <ol>
          {tasks.map((task) => (
            <li key={task.code} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-baseline gap-x-2 border-t border-rule py-2 text-[13.5px]">
              <span className="figure text-[12px] text-ink-muted">{String(task.number).padStart(2, "0")}</span>
              <span className="min-w-0">
                <span className={task.state === "FUTURE" ? "text-ink-soft" : "font-medium text-ink"}>{task.title}</span>
                {task.state === "COMPLETED" && task.receipt ? (
                  <span className="block text-[12px] text-ink-muted">
                    {task.receipt.label} · <span className="figure">{formatDubaiDateTime(task.receipt.at)}</span>
                    {task.receipt.eventId && (
                      <>
                        {" · "}
                        <Link href={`/renewals/${tenancyId}?view=evidence#event-${task.receipt.eventId}`} className="text-ink-soft underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                          receipt<span className="sr-only"> for {task.title}</span>
                        </Link>
                      </>
                    )}
                  </span>
                ) : task.state === "FUTURE" && task.prerequisite ? (
                  <span className="block text-[12px] text-ink-muted">{task.prerequisite}</span>
                ) : task.state === "CURRENT" || task.state === "BLOCKED" ? (
                  <span className="block text-[12px] text-ink-soft">{task.summary}</span>
                ) : null}
              </span>
              <Chip tone={STEP_TONE[task.state]}>{STEP_WORD[task.state]}</Chip>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function ActiveTask({
  risk,
  tenancyId,
  canWrite,
  canDecide,
}: {
  risk: RenewalRisk;
  tenancyId: string;
  canWrite: boolean;
  canDecide: boolean;
}) {
  switch (risk.nextAction.code) {
    case "CAPTURE_INDEX":
    case "VERIFY_INDEX_SOURCE":
      return canWrite ? (
        <CaptureIndexForm tenancyId={tenancyId} currentRent={Number(risk.tenancy.annualRent)} />
      ) : (
        <ReadOnlyNote>Index sources are captured by an authorized renewal operator. The current source and estimate remain visible under Details.</ReadOnlyNote>
      );
    case "OPEN_CASE":
      return canWrite ? (
        <RecordActionForm save={openRenewalCaseAction}>
          <input type="hidden" name="tenancyId" value={tenancyId} />
          <RecordSubmitButton pendingLabel="Saving…">Open renewal case</RecordSubmitButton>
        </RecordActionForm>
      ) : (
        <ReadOnlyNote>An authorized renewal operator opens the case. You can continue to review the source and dates.</ReadOnlyNote>
      );
    case "SERVE_NOTICE":
    case "ADD_SERVICE_EVIDENCE":
      return risk.renewalCase ? (
        <NoticeService renewalCaseId={risk.renewalCase.id} tenancyId={tenancyId} notice={risk.currentNotice} canDecide={canDecide} />
      ) : (
        <ReadOnlyNote>The renewal case must be opened before notice service can be recorded.</ReadOnlyNote>
      );
    case "PREPARE_TERMS":
    case "SEND_OFFER":
    case "AWAIT_TENANT":
    case "REVIEW_DELIVERY":
    case "REVIEW_COUNTER":
    case "COMPLETE_RENEWAL":
      return <a className={recordButtonClass("primary")} href={`/renewals/${tenancyId}?view=terms`}>Open terms workspace</a>;
    case "REVIEW_COMPLETED_CASE":
    case "NO_ACTION":
      return <a className={recordButtonClass("primary")} href={`/renewals/${tenancyId}?view=evidence`}>Review case evidence</a>;
    default:
      return (
        <ReadOnlyNote>
          This case needs fiduciary review. The system will not infer a legal or operational action from an unexpected record combination.
        </ReadOnlyNote>
      );
  }
}

function CaptureIndexForm({ tenancyId, currentRent }: { tenancyId: string; currentRent: number }) {
  return (
    <div>
      <SheetNote className="mb-4">
        Current rent <Figure amount={currentRent} />/yr. An official DLD/RERA source requires a source reference; otherwise
        the figure remains a provisional concierge estimate.
      </SheetNote>
      <RecordActionForm save={captureIndexAction} className="grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="tenancyId" value={tenancyId} />
        <RecordField label="Index average market rent (AED/yr)">
          <input name="marketRentAvg" type="number" min="1" step="1" required className={recordInputClass} placeholder="e.g. 96000" />
        </RecordField>
        <RecordField label="Captured on">
          <input name="capturedAt" type="date" className={recordInputClass} />
        </RecordField>
        <RecordField label="Source">
          <select name="indexSource" defaultValue="MANUAL_CONCIERGE" className={recordInputClass}>
            <option value="MANUAL_CONCIERGE">Concierge estimate (provisional)</option>
            <option value="SMART_RENTAL_INDEX_2025">DLD Smart Rental Index</option>
            <option value="RERA_INDEX_LEGACY">RERA index (legacy)</option>
          </select>
        </RecordField>
        <RecordField label="Source reference (URL / screenshot id)">
          <input name="sourceRef" className={recordInputClass} placeholder="required for an official source" />
        </RecordField>
        <RecordField label="Comparable basis (optional)" className="sm:col-span-2">
          <input name="comparableBasis" className={recordInputClass} placeholder="e.g. 2BR, Marina Heights" />
        </RecordField>
        <div className="sm:col-span-2">
          <RecordSubmitButton pendingLabel="Saving…">Save index figure</RecordSubmitButton>
        </div>
      </RecordActionForm>
    </div>
  );
}

const SERVICE_METHODS = ["EMAIL", "COURIER", "IN_PERSON", "REGISTERED_POST", "OTHER"] as const;

function NoticeService({
  renewalCaseId,
  tenancyId,
  notice,
  canDecide,
}: {
  renewalCaseId: string;
  tenancyId: string;
  notice: RenewalRisk["currentNotice"];
  canDecide: boolean;
}) {
  const served = notice?.status === "SERVED";
  const pending = notice?.status === "SERVICE_RECORDED_PENDING_EVIDENCE";
  const label = (method: string) => method.replace(/_/g, " ").toLowerCase();
  return (
    <div className="space-y-4">
      <SheetNote>A notice is recorded as served only with a delivery reference, service document, or signed attestation.</SheetNote>
      {served ? (
        <Callout tone="onfile" role="status">
          Notice served{notice.serviceMethod ? ` via ${label(notice.serviceMethod)}` : ""}, with evidence on file.
        </Callout>
      ) : canDecide ? (
        <>
          {pending && (
            <Callout tone="pending" role="status">
              Service is recorded but remains awaiting proof. The case has not advanced to served.
            </Callout>
          )}
          <RecordActionForm save={pending ? confirmNoticeServiceAction : serveNoticeAction} className="space-y-4">
            <input type="hidden" name="renewalCaseId" value={renewalCaseId} />
            <input type="hidden" name="tenancyId" value={tenancyId} />
            {pending && <input type="hidden" name="noticeId" value={notice!.id} />}
            <RecordField label="Service method" className="max-w-xs">
              <select name="serviceMethod" defaultValue={notice?.serviceMethod ?? "EMAIL"} className={recordInputClass}>
                {SERVICE_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {label(method)}
                  </option>
                ))}
              </select>
            </RecordField>
            <fieldset className="grid min-w-0 grid-cols-1 gap-4 rounded-md border border-dashed border-sheet-line px-4 pb-4 pt-2 sm:grid-cols-2">
              <legend className="px-1 text-[13px] font-medium text-ink">Proof of service — provide at least one</legend>
              <RecordField label="Delivery reference" hint="Courier tracking no., registered-post ref, or inbox reference.">
                <input name="serviceRef" className={recordInputClass} placeholder="courier / inbox ref" />
              </RecordField>
              <RecordField label="Service document" hint="A delivery receipt, signed copy, or similar.">
                <input type="file" name="file" className="w-full min-w-0 max-w-full text-[13px] text-ink-soft file:mr-3 file:h-11 sm:file:h-8 file:rounded-md file:border file:border-sheet-line file:bg-white file:px-3 file:text-ink" />
              </RecordField>
              <label className="flex cursor-pointer items-center gap-2 text-[13.5px] text-ink max-sm:min-h-11 sm:col-span-2">
                <input type="checkbox" name="attest" value="yes" className="h-4 w-4 shrink-0 accent-[var(--color-ink)]" /> I attest this notice was served as recorded
              </label>
              <RecordField label="Attested by (name)">
                <input name="attestedBy" className={recordInputClass} />
              </RecordField>
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <RecordSubmitButton pendingLabel="Saving…" variant="secondary">
                {pending ? "Confirm service with evidence" : "Record notice service"}
              </RecordSubmitButton>
              <span className="text-[12.5px] text-ink-muted">
                {pending ? "Proof is required to move the notice to served." : "Without proof, service remains recorded but awaiting evidence."}
              </span>
            </div>
          </RecordActionForm>
        </>
      ) : (
        <ReadOnlyNote>Notice service and proof are recorded by a decision-authorized fiduciary or manager.</ReadOnlyNote>
      )}
    </div>
  );
}

function ReadOnlyNote({ children }: { children: React.ReactNode }) {
  return <Callout>{children}</Callout>;
}

// ── Terms ───────────────────────────────────────────────────────────────────

const OFFER_TONE: Record<string, ChipTone> = {
  SENT: "pending",
  COUNTERED: "pending",
  ACCEPTED: "onfile",
  SUPERSEDED: "neutral",
  WITHDRAWN: "neutral",
};

function TermsView({
  risk,
  tenancyId,
  canWrite,
  canDecide,
  signOff,
  approvalRequired,
}: {
  approvalRequired: boolean;
  signOff: Awaited<ReturnType<typeof ownerSignOffStatus>> | null;
  risk: RenewalRisk;
  tenancyId: string;
  canWrite: boolean;
  canDecide: boolean;
}) {
  if (!risk.renewalCase) {
    return (
      <div className="space-y-3">
        <SheetHeading>No renewal case</SheetHeading>
        <SheetNote>Open the case from the Case view before recording terms.</SheetNote>
        <RecordLinkButton href={`/renewals/${tenancyId}?view=case`}>Back to case</RecordLinkButton>
      </div>
    );
  }

  const t = risk.tenancy;
  const property = t.property;
  const ownerContactId = t.landlordContactId ?? property.ownerContactId;
  const acceptedOffer = risk.offers.find((offer) => offer.id === risk.renewalCase?.decidedOfferId && offer.status === "ACCEPTED") ?? null;
  const latestOffer = risk.offers.at(-1) ?? null;
  const canPropose = canWrite && ["PREPARE_TERMS", "REVIEW_COUNTER"].includes(risk.nextAction.code);
  const blocked = risk.nextAction.approvalBlocked || (approvalRequired && signOff !== "Approved");
  const canSend = !blocked && canWrite && risk.nextAction.code === "SEND_OFFER";
  const canAccept = !blocked && canDecide && risk.nextAction.code === "REVIEW_COUNTER";
  const cited = risk.offers.filter((offer) => offer.permittedMaxSnapshot != null);

  const difference = latestOffer ? latestOffer.annualRent - Number(t.annualRent) : 0;
  return (
    <div id="active-task" tabIndex={-1} role="group" aria-label="Renewal terms" className="scroll-mt-6 space-y-6">
      <section aria-label="Renewal review">
        <SheetHeading meta={latestOffer && <Chip tone={latestOffer.status === "ACCEPTED" ? "onfile" : "neutral"}>
          {latestOffer.party === "TENANT" ? "Tenant" : "Landlord"} · v{latestOffer.version}
        </Chip>}>Review terms</SheetHeading>
        <SheetNote className="mb-4">{risk.nextAction.reason}</SheetNote>
        {latestOffer && (
          <div className="mb-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-rule p-4">
                <p className="text-ink-soft">Current annual rent</p>
                <Figure className="my-1 block text-[17px]" amount={Number(t.annualRent)} />
                <p className="text-ink-soft [overflow-wrap:anywhere]">{t.paymentTermsNote || "No payment terms recorded"}</p>
                <p className="figure mt-1 text-xs text-ink-muted">{formatDubaiDate(t.startDate)} – {formatDubaiDate(t.endDate)}</p>
              </div>
              <div className="rounded-md border border-sheet-line bg-desk p-4">
                <p className="text-ink-soft">{latestOffer.status === "ACCEPTED" ? "Accepted" : "Proposed"} annual rent · v{latestOffer.version}</p>
                <Figure className="my-1 block text-[17px]" amount={latestOffer.annualRent} />
                <p className="text-ink-soft [overflow-wrap:anywhere]">{latestOffer.paymentSchedule}</p>
                <p className="figure mt-1 text-xs text-ink-muted">
                  {latestOffer.proposedStartDate && latestOffer.proposedEndDate
                    ? `${formatDubaiDate(latestOffer.proposedStartDate)} – ${formatDubaiDate(latestOffer.proposedEndDate)}`
                    : latestOffer.termMonths ? `${latestOffer.termMonths} months` : "Term dates not fixed"}
                </p>
              </div>
            </div>
            <p className="mt-3 font-medium">
              {difference === 0 ? "Annual rent unchanged" : (
                <><Figure amount={Math.abs(difference)} /> {difference > 0 ? "more" : "less"} per year</>
              )}
            </p>
            {latestOffer.permittedMaxSnapshot != null && (
              <p className={latestOffer.annualRent > latestOffer.permittedMaxSnapshot ? "mt-2 font-medium text-gap" : "mt-2 text-ink-soft"}>
                Frozen ceiling estimate · <Figure amount={latestOffer.permittedMaxSnapshot} />
                {latestOffer.indexCitation?.provisional && " · Provisional source"}
                {latestOffer.annualRent > latestOffer.permittedMaxSnapshot && " · Above estimate, review before proceeding"}
              </p>
            )}
          </div>
        )}
        {signOff && latestOffer && (
          <RequestOwnerApprovalForm
            key={latestOffer.id}
            offerId={latestOffer.id}
            version={latestOffer.version}
            contactId={ownerContactId}
            required={approvalRequired}
            initialStatus={signOff}
          />
        )}
        {latestOffer && canAccept && latestOffer.status === "COUNTERED" && (
          <RecordActionForm save={acceptOfferAction}>
            <input type="hidden" name="offerId" value={latestOffer.id} />
            <input type="hidden" name="tenancyId" value={tenancyId} />
            <RecordSubmitButton pendingLabel="Saving…" variant="secondary">Accept counter</RecordSubmitButton>
          </RecordActionForm>
        )}
        {latestOffer && canSend && latestOffer.party === "LANDLORD" && latestOffer.status === "SENT" && !latestOffer.sentToTenant && (
          <RecordActionForm save={sendOfferToTenantAction}>
            <input type="hidden" name="offerId" value={latestOffer.id} />
            <input type="hidden" name="tenancyId" value={tenancyId} />
            <RecordSubmitButton pendingLabel="Queuing…">Send to tenant</RecordSubmitButton>
          </RecordActionForm>
        )}
      </section>

      {canPropose ? (
        <section className="border-t border-rule pt-6">
          <SheetHeading>{risk.nextAction.code === "REVIEW_COUNTER" ? "Respond to tenant counter" : "Prepare renewal terms"}</SheetHeading>
          <SheetNote className="mb-4">Saving creates a permanent version and replaces the previous open proposal.</SheetNote>
          <RecordActionForm save={proposeOfferAction} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <input type="hidden" name="renewalCaseId" value={risk.renewalCase.id} />
            <input type="hidden" name="tenancyId" value={tenancyId} />
            <RecordField label="Party">
              <select name="party" className={recordInputClass} defaultValue="LANDLORD">
                <option value="LANDLORD">Landlord proposal</option>
                <option value="TENANT">Tenant counter</option>
              </select>
            </RecordField>
            <RecordField label="Annual rent (AED)">
              <input name="annualRent" type="number" min="1" step="1" required className={recordInputClass} />
            </RecordField>
            <RecordField label="Payment schedule">
              <input name="paymentSchedule" required className={recordInputClass} placeholder="4 cheques" />
            </RecordField>
            <RecordField label="Method">
              <input name="paymentMethod" className={recordInputClass} placeholder="Cheque" />
            </RecordField>
            <div className="sm:col-span-2 xl:col-span-4">
              <RecordSubmitButton pendingLabel="Saving…">Add terms version</RecordSubmitButton>
            </div>
          </RecordActionForm>
        </section>
      ) : !canWrite && risk.nextAction.code === "PREPARE_TERMS" ? (
        <ReadOnlyNote>Renewal terms are prepared by an authorized renewal operator. You can review every persisted version above.</ReadOnlyNote>
      ) : null}

      {risk.nextAction.code === "REVIEW_DELIVERY" && latestOffer && (
        <Callout tone="gap" title="Proposal email failed">
          {blocked ? "Owner approval is required before resending these terms."
            : !canWrite || !risk.deliveryReview ? "Ask an authorized renewal operator to review this email."
            : risk.deliveryReview.ready ? (
              <ResendProposalForm key={risk.deliveryReview.messageId} offerId={latestOffer.id} version={latestOffer.version}
                messageId={risk.deliveryReview.messageId} email={risk.deliveryReview.email} />
            ) : risk.deliveryReview.reason}
        </Callout>
      )}
      {risk.nextAction.code === "AWAIT_TENANT" && (
        <Callout tone="pending" title="Awaiting tenant response" role="status">
          Email status · {latestOffer?.emailStatus ? deliveryLabel[latestOffer.emailStatus] : "Unconfirmed"}. No tenant response is recorded.
        </Callout>
      )}

      {risk.nextAction.code === "COMPLETE_RENEWAL" && acceptedOffer &&
        (blocked ? (
          <Callout tone="pending">Owner approval of the accepted version is required before completion.</Callout>
        ) : canDecide ? (
          <CompleteRenewalForm risk={risk} tenancyId={tenancyId} acceptedOffer={acceptedOffer} />
        ) : (
          <ReadOnlyNote>Terms are accepted. A fiduciary or manager creates the successor tenancy and completion record.</ReadOnlyNote>
        ))}

      <section className="border-t border-rule pt-5">
        <SheetHeading>Versioned terms history</SheetHeading>
        <SheetNote className="mb-4">
          Each version keeps its original source details when available.
          <span className="sm:hidden"> Scroll across for delivery status and the frozen source.</span>
        </SheetNote>
        {risk.offers.length === 0 ? (
          <Callout>No renewal terms are recorded yet.</Callout>
        ) : (
          <RecordTable label="Renewal offer history" headers={["Version", "Party", "Annual rent", "Delivery / status", "Frozen source"]}>
            {risk.offers.map((offer) => {
              const current = latestOffer?.id === offer.id;
              const note = cited.indexOf(offer) + 1;
              return (
                <tr key={offer.id} className={offer.status === "ACCEPTED" ? "bg-onfile-tint/40" : ""}>
                  <RecordCell className="figure">
                    v{offer.version}
                    {current && <div className="font-sans text-[11.5px] text-ink-muted">current version</div>}
                  </RecordCell>
                  <RecordCell>{offer.party === "LANDLORD" ? "Landlord" : "Tenant"}</RecordCell>
                  <RecordCell>
                    <Figure amount={offer.annualRent} className="font-medium" />
                    <div className="text-[11.5px] text-ink-muted">{deltaOnCurrent(offer.annualRent, Number(t.annualRent))}</div>
                    {offer.status === "ACCEPTED" && <div className="text-[11.5px] font-semibold text-onfile">accepted rent</div>}
                  </RecordCell>
                  <RecordCell>
                    <Chip tone={offer.emailStatus === "FAILED" ? "gap" : OFFER_TONE[offer.status] ?? "neutral"}>
                      {offer.status === "SENT"
                        ? (offer.emailStatus ? deliveryLabel[offer.emailStatus] : offer.sentToTenant ? "Link created" : "Prepared")
                        : offer.status.toLowerCase()}
                    </Chip>
                    <div className="mt-1 text-[11.5px] text-ink-muted">
                      {offer.sentToTenantAt ? (
                        <>Link created <span className="figure">{formatDubaiDateTime(offer.sentToTenantAt)}</span></>
                      ) : offer.party === "LANDLORD" && offer.status === "SENT" ? (
                        "Prepared · not sent to tenant"
                      ) : (
                        <>Recorded <span className="figure">{formatDubaiDateTime(offer.createdAt)}</span></>
                      )}
                    </div>
                    {offer.emailAttempts.length > 1 && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer py-2 max-sm:min-h-11 font-semibold underline underline-offset-2">
                          Email attempts ({offer.emailAttempts.length})
                        </summary>
                        <ol className="space-y-1">
                          {offer.emailAttempts.map((attempt, index) => (
                            <li key={index}>
                              <span className="figure">{formatDubaiDateTime(attempt.at)}</span> · {deliveryLabel[attempt.status]}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </RecordCell>
                  <RecordCell className="text-[12.5px]">
                    {offer.permittedMaxSnapshot != null ? (
                      <>
                        <div>
                          Ceiling estimate <Figure amount={offer.permittedMaxSnapshot} />
                          <Cite n={note} />
                        </div>
                        <div className={offer.annualRent > offer.permittedMaxSnapshot ? "mt-1 font-semibold text-gap" : "mt-1 text-ink-muted"}>
                          {offer.annualRent > offer.permittedMaxSnapshot
                            ? "Proposal above frozen estimate · review required"
                            : "Proposal at or below frozen estimate"}
                        </div>
                        {offer.indexCitation?.provisional && <div className="mt-1 font-semibold text-pending">Provisional source</div>}
                      </>
                    ) : (
                      <span className="text-ink-muted">No frozen citation</span>
                    )}
                  </RecordCell>
                </tr>
              );
            })}
          </RecordTable>
        )}
        {cited.length > 0 && (
          <div className="mt-4 border-t border-rule pt-3">
            <CiteNotes
              notes={cited.map((offer, index) => ({
                n: index + 1,
                text: (
                  <>
                    v{offer.version}: frozen when the terms were recorded
                    {offer.indexCitation?.source && <> · {offer.indexCitation.source}</>}
                    {offer.indexCitation?.capturedAt && (
                      <>
                        {" · captured "}
                        <span className="figure">{formatDubaiDate(todayInDubai(new Date(offer.indexCitation.capturedAt)))}</span>
                      </>
                    )}
                    {offer.indexCitation?.calculatorVersion && (
                      <>
                        {" · "}
                        <span className="figure">{offer.indexCitation.calculatorVersion}</span>
                      </>
                    )}
                  </>
                ),
              }))}
            />
          </div>
        )}
      </section>
    </div>
  );
}

function CompleteRenewalForm({
  risk,
  tenancyId,
  acceptedOffer,
}: {
  risk: RenewalRisk;
  tenancyId: string;
  acceptedOffer: RenewalRisk["offers"][number];
}) {
  const t = risk.tenancy;
  const { startDate, endDate } = successorDates(new Date(t.endDate.getTime() + 86_400_000), acceptedOffer);
  const chequeCount = agreedChequeCount(acceptedOffer);
  const fixedEnd = Boolean(acceptedOffer.proposedEndDate || acceptedOffer.termMonths);
  return (
    <section className="border-t border-rule pt-6">
      <SheetHeading>Complete renewal</SheetHeading>
      <div className="my-4 border-l-2 border-onfile bg-onfile-tint px-4 py-3">
        <div className="text-xs font-medium text-onfile">Accepted offer · v{acceptedOffer.version}</div>
        <div className="mt-1 break-words text-sm text-ink">
          <Figure amount={acceptedOffer.annualRent} /> per year · {acceptedOffer.paymentSchedule}
          {!chequeCount && acceptedOffer.paymentMethod && <> · {acceptedOffer.paymentMethod}</>}
        </div>
      </div>
      <RecordActionForm save={mintRenewedTenancyAction} className="space-y-4">
        <input type="hidden" name="renewalCaseId" value={risk.renewalCase!.id} />
        <input type="hidden" name="tenancyId" value={tenancyId} />
        <input type="hidden" name="acceptedOfferId" value={acceptedOffer.id} />
        <div className="grid gap-4 sm:grid-cols-2">
          <RecordField label="Successor start" required>
            <input name="startDate" type="date" required readOnly={Boolean(acceptedOffer.proposedStartDate || acceptedOffer.termMonths)}
              defaultValue={isoDate(startDate)} className={recordInputClass} />
          </RecordField>
          <RecordField label="Successor end" required>
            <input name="endDate" type="date" required readOnly={fixedEnd}
              defaultValue={isoDate(endDate)} className={recordInputClass} />
          </RecordField>
        </div>
        {chequeCount ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink max-sm:min-h-11">
            <input name="chequeCount" type="checkbox" value={chequeCount} defaultChecked />
            Generate {chequeCount} {chequeCount === 1 ? "cheque" : "evenly spaced cheques"} for this term
          </label>
        ) : (
          <SheetNote>The agreed payment terms will be saved. Record the payment schedule manually after creation.</SheetNote>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <RecordSubmitButton pendingLabel="Completing…">Create successor tenancy</RecordSubmitButton>
          <span className="text-[12.5px] text-ink-muted">
            Creates the next tenancy from these accepted terms and records the renewal receipt.
          </span>
        </div>
      </RecordActionForm>
    </section>
  );
}

// ── Evidence ────────────────────────────────────────────────────────────────

function EvidenceView({
  events,
  successor,
  tenancyId,
  canReadEvidence,
  canExportEvidence,
}: {
  events: Awaited<ReturnType<typeof getRenewalWorkspace>>["events"];
  successor: Awaited<ReturnType<typeof getRenewalWorkspace>>["successor"];
  tenancyId: string;
  canReadEvidence: boolean;
  canExportEvidence: boolean;
}) {
  return (
    <div id="active-task" tabIndex={-1} role="group" aria-label="Renewal evidence" className="scroll-mt-6 space-y-6">
      {successor && (
        <Callout tone="onfile" title="Renewal complete">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Successor term <span className="figure">{formatDubaiDate(successor.startDate)}</span> –{" "}
              <span className="figure">{formatDubaiDate(successor.endDate)}</span> · <Figure amount={successor.annualRent} />/yr
            </span>
            <RecordLinkButton href={successor.href}>Open successor tenancy</RecordLinkButton>
          </div>
        </Callout>
      )}
      <section>
        <SheetHeading
          meta={
            <span className="flex flex-wrap gap-2">
              {canReadEvidence && (
                <RecordLinkButton href={`/evidence?tenancy=${tenancyId}&category=renewals&print=1`}>Print activity record</RecordLinkButton>
              )}
              {canExportEvidence && (
                <RecordLinkButton href={`/api/v1/tenancies/${tenancyId}/evidence-pack.pdf`}>Download evidence pack</RecordLinkButton>
              )}
            </span>
          }
        >
          Case evidence receipts
        </SheetHeading>
        <SheetNote className="mb-4">
          Append-only events created by the existing renewal services. Entries are never edited; a correction is a new entry
          that points to the one it corrects. This view writes nothing.
        </SheetNote>
        {!canReadEvidence ? (
          <Callout title="Evidence detail is restricted">
            Your role can review the case status and task receipts, but the full evidence timeline requires evidence-read access.
          </Callout>
        ) : events.length === 0 ? (
          <Callout title="No case evidence yet">Receipts appear as trusted renewal actions are recorded.</Callout>
        ) : (
          <EvidenceRegister events={events} />
        )}
      </section>
    </div>
  );
}

// ── Details ─────────────────────────────────────────────────────────────────

function DetailsView({
  risk,
  successor,
}: {
  risk: RenewalRisk;
  successor: Awaited<ReturnType<typeof getRenewalWorkspace>>["successor"];
}) {
  const t = risk.tenancy;
  const position = risk.position;
  const gateClosed = Boolean(successor || risk.currentNotice?.status === "SERVED");
  const gateNear = !gateClosed && !risk.gatePassed && risk.daysToGate <= 30;
  return (
    <div className="space-y-8">
      <section>
        <SheetHeading>Key dates</SheetHeading>
        <dl className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-4">
          <KeyDate
            label="Last day to serve a change notice"
            value={formatDubaiDate(risk.noticeGateAt)}
            note={`${t.noticePeriodDays} days before expiry`}
            tone={risk.gatePassed ? "neutral" : gateNear ? "gate" : "neutral"}
          />
          <KeyDate label="Contract expiry" value={formatDubaiDate(risk.expiresAt)} note="review recorded notice and terms" />
          <KeyDate label="Renewal date" value={formatDubaiDate(risk.renewalDate)} note="new term begins" />
          <KeyDate
            label="Window remaining"
            value={gateClosed ? "Closed" : risk.gatePassed ? "Gate passed" : `${risk.daysToGate} days`}
            note={gateClosed ? (successor ? "renewal completed" : "notice served") : "to the recorded notice gate"}
            tone={gateNear ? "gate" : "neutral"}
          />
        </dl>
      </section>

      <section className="border-t border-rule pt-6">
        <SheetHeading
          meta={
            risk.latestIndex && (
              <span className="text-[12.5px]">
                {risk.latestIndex.source} · captured <span className="figure">{formatDubaiDate(todayInDubai(risk.latestIndex.capturedAt))}</span>
                {risk.latestIndex.provisional && <span className="ml-2 font-semibold text-pending">awaiting verification</span>}
              </span>
            )
          }
        >
          Index-based position · Decree 43
        </SheetHeading>
        {position ? (
          <>
            <CeilingScale
              current={position.currentRent}
              ceiling={position.ceiling}
              bandPct={position.bandPct}
              markers={risk.offers
                .filter((offer) => ["SENT", "COUNTERED", "ACCEPTED"].includes(offer.status))
                .map((offer) => ({ value: offer.annualRent, party: offer.party }))}
            />
            <dl className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
              <Fact label="Current rent" value={<Figure amount={position.currentRent} />} info="The annual rent recorded on the current tenancy." />
              <Fact label="Index average market rent" value={<Figure amount={position.marketRentAvg} />} info="The captured source figure used for this estimate." />
              <Fact label="Calculated ceiling estimate" value={<Figure amount={position.ceiling} />} info="A rule-based upper-bound estimate, not an entitlement or proposed rent." />
              <Fact label="Estimated uplift / yr" value={<Figure amount={position.valueAtRisk} />} info="The difference between current rent and the calculated estimate." />
            </dl>
            <SheetNote className="mt-4 border-t border-rule pt-3">
              The calculation produces an estimated band of <b className="figure font-semibold text-ink">{position.bandPct}%</b>. Proposed and accepted
              rents are separate human decisions retained under Terms.
            </SheetNote>
          </>
        ) : (
          <Callout title="No index position">No source figure is recorded for this renewal assessment.</Callout>
        )}
      </section>

      <section className="border-t border-rule pt-6">
        <SheetHeading>Responsibility boundary</SheetHeading>
        <SheetNote className="mb-3">
          Seneschal owns the software, workflow, and record. Regulated execution remains with an appropriately authorized party.
        </SheetNote>
        <RecordTable label="Renewal responsibilities" headers={["Layer", "Responsible"]}>
          <WhoRow layer="Source capture and rule-based estimate" owner="Authorized renewal operator" />
          <WhoRow layer="Workflow, documents, and evidence record" owner="Seneschal" />
          <WhoRow layer="Notice decision and service" owner="Decision-authorized fiduciary / manager" />
          <WhoRow layer="Legal or regulated execution" owner="Appropriately licensed partner where required" />
        </RecordTable>
      </section>

      {successor && (
        <Callout tone="onfile" title="Successor tenancy">
          <span className="figure">{formatDubaiDate(successor.startDate)}</span> – <span className="figure">{formatDubaiDate(successor.endDate)}</span> ·{" "}
          <Figure amount={successor.annualRent} />/yr
          <div className="mt-3">
            <RecordLinkButton href={successor.href}>Open successor tenancy</RecordLinkButton>
          </div>
        </Callout>
      )}
    </div>
  );
}

function WhoRow({ layer, owner }: { layer: string; owner: string }) {
  return (
    <tr>
      <RecordCell>{layer}</RecordCell>
      <RecordCell className="font-medium">{owner}</RecordCell>
    </tr>
  );
}

function KeyDate({ label, value, note, tone = "neutral" }: { label: string; value: string; note: string; tone?: "neutral" | "gate" }) {
  return (
    <div className="border-t border-rule py-3">
      <dt className="text-[12.5px] text-ink-muted">{label}</dt>
      <dd className={`figure mt-1 text-[18px] font-medium ${tone === "gate" ? "text-gate-open" : "text-ink"}`}>{value}</dd>
      <dd className="text-[12px] text-ink-muted">{note}</dd>
    </div>
  );
}

function Fact({ label, value, info }: { label: string; value: React.ReactNode; info: string }) {
  return (
    <div className="border-t border-rule py-3">
      <dt className="text-[12.5px] text-ink-muted" title={info}>
        {label}
      </dt>
      <dd className="mt-1 text-[17px] text-ink">{value}</dd>
      <dd className="mt-0.5 text-[11.5px] leading-snug text-ink-muted">{info}</dd>
    </div>
  );
}

function deltaOnCurrent(rent: number, current: number): string {
  if (!(current > 0)) return "";
  const pct = Math.round((rent / current - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}% on current`;
}

function CeilingScale({
  current,
  ceiling,
  bandPct,
  markers,
}: {
  current: number;
  ceiling: number;
  bandPct: number;
  markers: { value: number; party: "LANDLORD" | "TENANT" }[];
}) {
  if (bandPct === 0 || ceiling <= current) {
    return (
      <Callout>
        The rule-based calculation produces no estimated permissible increase. Review the captured source before action.
      </Callout>
    );
  }
  const span = ceiling - current;
  const at = (value: number) => Math.min(100, Math.max(0, ((value - current) / span) * 100));
  return (
    <div className="px-1 pb-1 pt-2">
      {markers.length > 0 && (
        <ul aria-label="Renewal offers" className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
          {markers.map((marker, index) => (
            <li key={index} className="flex flex-wrap items-center gap-x-2">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className={`size-2 rounded-full ${marker.party === "TENANT" ? "bg-pending" : "bg-ink"}`} />
                {marker.party === "TENANT" ? "Tenant counter" : "Landlord offer"}
              </span>
              <Figure amount={marker.value} className="font-semibold" />
            </li>
          ))}
        </ul>
      )}
      <div aria-hidden className="relative h-2 rounded-[1px] bg-rule">
        <div className="absolute -top-1.5 right-0 h-5 w-0.5 bg-ink" />
        {markers.map((marker, index) => (
          <div key={`${marker.value}-${index}`} className="absolute top-1/2" style={{ left: `${at(marker.value)}%` }}>
            <span className={`absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ${marker.party === "TENANT" ? "bg-pending" : "bg-ink"}`} />
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 text-[12px] text-ink-muted">
        <span>
          current · <Figure amount={current} />
        </span>
        <span className="text-ink">
          ceiling estimate · <Figure amount={ceiling} />
        </span>
      </div>
    </div>
  );
}
