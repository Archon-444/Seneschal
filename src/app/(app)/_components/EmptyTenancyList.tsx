import { RecordLinkButton, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { hasCapability, type AuthzContext } from "@/server/authz";
import { activationStatus } from "@/server/services/dashboard";

const copy = {
  renewals: {
    setup: "Add your first tenancy with its end date and notice period. Renewals appear here 120 days before the contract ends.",
    heading: "No renewals due",
    detail: "This list includes open cases and tenancies ending within 120 days. Check contract dates in Properties.",
  },
  payments: {
    setup: "Enter the number of cheques when adding your first tenancy to create a payment schedule.",
    heading: "No payments to display",
    detail: "Payments appear here when a tenancy has a schedule. Open a property and select Payments to check its record.",
  },
};

/** Only consult workspace-wide setup status for users who can onboard a
 * tenancy, and only after the unfiltered list came back empty. */
export async function EmptyTenancyList({ ctx, kind }: {
  ctx: AuthzContext;
  kind: keyof typeof copy;
}) {
  const canOnboard = hasCapability(ctx, "clients.write") && hasCapability(ctx, "tenancies.write");
  const firstTenancy = canOnboard && !(await activationStatus(ctx)).hasTenancy;
  const { setup, heading, detail } = copy[kind];

  return (
    <Sheet>
      <SheetHeading>{firstTenancy ? "No tenancies on file" : heading}</SheetHeading>
      <SheetNote className="max-w-prose">{firstTenancy ? setup : detail}</SheetNote>
      {firstTenancy ? (
        <RecordLinkButton href="/onboarding/new" variant="primary" className="mt-4">Onboard tenancy</RecordLinkButton>
      ) : hasCapability(ctx, "properties.read") && (
        <RecordLinkButton href="/properties" className="mt-4">View properties</RecordLinkButton>
      )}
    </Sheet>
  );
}
