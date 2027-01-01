import { notFound } from "next/navigation";
import { RecordLinkButton, RecordScope } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { hasCapability } from "@/server/authz";
import { formatDubaiDate } from "@/server/calculators/dates";
import { extractionModeForWorkspace } from "@/server/config/extractionAvailability";
import { requireCtx } from "@/server/auth/request";
import { listContacts } from "@/server/services/contacts";
import { listClients } from "@/server/services/clients";
import { onboardingRequiresClient } from "@/server/services/onboarding";
import { listProperties } from "@/server/services/properties";
import { EjariScan } from "../../_components/EjariScan";
import { OnboardingForm } from "./OnboardingForm";

export default async function OnboardingPage() {
  const ctx = await requireCtx();
  if (!hasCapability(ctx, "clients.write") || !hasCapability(ctx, "tenancies.write")) notFound();

  const showImports = hasCapability(ctx, "imports.manage");
  const mode = showImports && hasCapability(ctx, "documents.write") ? extractionModeForWorkspace(ctx.workspaceId) : "disabled";
  const [contacts, clients, properties, requiresClient] = await Promise.all([
    listContacts(ctx),
    listClients(ctx),
    listProperties(ctx),
    onboardingRequiresClient(ctx),
  ]);
  const contactOption = (contact: (typeof contacts)[number]) => ({
    id: contact.id,
    label: contact.emiratesId ? contact.name + " · ID ending " + contact.emiratesId.replace(/-/g, "").slice(-4) : contact.name,
  });

  return (
    <RecordScope>
      <div className="max-w-3xl">
        <WorkspaceHeader
          title="New tenancy from Ejari"
          summary="Use the details on your contract. You’ll review all records before saving."
          actions={showImports && (
            <RecordLinkButton href="/imports">
              {mode === "anthropic" || mode === "gemini" ? "See import options" : "Import a CSV"}
            </RecordLinkButton>
          )}
        />
        {showImports && hasCapability(ctx, "documents.write") && hasCapability(ctx, "documents.read") && (
          <EjariScan workspaceId={ctx.workspaceId} />
        )}
        <OnboardingForm
          key={ctx.workspaceId}
          workspaceId={ctx.workspaceId}
          requiresClient={requiresClient}
          clients={clients.map((c) => ({ id: c.id, label: c.displayName }))}
          properties={properties.map((p) => ({
            id: p.id,
            label: [p.community, p.building, p.unitNo].filter(Boolean).join(" · "),
            clientId: p.clientPrincipalId,
            lastEndDate: p.tenancies[0] ? formatDubaiDate(p.tenancies[0].endDate) : null,
          }))}
          landlords={contacts.filter((c) => c.kind === "OWNER" || c.kind === "CLIENT").map(contactOption)}
          tenants={contacts.filter((c) => c.kind === "TENANT").map(contactOption)}
        />
      </div>
    </RecordScope>
  );
}
