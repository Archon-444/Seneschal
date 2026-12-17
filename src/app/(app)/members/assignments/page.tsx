import { redirect } from "next/navigation";
import { requireCtx } from "@/server/auth/request";
import { listAssignmentGrid } from "@/server/services/assignments";
import { RecordFootnote, recordButtonClass, RecordScope, Sheet, SheetHeading, SheetNote, recordInputClass } from "@/components/record/kit";
import { RecordSubmitButton } from "@/components/record/RecordSubmitButton";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { toggleAssignmentAction } from "./actions";

// One row per property keeps the agent and the assignment control together on phones.
// listAssignmentGrid enforces clients.assign and returns live assignments only.
export default async function AssignmentsPage() {
  let grid;
  try {
    grid = await listAssignmentGrid(await requireCtx());
  } catch {
    redirect("/dashboard");
  }
  const takenBy = new Map<string, string>();
  for (const key of grid.assignedKeys) {
    const sep = key.indexOf(":");
    takenBy.set(key.slice(sep + 1), key.slice(0, sep));
  }
  const agents = new Map(grid.delegates.map((agent) => [agent.membershipId, agent]));
  const unassigned = grid.properties.filter((property) => !takenBy.has(property.id)).length;

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Delegate assignments"
        summary={
          <>
            <span className="figure">{grid.properties.length}</span> {grid.properties.length === 1 ? "property" : "properties"} ·{" "}
            <span className="figure">{unassigned}</span> unassigned ·{" "}
            <span className="figure">{agents.size}</span> {agents.size === 1 ? "agent" : "agents"}
          </>
        }
        actions={<a className={recordButtonClass("secondary")} href="/members">Members</a>}
      />
      <Sheet>
        <SheetHeading>Responsible agent by property</SheetHeading>
        {!agents.size || !grid.properties.length ? (
          <SheetNote>
            {!agents.size && "Invite an agent from Members. They can receive assignments after accepting. "}
            {!grid.properties.length && "Add a property to the workspace before assigning it to an agent."}
          </SheetNote>
        ) : (
          <>
            <SheetNote>Each property has one responsible agent. Revoke the current assignment before choosing another agent.</SheetNote>
            <ul className="mt-4 divide-y divide-rule border-t border-rule text-sm">
              {grid.properties.map((property) => {
                const holderId = takenBy.get(property.id);
                const agent = holderId ? agents.get(holderId) : undefined;
                const label = property.label || "Unnamed property";
                return (
                  <li key={property.id} className="grid items-center gap-3 py-4 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <div className="font-semibold">{label}</div>
                      {property.clientName && <div className="text-[13px] text-ink-soft">{property.clientName}</div>}
                    </div>
                    {holderId && !agent ? (
                      <span className="text-[13px] text-gap">Assigned agent unavailable</span>
                    ) : (
                      <form action={toggleAssignmentAction} className="flex min-w-0 flex-wrap items-center gap-3">
                        <input type="hidden" name="propertyId" value={property.id} />
                        <input type="hidden" name="assigned" value={agent ? "1" : "0"} />
                        {agent ? (
                          <>
                            <input type="hidden" name="membershipId" value={agent.membershipId} />
                            <div className="min-w-0 grow basis-36 [overflow-wrap:anywhere]">
                              {agent.name}
                              <div className="text-[13px] text-ink-soft">{agent.email}</div>
                            </div>
                            <RecordSubmitButton variant="secondary" pendingLabel="Revoking…">
                              Revoke<span className="sr-only"> {agent.name}’s assignment to {label}</span>
                            </RecordSubmitButton>
                          </>
                        ) : (
                          <>
                            <select
                              name="membershipId"
                              aria-label={`Agent for ${label}`}
                              required
                              defaultValue=""
                              className={`${recordInputClass} grow basis-36 max-sm:min-h-11`}
                            >
                              <option value="" disabled>Choose agent…</option>
                              {grid.delegates.map((delegate) => (
                                <option key={delegate.membershipId} value={delegate.membershipId}>
                                  {delegate.name} · {delegate.email}
                                </option>
                              ))}
                            </select>
                            <RecordSubmitButton pendingLabel="Assigning…">
                              Assign<span className="sr-only"> to {label}</span>
                            </RecordSubmitButton>
                          </>
                        )}
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Sheet>
      <RecordFootnote>
        Agents see only assigned properties. Every assignment change is recorded and takes effect on the agent’s next request.
      </RecordFootnote>
    </RecordScope>
  );
}
