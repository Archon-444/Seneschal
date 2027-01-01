import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { AuthzError, hasCapability } from "@/server/authz";
import { formatDubaiDate } from "@/server/calculators/dates";
import { getProperty } from "@/server/services/properties";
import { listContacts } from "@/server/services/contacts";
import { RecordField, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { createTenancyAction } from "../../actions";

export default async function NewTenancyPage({
  searchParams,
}: {
  searchParams: Promise<{ propertyId?: string }>;
}) {
  const { propertyId } = await searchParams;
  const ctx = await requireCtx();
  if (!hasCapability(ctx, "tenancies.write") || !hasCapability(ctx, "properties.read") || !hasCapability(ctx, "contacts.read")) notFound();
  if (typeof propertyId !== "string" || !propertyId) {
    return (
      <RecordScope>
        <WorkspaceHeader title="Pick a property first" summary="Open a property without a tenancy and choose Add tenancy." />
        <RecordLinkButton href="/properties" variant="primary">View properties</RecordLinkButton>
      </RecordScope>
    );
  }
  let property;
  try {
    property = await getProperty(ctx, propertyId);
  } catch (error) {
    if (error instanceof AuthzError) notFound();
    throw error;
  }
  if (property.archivedAt) notFound();
  const latest = property.tenancies.find((tenancy) => !tenancy.archivedAt);
  const contacts = await listContacts(ctx);
  const tenants = contacts.filter((contact) => contact.kind === "TENANT");
  const landlords = contacts.filter((contact) => contact.kind === "OWNER" || contact.kind === "CLIENT");
  const contactOption = (contact: (typeof contacts)[number]) => (
    <option key={contact.id} value={contact.id}>
      {contact.name}{contact.emiratesId ? ` · ID ending ${contact.emiratesId.replaceAll("-", "").slice(-4)}` : ""}
    </option>
  );
  const figures = `figure ${recordInputClass}`;

  return (
    <RecordScope>
      <div className="max-w-3xl [overflow-wrap:anywhere]">
        <WorkspaceHeader
          title="New tenancy"
          summary={[property.community, property.building, property.unitNo].filter(Boolean).join(" · ")}
        />
        <form action={createTenancyAction} className="space-y-4">
          <input type="hidden" name="propertyId" value={property.id} />
          <Sheet>
            <SheetHeading>Parties</SheetHeading>
            <div className="grid gap-4 sm:grid-cols-2">
              <RecordField label="Tenant contact">
                <select name="tenantContactId" className={recordInputClass} disabled={!tenants.length}>
                  <option value="">{tenants.length ? "Select tenant (optional)" : "No tenant contacts"}</option>
                  {tenants.map(contactOption)}
                </select>
              </RecordField>
              <RecordField label="Landlord contact">
                <select name="landlordContactId" className={recordInputClass} disabled={!landlords.length}>
                  <option value="">{landlords.length ? "Select owner or client (optional)" : "No owners or clients"}</option>
                  {landlords.map(contactOption)}
                </select>
              </RecordField>
            </div>
            {(!tenants.length || !landlords.length) && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                <SheetNote>You can save the tenancy without linking both parties.</SheetNote>
                {hasCapability(ctx, "contacts.write") && <RecordLinkButton href="/contacts#add-contact">Add contact</RecordLinkButton>}
              </div>
            )}
          </Sheet>

          <Sheet>
            <SheetHeading>Term &amp; rent</SheetHeading>
            {latest && (
              <SheetNote className="mb-3">
                The latest term runs from <span className="figure">{formatDubaiDate(latest.startDate)}</span> to{" "}
                <span className="figure">{formatDubaiDate(latest.endDate)}</span>. Choose dates that do not overlap.
              </SheetNote>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <RecordField label="Start date" required>
                <input name="startDate" type="date" required className={figures} />
              </RecordField>
              <RecordField label="End date" required>
                <input name="endDate" type="date" required className={figures} />
              </RecordField>
              <RecordField label="Annual rent (AED)" required>
                <input name="annualRent" type="number" inputMode="decimal" min="0.01" step="0.01" required className={figures} />
              </RecordField>
              <RecordField label="Deposit (AED)">
                <input name="depositAmount" type="number" inputMode="decimal" min="0" step="0.01" className={figures} />
              </RecordField>
              <RecordField label="Ejari no" hint="Leave blank until registered.">
                <input name="ejariNo" className={figures} />
              </RecordField>
              <RecordField label="Notice period (days)" hint="Use the period in the contract.">
                <input name="noticePeriodDays" type="number" inputMode="numeric" min="1" defaultValue="90" className={figures} />
              </RecordField>
            </div>
            <div className="mt-5 border-t border-rule pt-4">
              <SheetNote>Review the calculated notice, expiry and renewal dates before acting on them.</SheetNote>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <RecordSubmitButton pendingLabel="Creating…">Create tenancy &amp; generate deadlines</RecordSubmitButton>
                <RecordLinkButton href={`/properties/${property.id}`}>Cancel</RecordLinkButton>
              </div>
            </div>
          </Sheet>
        </form>
      </div>
    </RecordScope>
  );
}
