import { notFound } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { listClients } from "@/server/services/clients";
import { RecordField, RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { createPropertyAction } from "../../actions";

export default async function NewPropertyPage() {
  const ctx = await requireCtx();
  if (!hasCapability(ctx, "properties.write") || !hasCapability(ctx, "clients.read")) notFound();
  const clients = await listClients(ctx);
  const canAddClient = hasCapability(ctx, "clients.write");

  return (
    <RecordScope>
      <div className="max-w-3xl">
        <WorkspaceHeader
          title="Add property"
          summary="Register a unit under a client. You can add a tenancy from the property file."
        />
        {!clients.length ? (
          <Sheet>
            <SheetHeading>Add a client first</SheetHeading>
            <SheetNote>
              {canAddClient
                ? "Create a client for the person or company whose property you manage, then return here to select them."
                : "Ask a workspace administrator to add the client before you register the property."}
            </SheetNote>
            <div className="mt-4 flex flex-wrap gap-3">
              {canAddClient && <RecordLinkButton variant="primary" href="/clients#add-client">Add client</RecordLinkButton>}
              <RecordLinkButton href="/properties">Back to properties</RecordLinkButton>
            </div>
          </Sheet>
        ) : (
          <Sheet>
            <SheetHeading>Property details</SheetHeading>
            <form action={createPropertyAction}>
              <div className="grid gap-4 sm:grid-cols-2">
                <RecordField label="Client" required className="sm:col-span-2">
                  <select name="clientPrincipalId" className={recordInputClass} required>
                    <option value="">Select client…</option>
                    {clients.map((client) => <option key={client.id} value={client.id}>{client.displayName}</option>)}
                  </select>
                </RecordField>
                <RecordField label="Community" required>
                  <input name="community" required className={recordInputClass} placeholder="Dubai Marina" />
                </RecordField>
                <RecordField label="Building">
                  <input name="building" className={recordInputClass} placeholder="Marina Gate 1" />
                </RecordField>
                <RecordField label="Unit no">
                  <input name="unitNo" className={`figure ${recordInputClass}`} placeholder="1203" />
                </RecordField>
                <RecordField label="Type">
                  <select name="propertyType" className={recordInputClass}>
                    <option value="apartment">Apartment</option>
                    <option value="villa">Villa</option>
                    <option value="office">Office</option>
                    <option value="">Other</option>
                  </select>
                </RecordField>
                <RecordField label="Bedrooms" hint="Enter 0 for a studio.">
                  <input name="bedrooms" type="number" min="0" inputMode="numeric" className={`figure ${recordInputClass}`} placeholder="2" />
                </RecordField>
                <RecordField label="Size (sq ft)" hint="Used for rent comparisons.">
                  <input name="sizeSqft" type="number" min="0" inputMode="numeric" className={`figure ${recordInputClass}`} />
                </RecordField>
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-rule pt-4">
                <RecordSubmitButton pendingLabel="Creating…">Create property</RecordSubmitButton>
                <RecordLinkButton href="/properties">Cancel</RecordLinkButton>
              </div>
            </form>
          </Sheet>
        )}
      </div>
    </RecordScope>
  );
}
