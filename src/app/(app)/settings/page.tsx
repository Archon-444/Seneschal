import { hasCapability } from "@/server/authz";
import { requireCtx } from "@/server/auth/request";
import { getMyProfile } from "@/server/services/profile";
import { getMyNotificationPreferences } from "@/server/services/notifications";
import { renewalApprovalRequired } from "@/server/services/workspace";
import { RecordField, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PreferencesForm } from "./PreferencesForm";
import { RenewalPolicy } from "./RenewalPolicy";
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
    <RecordScope>
      <WorkspaceHeader
        title="Settings"
        summary={profile?.email ? <span className="[overflow-wrap:anywhere]">Signed in as {profile.email}</span> : "Your account"}
      />
      <div className="grid max-w-6xl items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 space-y-5">
          <div id="profile" className="scroll-mt-20">
            <Sheet>
              <SheetHeading>Profile</SheetHeading>
              <form action={updateProfileAction} className="space-y-4">
                <RecordField label="Name">
                  <input name="name" autoComplete="name" defaultValue={profile?.name ?? ""} className={`${recordInputClass} max-sm:min-h-11`} />
                </RecordField>
                <RecordField label="Locale">
                  <input name="locale" defaultValue={profile?.locale ?? ""} placeholder="en" className={`${recordInputClass} max-sm:min-h-11`} />
                </RecordField>
                <RecordSubmitButton pendingLabel="Saving…">Save profile</RecordSubmitButton>
              </form>
            </Sheet>
          </div>

          {hasCapability(ctx, "workspace.configure") && (
            <div id="renewal-approval" className="scroll-mt-20">
              <Sheet>
                <SheetHeading>Workspace renewal policy</SheetHeading>
                <RenewalPolicy required={await renewalApprovalRequired(ctx)} />
              </Sheet>
            </div>
          )}
        </div>

        <div id="notifications" className="min-w-0 scroll-mt-20">
          <Sheet>
            <SheetHeading>Notifications</SheetHeading>
            <SheetNote className="mb-4">
              Choose which alerts count towards the unread badge and how often to receive email.
              All alerts stay in your feed. Critical events such as a bounced cheque still trigger an immediate email.
            </SheetNote>
            <PreferencesForm>
              <div className="hidden items-center gap-3 border-b border-rule pb-2 text-xs font-medium text-ink-muted sm:flex">
                <div className="flex-1">Alert</div>
                <div className="w-14 text-center">In-app</div>
                <div className="w-40">Email frequency</div>
              </div>
              {prefs.map((p) => {
                const category = CATEGORY_LABEL[p.category] ?? p.category;
                return (
                  <div key={p.category} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-rule py-3 text-sm sm:flex sm:py-2">
                    <div className="flex-1 font-medium">{category}</div>
                    <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 text-ink-soft sm:w-14">
                      <span className="sm:hidden">In-app</span>
                      <input
                        type="checkbox"
                        name={`inapp_${p.category}`}
                        defaultChecked={p.inAppEnabled}
                        aria-label={`In-app alerts for ${category}`}
                        className="size-4 accent-ink"
                      />
                    </label>
                    <label className="col-span-2 flex min-w-0 items-center gap-3 text-ink-soft sm:w-40">
                      <span className="sm:hidden">Email</span>
                      <select
                        aria-label={`Email frequency for ${category}`}
                        name={`cadence_${p.category}`}
                        defaultValue={p.cadence}
                        className={`${recordInputClass} flex-1 max-sm:min-h-11`}
                      >
                        {CADENCES.map((c) => <option key={c} value={c}>{CADENCE_LABEL[c]}</option>)}
                      </select>
                    </label>
                  </div>
                );
              })}
            </PreferencesForm>
          </Sheet>
        </div>
      </div>
    </RecordScope>
  );
}
