import { invitePath } from "@/server/auth/request";
import { Logo } from "@/components/Logo";
import { ResetForm } from "./ResetForm";

export default async function ResetPasswordPage({
  params,
  searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<{ invite?: string | string[] }> }) {
  const { token } = await params;
  const { invite } = await searchParams;
  const invitation = typeof invite === "string" && invitePath(invite) ? invite : undefined;
  return (
    <main className="flex min-h-screen items-center justify-center bg-ivory-100 px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo className="mx-auto mb-4 h-20 w-20" />
          <h1 className="text-3xl font-semibold text-navy-900">Choose a password</h1>
          <p className="mt-2 text-sm text-navy-500">{invitation ? "Then you can accept your invitation." : "Then you will be signed in."}</p>
        </div>
        <ResetForm token={token} invite={invitation} />
      </div>
    </main>
  );
}
