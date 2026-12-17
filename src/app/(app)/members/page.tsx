import { redirect } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { formatDubaiDate } from "@/server/calculators/dates";
import { listMembers } from "@/server/services/members";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { RecordFootnote, recordButtonClass, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { InviteForm } from "./InviteForm";
import {
  grantOrgAdminAction,
  removeMemberAction,
  revokeInviteAction,
  revokeOrgAdminAction,
} from "./actions";

const removeClass = "min-h-11 rounded-md px-2 text-sm font-medium text-gap hover:bg-gap-tint sm:min-h-9";

// listMembers enforces members.read, including for office administrators without portfolio access.
export default async function MembersPage() {
  let data;
  try {
    data = await listMembers(await requireCtx());
  } catch {
    redirect("/dashboard");
  }

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Members & access"
        summary={
          <>
            <span className="figure">{data.members.length}</span> {data.members.length === 1 ? "member" : "members"} ·{" "}
            <span className="figure">{data.invites.length}</span> pending {data.invites.length === 1 ? "invite" : "invites"}
          </>
        }
        actions={<a className={recordButtonClass("secondary")} href="/members/assignments">Assignments</a>}
      />

      <Sheet>
        <SheetHeading>Invite someone</SheetHeading>
        <SheetNote className="mb-4">Invitees sign in with the invited email address before accepting.</SheetNote>
        <InviteForm
          seats={data.seats}
          ownerContacts={data.ownerContacts}
          canRecordContacts={data.canRecordContacts}
        />
      </Sheet>

      <Sheet className="mt-5">
        <SheetHeading>Members</SheetHeading>
        <ul className="divide-y divide-rule text-sm">
          {data.members.map((m) => (
            <li key={m.membershipId} className="grid items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_17rem]">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-semibold">{m.name}</span>
                {m.isSelf && <span className="ml-2 text-[13px] text-ink-soft">(you)</span>}
                <div className="text-[13px] text-ink-soft">{m.email}</div>
              </div>
              <span><span className="sr-only">Seat </span>{m.seatLabel}</span>
              {!m.isSelf && (
                <div className="flex flex-wrap gap-2 lg:justify-end">
                  {m.role !== "ORG_ADMIN" && (
                    <form action={m.officeAdminOverlay ? revokeOrgAdminAction : grantOrgAdminAction}>
                      <input type="hidden" name="membershipId" value={m.membershipId} />
                      <RecordSubmitButton variant="secondary" pendingLabel="Saving…">
                        {m.officeAdminOverlay ? "Revoke office admin" : "Grant office admin"}
                        <span className="sr-only"> for {m.email}</span>
                      </RecordSubmitButton>
                    </form>
                  )}
                  <ConfirmDialog
                    look="record"
                    tone="danger"
                    trigger={<>Remove<span className="sr-only"> {m.email}</span></>}
                    triggerClassName={removeClass}
                    title="Remove member?"
                    message={<span className="[overflow-wrap:anywhere]">{m.email} will lose this workspace seat.</span>}
                    confirmLabel="Remove"
                    action={removeMemberAction}
                    hiddenFields={{ membershipId: m.membershipId }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </Sheet>

      {data.invites.length > 0 && (
        <Sheet className="mt-5">
          <SheetHeading>Pending invites</SheetHeading>
          <ul className="divide-y divide-rule text-sm">
            {data.invites.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 grow basis-56 [overflow-wrap:anywhere]">
                  <span className="font-medium">{inv.email}</span>
                  <div className="text-[13px] text-ink-soft">{inv.seatLabel}</div>
                </div>
                <span className="text-[13px] text-ink-soft">Expires <span className="figure">{formatDubaiDate(inv.expiresAt)}</span></span>
                <ConfirmDialog
                  look="record"
                  tone="danger"
                  trigger={<>Revoke<span className="sr-only"> invite for {inv.email}</span></>}
                  triggerClassName={removeClass}
                  title="Revoke invite?"
                  message={<span className="[overflow-wrap:anywhere]">The invitation link for {inv.email} will stop working.</span>}
                  confirmLabel="Revoke"
                  action={revokeInviteAction}
                  hiddenFields={{ inviteId: inv.id }}
                />
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      <RecordFootnote>Workspace admins receive their seat during workspace setup.</RecordFootnote>
    </RecordScope>
  );
}
