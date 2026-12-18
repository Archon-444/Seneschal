import { redirect } from "next/navigation";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Chip, RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { requireCtx } from "@/server/auth/request";
import { hasCapability, isPersonaRole } from "@/server/authz";
import { formatDubaiDateTime } from "@/server/calculators/dates";
import { listMyMoveIns, listMoveInPhotos } from "@/server/services/moveIn";
import { getDocumentUrl } from "@/server/services/documents";
import { acknowledgeMoveInAction } from "./actions";
import { AcknowledgementResult } from "./AcknowledgementResult";

function propLabel(p: { community: string; building: string | null; unitNo: string | null } | null): string {
  if (!p) return "Your unit";
  return [p.building, p.unitNo ? `Unit ${p.unitNo}` : null, p.community].filter(Boolean).join(" · ") || "Your unit";
}

function Acknowledgement({ party, at, mine }: { party: string; at: Date | null; mine: boolean }) {
  return (
    <div className="py-3 sm:px-4 sm:first:pl-0">
      <dt className="text-sm font-semibold">{party}{mine && " (you)"}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-soft">
        <Chip tone={at ? "onfile" : "pending"}>{at ? "Acknowledged" : "Pending"}</Chip>
        {at && <time className="figure" dateTime={at.toISOString()}>{formatDubaiDateTime(at)}</time>}
      </dd>
    </div>
  );
}

export default async function MoveInPage() {
  const ctx = await requireCtx();
  if (!isPersonaRole(ctx.role)) redirect("/portal");
  const moveIns = await listMyMoveIns(ctx);
  const landlord = ctx.role === "LANDLORD";
  const myAck = landlord ? "landlordAckAt" : "tenantAckAt";
  const canAcknowledge = hasCapability(ctx, "movein.acknowledge");
  const outstanding = moveIns.filter((m) => !m[myAck]).length;

  const withPhotos = await Promise.all(
    moveIns.map(async (m) => {
      const photos = await listMoveInPhotos(ctx, m.id);
      const links = await Promise.all(
        photos.map(async (d) => ({ id: d.id, url: (await getDocumentUrl(ctx, d.id)).url, name: d.fileName })),
      );
      return { m, links };
    }),
  );

  return (
    <RecordScope>
      <div className="max-w-4xl">
        <a href="/portal" className={recordButtonClass("quiet", "mb-2 min-h-11")}>
          <span aria-hidden>←</span> Back to portal
        </a>
        <WorkspaceHeader
          title="Move-in"
          summary={<>
            <span className="figure">{moveIns.length}</span> {moveIns.length === 1 ? "handover record" : "handover records"}
            {moveIns.length > 0 && <> · <span className="figure">{outstanding}</span> awaiting your acknowledgement</>}
          </>}
        />
        {withPhotos.length === 0 ? (
          <Sheet>
            <SheetHeading>No move-in record yet</SheetHeading>
            <SheetNote>When a handover is recorded, its condition and photos appear here for you to acknowledge.</SheetNote>
          </Sheet>
        ) : (
          <div className="space-y-5">
            <SheetNote>The recorded condition of your unit at handover. Both you and the other party confirm it — this is the shared record.</SheetNote>
            {withPhotos.map(({ m, links }) => {
              const unit = propLabel(m.property);
              const completed = m.status === "COMPLETED";
              return (
                <Sheet as="article" key={m.id} label={unit} className="[overflow-wrap:anywhere]">
                  <SheetHeading meta={
                    <Chip tone={completed ? "onfile" : "pending"}>
                      {completed ? "Completed" : m.status === "PARTIALLY_ACKNOWLEDGED" ? "Partially acknowledged" : "Pending"}
                    </Chip>
                  }>{unit}</SheetHeading>
                  <SheetNote>
                    Recorded <time className="figure" dateTime={m.createdAt.toISOString()}>{formatDubaiDateTime(m.createdAt)}</time> · Dubai time
                  </SheetNote>
                  <div className="mt-4 grid gap-4 sm:grid-cols-[3fr_2fr]">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">Condition notes</h3>
                      {m.notes ? <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">{m.notes}</p>
                        : <SheetNote className="mt-1">No notes on file.</SheetNote>}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">Tenancy photos</h3>
                      {links.length ? (
                        <ul className="divide-y divide-rule">
                          {links.map((link) => (
                            <li key={link.id}>
                              <a href={link.url} target="_blank" rel="noreferrer"
                                className="inline-flex min-h-11 items-center gap-2 py-2 text-sm underline underline-offset-4">
                                <span>{link.name}<span className="sr-only"> (opens in a new tab)</span></span>
                                <span aria-hidden>↗</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      ) : <SheetNote className="mt-1">No photos on file.</SheetNote>}
                    </div>
                  </div>
                  <dl className="my-4 grid divide-y divide-rule border-y border-rule sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                    <Acknowledgement party="Landlord" mine={landlord} at={m.landlordAckAt} />
                    <Acknowledgement party="Tenant" mine={!landlord} at={m.tenantAckAt} />
                  </dl>
                  <AcknowledgementResult acknowledged={!!m[myAck]}>
                    {!m[myAck] && canAcknowledge && (
                      <ConfirmDialog
                        look="record"
                        trigger={<>Acknowledge condition<span className="sr-only"> for {unit}</span></>}
                        triggerClassName={recordButtonClass("primary")}
                        title="Acknowledge this condition record?"
                        message={<>Your acknowledgement for <strong>{unit}</strong> will be recorded as the {landlord ? "landlord" : "tenant"}. The other party confirms separately.</>}
                        confirmLabel="Acknowledge"
                        action={acknowledgeMoveInAction}
                        hiddenFields={{ id: m.id }}
                      />
                    )}
                  </AcknowledgementResult>
                </Sheet>
              );
            })}
          </div>
        )}
      </div>
    </RecordScope>
  );
}
