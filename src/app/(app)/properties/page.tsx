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
  const clientNames = canReadClients ? new Map(clients.map((client) => [client.id, client.displayName])) : null;
  const withoutTenancy = properties.filter((property) => !property.tenancies.length).length;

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
        actions={(canAddProperty || canWriteClients) && (
          <div className="flex flex-wrap gap-2">
            {canAddProperty && <RecordLinkButton href="/properties/new">Add property</RecordLinkButton>}
            {canWriteClients && !clients.length && <RecordLinkButton href="/clients#add-client">Add client</RecordLinkButton>}
            {canWriteClients && <RecordLinkButton href="/onboarding/new" variant="primary">Onboard tenancy</RecordLinkButton>}
          </div>
        )}
      />
      <PortfolioSearch path="/properties" q={q} />
      {properties.length ? (
        <PropertyList properties={properties} clientNames={clientNames} q={q} />
      ) : (
        <Sheet>
          <SheetHeading>{q ? "No matching properties" : "No properties yet"}</SheetHeading>
          <SheetNote className="[overflow-wrap:anywhere]">
            {q ? `No properties match “${q}”. Try a community, building, unit or Ejari number.`
              : canAddProperty ? "Add a property on its own or onboard a tenancy with the property details."
              : canWriteClients ? "Add a client first or create one while onboarding a tenancy."
              : "No properties are in your scope."}
          </SheetNote>
        </Sheet>
      )}
    </RecordScope>
  );
}
