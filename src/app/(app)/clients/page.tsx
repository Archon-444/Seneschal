import { RecordActionForm } from "@/components/record/RecordActionForm";
import Link from "next/link";
import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { listClients } from "@/server/services/clients";
import { listProperties } from "@/server/services/properties";
import { RecordField, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PortfolioList, PortfolioSearch, portfolioName, portfolioRow } from "../_components/PortfolioList";
import { createClientAction, generateReportAction } from "../actions";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const ctx = await requireCtx();
  const canWrite = hasCapability(ctx, "clients.write");
  const canGenerate = hasCapability(ctx, "reports.generate");
  const [clients, properties] = await Promise.all([listClients(ctx, { q }), listProperties(ctx)]);
  const counts = new Map<string, number>();
  for (const { clientPrincipalId: id } of properties) {
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const columns = canGenerate
    ? "lg:grid-cols-[minmax(0,1fr)_5rem_10rem]"
    : "lg:grid-cols-[minmax(0,1fr)_5rem]";

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Clients"
        summary={<><span className="figure">{clients.length}</span> {clients.length === 1 ? "client" : "clients"} {q ? "matching your search" : "under oversight"}</>}
      />
      <div className={canWrite ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_21rem]" : ""}>
        <div className="min-w-0">
          {(q || clients.length > 0) && <PortfolioSearch path="/clients" q={q} />}
          {clients.length ? (
            <PortfolioList
              label="Clients"
              columns={columns}
              headings={<><span>Client</span><span className="text-right">Properties</span>{canGenerate && <span className="text-right">Monthly report</span>}</>}
            >
              {clients.map((client) => {
                const count = counts.get(client.id) ?? 0;
                return (
                  <li key={client.id} className={`${portfolioRow} ${columns}`}>
                    <Link
                      prefetch={false}
                      href={`/clients/${client.id}${q ? `?q=${encodeURIComponent(q)}` : ""}`}
                      className="group flex min-h-11 flex-col justify-center gap-1 lg:col-span-2 lg:min-h-9 lg:flex-row lg:items-center lg:justify-between lg:gap-4"
                    >
                      <span className={portfolioName}>{client.displayName}</span>
                      <span>
                        <span className="figure">{count}</span>
                        <span className="text-ink-soft lg:sr-only"> {count === 1 ? "property" : "properties"}</span>
                      </span>
                    </Link>
                    {canGenerate && (
                      <RecordActionForm replace={false} save={generateReportAction} checkHref="/reports" className="lg:text-right">
                        <input type="hidden" name="clientPrincipalId" value={client.id} />
                        <RecordSubmitButton variant="secondary" pendingLabel="Generating…">
                          Generate report<span className="sr-only"> for {client.displayName}</span>
                        </RecordSubmitButton>
                      </RecordActionForm>
                    )}
                  </li>
                );
              })}
            </PortfolioList>
          ) : (
            <Sheet>
              <SheetHeading>{q ? "No matching clients" : canWrite ? "No clients yet" : "No clients in your view"}</SheetHeading>
              <SheetNote className="[overflow-wrap:anywhere]">
                {q ? `No clients match “${q}”. Try part of a name.`
                  : canWrite ? "Enter the name of the person or company whose properties you manage. You can add their properties next."
                  : "If you expected to see a client, ask your workspace administrator to check your access."}
              </SheetNote>
            </Sheet>
          )}
        </div>
        {canWrite && (
          <Sheet label="Add client">
            <SheetHeading>Add client</SheetHeading>
            <form id="add-client" action={createClientAction} className="space-y-4">
              <RecordField label="Display name" required>
                <input name="displayName" required className={`${recordInputClass} max-sm:!h-11`} />
              </RecordField>
              <RecordField label="Notes">
                <textarea name="notes" rows={3} className={`${recordInputClass} !h-auto py-2`} />
              </RecordField>
              <RecordSubmitButton pendingLabel="Adding…">Add client</RecordSubmitButton>
            </form>
          </Sheet>
        )}
      </div>
    </RecordScope>
  );
}
