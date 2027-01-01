import { requireCtx } from "@/server/auth/request";
import { listPayments } from "@/server/services/payments";
import { recordButtonClass, RecordScope, Sheet, SheetHeading, SheetNote } from "@/components/record/kit";
import { EmptyTenancyList } from "../_components/EmptyTenancyList";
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
      ) : problemOnly ? (
        <Sheet>
          <SheetHeading>No late or bounced payments</SheetHeading>
          <SheetNote>
            {all.length ? "No payments in this register are marked late or bounced."
              : "There are no payments in this register yet. Clear the filter to see how schedules are added."}
          </SheetNote>
          <a href="/payments" className={recordButtonClass("secondary", "mt-4")}>Show all payments</a>
        </Sheet>
      ) : (
        <EmptyTenancyList ctx={ctx} kind="payments" />
      )}
    </RecordScope>
  );
}
