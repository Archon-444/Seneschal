import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { listProperties } from "@/server/services/properties";
import { listClients } from "@/server/services/clients";
import { RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PortfolioSearch, PropertyList } from "../_components/PortfolioList";

export default async function PropertiesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const ctx = await requireCtx();
  const canReadClients = hasCapability(ctx, "clients.read");
  const canWriteClients = hasCapability(ctx, "clients.write");
  const [properties, clients] = await Promise.all([
    listProperties(ctx, { q }),
    canReadClients ? listClients(ctx) : Promise.resolve([]),
  ]);
  // The standalone property form requires a client selection. Onboarding
  // also supports creating a new client in the same workflow.
  const canAddProperty = hasCapability(ctx, "properties.write") && clients.length > 0;
  const canOnboard = canWriteClients && hasCapability(ctx, "tenancies.write");
  const clientNames = canReadClients ? new Map(clients.map((client) => [client.id, client.displayName])) : null;
  const withoutTenancy = properties.filter((property) => !property.tenancies.length).length;

  const actions = (canAddProperty || canWriteClients) && (
    <div className="flex flex-wrap gap-2">
      {canAddProperty && <RecordLinkButton href="/properties/new">Add property</RecordLinkButton>}
      {canWriteClients && !clients.length && <RecordLinkButton href="/clients#add-client">Add client</RecordLinkButton>}
      {canOnboard && <RecordLinkButton href="/onboarding/new" variant="primary">Onboard tenancy</RecordLinkButton>}
    </div>
  );
  const showSearch = !!q || properties.length > 0;

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Properties"
        summary={
          <>
            <span className="figure">{properties.length}</span> {properties.length === 1 ? "property" : "properties"} {q ? "matching your search" : "under oversight"}
            {withoutTenancy > 0 && <> · <span className="figure">{withoutTenancy}</span> without a tenancy on file</>}
          </>
        }
        actions={showSearch && actions}
      />
      {showSearch && <PortfolioSearch path="/properties" q={q} />}
      {properties.length ? (
        <PropertyList properties={properties} clientNames={clientNames} q={q} />
      ) : (
        <Sheet>
          <SheetHeading>{q ? "No matching properties" : canOnboard ? "No properties yet" : "No properties in your view"}</SheetHeading>
          <SheetNote className="[overflow-wrap:anywhere]">
            {q ? `No properties match “${q}”. Try a community, building, unit or Ejari number.`
              : canAddProperty ? "Add a property on its own or record it with the tenancy using the Ejari details."
              : canOnboard ? "Add a client first or create the client and property together when you onboard a tenancy."
              : "If you expected to see a property, ask your workspace administrator to check your access."}
          </SheetNote>
          {!q && actions && <div className="mt-4">{actions}</div>}
        </Sheet>
      )}
    </RecordScope>
  );
}
