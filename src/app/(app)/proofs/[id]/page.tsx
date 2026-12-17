import { notFound } from "next/navigation";
import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { getProofRequest } from "@/server/services/proofs";
import { listSecureLinks } from "@/server/services/secureLinks";
import { listDocuments } from "@/server/services/documents";
import { getEvidenceTimeline } from "@/server/services/evidenceReadModel";
import { formatDubaiDate, formatDubaiDateTime } from "@/server/calculators/dates";
import { resolveScopeLink } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EvidenceRegister } from "@/components/record/EvidenceRegister";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import {
  Chip, RecordButton, RecordField, recordButtonClass, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass,
} from "@/components/record/kit";
import { decideProofAction, resendProofAction, revokeLinkAction } from "../../actions";
import { ProofStatus } from "../ProofStatus";

export default async function ProofDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireCtx();
  const canWrite = hasCapability(ctx, "proofs.write");
  const canDecide = hasCapability(ctx, "proofs.decide");
  const canReadEvidence = hasCapability(ctx, "evidence.read");
  const canReadDocs = hasCapability(ctx, "documents.read");

  let request;
  try {
    request = await getProofRequest(ctx, id);
  } catch {
    notFound();
  }
  const [links, docs, evidence] = await Promise.all([
    listSecureLinks(ctx, "PROOF_REQUEST", id),
    canReadDocs ? listDocuments(ctx, { scopeType: "PROOF_REQUEST", scopeId: id }) : Promise.resolve([]),
    canReadEvidence ? getEvidenceTimeline(ctx, { proof: id, pageSize: 100, sort: "asc" }) : Promise.resolve(null),
  ]);
  const decidable = request.status === "SUBMITTED" || request.status === "OVERDUE";
  const canSend = canWrite && ["OPEN", "SENT", "WAITING_PROOF", "OVERDUE"].includes(request.status);
  const scopeHref = resolveScopeLink(request.scopeType, request.scopeId);

  return (
    <RecordScope>
      <Link href="/proofs" className="mb-2 inline-flex min-h-11 items-center text-sm text-ink-soft underline underline-offset-4 sm:min-h-8">
        All proof requests
      </Link>
      <div className="[overflow-wrap:anywhere]">
        <WorkspaceHeader
          title={request.title}
          summary={
            <>
              <ProofStatus status={request.status} />
              {" · "}{request.dueAt ? <>Due <span className="figure">{formatDubaiDate(request.dueAt)}</span></> : "No due date"}
              {scopeHref && (
                <> · <Link href={scopeHref} className="underline underline-offset-2">View {request.scopeType.toLowerCase().replace(/_/g, " ")}</Link></>
              )}
            </>
          }
          actions={canSend && (
            <form action={resendProofAction}>
              <input type="hidden" name="id" value={id} />
              <RecordSubmitButton variant="secondary" pendingLabel="Sending…">Send new link</RecordSubmitButton>
            </form>
          )}
        />

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="min-w-0 space-y-5">
            <Sheet>
              <SheetHeading>Required evidence</SheetHeading>
              <p className="whitespace-pre-wrap text-sm">{request.requiredEvidence}</p>
              {request.decisionNote && (
                <p className="mt-3 text-sm text-ink-soft"><span className="font-medium">Decision note</span> · {request.decisionNote}</p>
              )}

              {canReadDocs && (
                <>
                  <SheetHeading className="mt-5">Submitted documents</SheetHeading>
                  {docs.length === 0 && <SheetNote>No documents on file.</SheetNote>}
                  <ul>
                    {docs.map((doc) => (
                      <li key={doc.id} className="flex flex-wrap items-center justify-between gap-x-3 border-t border-rule py-2">
                        <Link href={`/vault/${doc.id}`} className="inline-flex min-h-11 min-w-0 items-center text-sm font-medium underline underline-offset-2 sm:min-h-8">
                          {doc.fileName}
                        </Link>
                        <span className="text-ink-soft">Uploaded <span className="figure">{formatDubaiDate(doc.createdAt)}</span></span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {decidable && canDecide && (
                <form action={decideProofAction} className="mt-5 border-t border-rule pt-4">
                  <SheetHeading>Review submission</SheetHeading>
                  <input type="hidden" name="id" value={id} />
                  <RecordField label="Note">
                    <textarea name="note" rows={2} className={`${recordInputClass} !h-auto py-2`} />
                  </RecordField>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <RecordButton type="submit" name="decision" value="APPROVED">Approve</RecordButton>
                    <RecordButton type="submit" name="decision" value="REJECTED" variant="secondary">Reject &amp; re-open</RecordButton>
                  </div>
                </form>
              )}
            </Sheet>

            <Sheet>
              <SheetHeading>Secure links</SheetHeading>
              {links.length === 0 && <SheetNote>No links have been created.</SheetNote>}
              {links.map((link) => {
                const state = link.revokedAt ? "Revoked" : link.expiresAt < new Date() ? "Expired"
                  : link.maxUses !== null && link.useCount >= link.maxUses ? "Limit reached" : "Active";
                return (
                  <div key={link.id} className="border-t border-rule py-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <Chip tone={state === "Active" ? "onfile" : "neutral"}>{state}</Chip>
                      <span className="text-ink-soft">Uses <span className="figure">{link.useCount}{link.maxUses !== null && `/${link.maxUses}`}</span></span>
                    </div>
                    <p className="mt-2">Created <span className="figure">{formatDubaiDateTime(link.createdAt)}</span></p>
                    <p className="text-ink-soft">Expiry <span className="figure">{formatDubaiDateTime(link.expiresAt)}</span></p>
                    {state === "Active" && canWrite && (
                      <ConfirmDialog
                        look="record"
                        trigger="Revoke"
                        triggerClassName="min-h-11 font-medium text-gap underline underline-offset-2"
                        title="Revoke this upload link?"
                        message={<>The link created on <span className="figure">{formatDubaiDateTime(link.createdAt)}</span> will stop working immediately.</>}
                        action={revokeLinkAction}
                        hiddenFields={{ linkId: link.id, proofId: id }}
                        tone="danger"
                        confirmLabel="Revoke link"
                      />
                    )}
                  </div>
                );
              })}
              {links.length > 0 && <SheetNote>Times are in Dubai. The original upload links cannot be retrieved.</SheetNote>}
            </Sheet>
          </div>

          <Sheet className="min-w-0 max-sm:!px-3">
            <SheetHeading meta={evidence && <a className={recordButtonClass("secondary")} href={`/evidence?proof=${id}`}>Open filtered evidence</a>}>
              Evidence trail
            </SheetHeading>
            {!evidence ? (
              <SheetNote>Your role can review this proof request. Viewing its evidence trail requires evidence access.</SheetNote>
            ) : evidence.events.length === 0 ? (
              <SheetNote>No proof evidence is recorded yet.</SheetNote>
            ) : (
              <>
                {evidence.totalPages > 1 && <SheetNote className="mb-3">Showing the first 100 events. Open filtered evidence to see the full record.</SheetNote>}
                <EvidenceRegister events={evidence.events} workspace />
              </>
            )}
          </Sheet>
        </div>
      </div>
    </RecordScope>
  );
}
