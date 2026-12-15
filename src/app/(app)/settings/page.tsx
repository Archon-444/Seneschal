import { hasCapability } from "@/server/authz";
import { renewalApprovalRequired } from "@/server/services/workspace";
import { RenewalPolicy } from "./RenewalPolicy";
import { requireCtx } from "@/server/auth/request";
import { getMyProfile } from "@/server/services/profile";
import { getMyNotificationPreferences } from "@/server/services/notifications";
import { Button, Card, Field, PageHeader, inputClass } from "@/components/ui";
import { PreferencesForm } from "./PreferencesForm";
import { updateProfileAction } from "./actions";

const CATEGORY_LABEL: Record<string, string> = {
  DEADLINES: "Deadlines & notice gates",
  PAYMENTS: "Payments & cheques",
  RENEWALS: "Renewals",
  PROOFS: "Proof requests",
  RISK: "Risk flags",
  DIGEST: "Weekly portfolio summary",
};

const CADENCES = ["IMMEDIATE", "DAILY", "WEEKLY", "OFF"] as const;
const CADENCE_LABEL: Record<string, string> = {
  IMMEDIATE: "Immediately",
  DAILY: "Daily digest",
  WEEKLY: "Weekly digest",
  OFF: "Off",
};

export default async function SettingsPage() {
  const ctx = await requireCtx();
  const [profile, prefs] = await Promise.all([getMyProfile(ctx), getMyNotificationPreferences(ctx)]);

  return (
    <>
      <PageHeader eyebrow="Account" title="Settings" subtitle="Your profile and how Seneschal reaches you." />

      <div id="profile" className="mb-8 max-w-2xl scroll-mt-20">
        <h2 className="mb-3 text-[15px] font-semibold text-navy-900">Profile</h2>
        <Card>
          <form action={updateProfileAction} className="space-y-4">
            <Field label="Name">
              <input name="name" defaultValue={profile?.name ?? ""} className={inputClass} />
            </Field>
            <Field label="Email">
              <input value={profile?.email ?? ""} disabled className={`${inputClass} opacity-60`} />
            </Field>
            <Field label="Locale">
              <input name="locale" defaultValue={profile?.locale ?? ""} placeholder="en" className={inputClass} />
            </Field>
            <Button type="submit">Save profile</Button>
          </form>
        </Card>
      </div>

      {hasCapability(ctx, "workspace.configure") && (
        <div id="renewal-approval" className="mb-8 max-w-2xl scroll-mt-20">
          <h2 className="mb-3 text-[15px] font-semibold text-navy-900">Workspace renewal policy</h2>
          <Card><RenewalPolicy required={await renewalApprovalRequired(ctx)} /></Card>
        </div>
      )}

      <div id="notifications" className="max-w-2xl scroll-mt-20">
        <h2 className="font-semibold mb-1 text-lg text-navy-900">Notifications</h2>
        <p className="mb-3 text-sm text-muted">
          Choose how each kind of alert reaches your email. The in-app bell always shows everything. Critical events —
          a bounced cheque or the 72-hour notice window — are emailed immediately whatever you pick here.
        </p>
        <Card>
          <PreferencesForm>
            <div className="hidden items-center gap-3 border-b border-line pb-2 sm:flex text-[12px] font-medium text-muted">
              <div className="flex-1">Alert</div>
              <div className="w-14 text-center">In-app</div>
              <div className="w-44">Email</div>
            </div>
            {prefs.map((p) => (
              <div key={p.category} className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-line py-3 sm:flex last:border-0">
                <div className="flex-1 text-sm font-medium text-navy-900">{CATEGORY_LABEL[p.category] ?? p.category}</div>
                <label className="flex min-h-11 items-center justify-center gap-2 sm:min-h-0 sm:w-14">
                  <span className="sm:hidden">In-app</span>
                  <input
                    type="checkbox"
                    name={`inapp_${p.category}`}
                    defaultChecked={p.inAppEnabled}
                    aria-label={`In-app alerts for ${CATEGORY_LABEL[p.category] ?? p.category}`}
                    className="h-4 w-4 accent-navy-900"
                  />
                </label>
                <label className="col-span-2 flex items-center gap-3 sm:w-44">
                  <span className="sm:hidden">Email</span>
                  <select
                    aria-label={`Email frequency for ${CATEGORY_LABEL[p.category] ?? p.category}`}
                    name={`cadence_${p.category}`}
                    defaultValue={p.cadence}
                    className={`${inputClass} min-w-0 flex-1 max-sm:min-h-11`}
                  >
                    {CADENCES.map((c) => (
                      <option key={c} value={c}>
                        {CADENCE_LABEL[c]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ))}
          </PreferencesForm>
        </Card>
      </div>
    </>
  );
}
