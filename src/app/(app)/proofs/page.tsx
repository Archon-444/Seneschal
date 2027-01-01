import { requireCtx } from "@/server/auth/request";
import { hasCapability } from "@/server/authz";
import { formatDubaiDate } from "@/server/calculators/dates";
import { listProofRequests, proofRequestOptions } from "@/server/services/proofs";
import { RecordScope, Sheet, SheetHeading, SheetNote, recordButtonClass } from "@/components/record/kit";
import { WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { ProofRequestForm } from "./ProofRequestForm";
import { ProofStatus } from "./ProofStatus";

export default async function ProofsPage() {
  const ctx = await requireCtx();
  const canWrite = hasCapability(ctx, "proofs.write");
  const [requests, options] = await Promise.all([
    listProofRequests(ctx),
    canWrite ? proofRequestOptions(ctx) : Promise.resolve([]),
  ]);
  const submitted = requests.filter((request) => request.status === "SUBMITTED").length;
  const overdue = requests.filter((request) => request.status === "OVERDUE").length;

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Proof requests"
        summary={
          <>
            <span className="figure">{requests.length}</span> {requests.length === 1 ? "request" : "requests"}
            {" · "}<span className="figure">{submitted}</span> submitted
            {" · "}<span className={overdue ? "text-gap" : undefined}><span className="figure">{overdue}</span> overdue</span>
          </>
        }
        actions={canWrite && options.length > 0 && (
          <a className={recordButtonClass("secondary", "lg:hidden")} href="#new-proof">New proof request</a>
        )}
      />
      <div className={canWrite ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,32%)]" : "max-w-5xl"}>
        <Sheet label="Request history" className="@container min-w-0">
          {requests.length === 0 ? (
            <>
              <SheetHeading>No proof requests yet</SheetHeading>
              <SheetNote>
                {canWrite
                  ? "When you request evidence, you can track the reply here."
                  : "No proof requests are visible in your assigned scope."}
              </SheetNote>
            </>
          ) : (
            <>
              <SheetHeading meta="Newest first">Request history</SheetHeading>
              <ul>
                {requests.map((request) => (
                  <li key={request.id} className="border-t border-rule">
                    <a
                      href={`/proofs/${request.id}`}
                      className="group -mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-2 py-3 hover:bg-desk @lg:grid-cols-[minmax(0,1fr)_auto_auto] @lg:gap-x-4"
                    >
                      <span className="col-span-2 min-w-0 [overflow-wrap:anywhere] @lg:col-span-1">
                        <span className="block text-sm font-semibold underline-offset-2 group-hover:underline">{request.title}</span>
                        <span className="mt-1 block text-ink-soft">Assigned to {request.assignedContactName}</span>
                      </span>
                      <span className="text-ink-soft">
                        {request.dueAt ? <>Due <span className="figure">{formatDubaiDate(request.dueAt)}</span></> : "No due date"}
                      </span>
                      <span className="@lg:w-28"><ProofStatus status={request.status} /></span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Sheet>
        {canWrite && (
          <div id="new-proof" tabIndex={-1} className="min-w-0 scroll-mt-4">
            <ProofRequestForm options={options} />
          </div>
        )}
      </div>
    </RecordScope>
  );
}
