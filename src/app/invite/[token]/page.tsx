import { currentUser } from "@/server/auth/request";
import { peekInvite } from "@/server/services/members";
import { Logo } from "@/components/Logo";
import { AcceptForm } from "./AcceptForm";
import type { Role } from "@prisma/client";

function inviteBlurb(role: Role | null, ownerContactName: string | null): string {
  switch (role) {
    case "ORG_ADMIN":
      return "You've been invited as an office admin. Sign in with the invited email to join this workspace.";
    case "MANAGER":
      return "You've been invited as staff. Sign in with the invited email to join this workspace.";
    case "MANAGING_AGENT":
      return "You've been invited as an agent. Sign in with the invited email. Your office assigns the properties you work on.";
    case "LANDLORD":
      return ownerContactName
        ? `You've been invited as an owner (${ownerContactName}). Sign in with the invited email. You'll see the properties recorded against your name.`
        : "You've been invited as an owner. Sign in with the invited email. You'll see the properties recorded against your name.";
    case "WORKSPACE_ADMIN":
      return "You've been invited to administer this workspace. Sign in with the invited email.";
    default:
      return "Sign in with the invited email to join this workspace.";
  }
}

// The invite identifies a seat, not the user. The recipient authenticates separately.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, user] = await Promise.all([peekInvite(token), currentUser()]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-ivory-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-2 text-navy-900">
          <Logo decorative className="h-8 w-8" />
          <span className="text-xl font-semibold">Seneschal</span>
        </div>
        <div className="rounded border border-line bg-white p-6">
          {!invite || !invite.valid ? (
            <p className="text-sm text-muted">
              This invitation is no longer valid. Ask your workspace admin to send a new one.
            </p>
          ) : (
            <>
              <h1 className="text-base font-semibold text-navy-900">Join {invite.workspaceName}</h1>
              <p className="mb-4 mt-1 text-sm text-muted">{inviteBlurb(invite.intendedRole, invite.ownerContactName)}</p>
              <AcceptForm token={token} email={invite.email} signedIn={user?.email === invite.email && !user.isPlatformAdmin} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
