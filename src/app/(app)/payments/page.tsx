import { requireCtx } from "@/server/auth/request";
import { listPayments } from "@/server/services/payments";
import { RecordLinkButton, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { WorkspaceFilters, WorkspaceHeader } from "@/components/record/WorkspaceHeader";
import { PaymentList, isProblemPayment } from "../_components/PortfolioList";

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const ctx = await requireCtx();
  const all = await listPayments(ctx);
  // Keep the dashboard link and the register filter identical.
  const problemOnly = status === "problem";
  const problems = all.filter(isProblemPayment);
  const payments = problemOnly ? problems : all;

  return (
    <RecordScope>
      <WorkspaceHeader
        title="Payments register"
        summary="Listed by due date. Seneschal records payment status and never holds or moves funds."
      />
      <WorkspaceFilters
        label="Payment status"
        items={[
          { label: "All", count: all.length, href: "/payments", active: !problemOnly },
          { label: "Late & bounced", count: problems.length, href: "/payments?status=problem", active: problemOnly },
        ]}
      />
      {payments.length ? (
        <PaymentList payments={payments} from={problemOnly ? "problem" : "payments"} />
      ) : (
        <Sheet>
          <SheetHeading>{all.length ? "No late or bounced payments" : "No payment items yet"}</SheetHeading>
          {all.length ? (
            <RecordLinkButton href="/payments">Show all payments</RecordLinkButton>
          ) : (
            <SheetNote>Payment items appear here when a tenancy has a schedule on file.</SheetNote>
          )}
        </Sheet>
      )}
    </RecordScope>
  );
}
