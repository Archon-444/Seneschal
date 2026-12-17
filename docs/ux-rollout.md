# Seneschal UX rollout

Steps 1–4 are implemented on the Arch working branch for local review. The next design work is Step 5, the landlord and tenant experience. Continue device and accessibility checks throughout the rollout.

## 1. Establish the Arch visual language

Give Desk and Renewals shared page headers, filters and active states using the Record components. Keep the Arch mark in the shell. Use slab headings for page titles, sans serif for tasks and aligned figures for AED amounts and Dubai dates.

**Check** that both pages show the current selection and keyboard focus clearly. Long names and large amounts must leave the primary action readable.

## 2. Simplify daily work

On Desk, lead with the next task, unit, deadline and follow-up assignment. Keep the preview beside the queue on desktop and inline on phones. Distinguish who follows up from who owes a reply.

In Renewals, default to **Next actions**. Offer **Compare rents** for reviewing figures across units. Keep source quality and estimates visible when comparing. Put supporting details behind an expandable control. This costs a tap, so keep blockers and deadlines visible in the queue.

**Check** that switching views preserves filters and sort. Expand a row by keyboard, open the relevant case and return to the same list. Verify scoped and read-only accounts separately.

## 3. Recover safely and simplify setup

### Recover a failed proposal email

Open **Renewals → Review failed proposal email → Terms**. Verify the address and confirm **Resend proposal**. The service checks the current proposal, recipient, failed delivery job and workspace approval policy before replacing the link. The terms keep their version. Expand **Email attempts** for the history. See [delivery and link safeguards](renewal-loop.md#failed-proposal-email).

### Bulk import

Download the CSV header in **Import tenancies**. Add one tenancy per line. Use ISO dates and plain numeric amounts. Put names containing commas in double quotes. Review the skipped lines and the count on **Import**. A change in the accepted rows pauses the import for another review.

Open a committed batch and choose **Review rollback** to see the affected counts. Earlier records and shared contacts stay on file. A later tenancy, a reassigned document or a subsequent payment schedule can block rollback. **Cancel** leaves the batch intact. **Confirm rollback** checks the records again and preserves the evidence and audit history.

### Guided setup

Choose **Onboard tenancy** in Properties. Select an existing property or add one and choose or create its client. Reuse contacts, add them now or leave them for later. Review the dates, rent, notice deadline and cheque count before saving. A workspace change stops the save. All new records commit together.

**Check** simultaneous resend requests, a change of tenant, a payment added after rollback review and a workspace switch during onboarding. Start in an empty workspace, then reuse the same records. The browser tests use sample records and local delivery adapters.

## 4. Align operator modules

Properties, Clients, Payments, Evidence, Proof requests, Reports, Members, Assignments and Settings use the Arch layout. Property and client searches have return links. A payment opens the schedule for its own tenancy, including a previous contract on the same property. Archived contracts are labelled. Reports show current data when reopened.

**Check** a late payment from the filtered register through to the property and back. Check the previous and latest schedules, keyboard focus after cancelling a removal, mobile category selection, print output and read-only controls. Automated examples live in `e2e/navigation` and `e2e/renewals/recovery.spec.ts`.

## 5. Tailor landlord and tenant views

Lead with lease coverage and upcoming dates for landlords, then payment status and due dates for tenants. Keep secure offer and approval links focused on the specific decision.

**Check** that each account sees only its own records. Distinguish a missing payment schedule from a settled account and a missing lease from confirmed vacancy. Review English and Arabic link flows with native speakers.

## 6. Test mobile and accessibility across journeys

At 320, 390 and 430 CSS pixels, check setup, property lookup, renewal review and import conflicts. Stack key information on phones. Where comparison needs horizontal scrolling, label the region and support keyboard scrolling.

**Check** for page overflow, visible focus, meaningful screen reader labels and 44-pixel primary touch targets. Pair automated accessibility checks with keyboard and screen reader walkthroughs.

## 7. Polish feedback and transitions

Match loading placeholders to the final layout, respect reduced motion and prevent repeat submissions while saving. Distinguish first-use guidance, empty search results and recoverable errors.

**Check** under slow and interrupted connections. Keep entered values available, announce the outcome and offer a safe next step.

## 8. Validate with real users

Observe operators onboarding a tenancy and handling a blocked renewal, landlords reviewing an approval and tenants interpreting a payment. Use sample records and compare the same tasks on the current and proposed versions.

Record unaided completion, wrong turns, time and misunderstood wording. Prioritize errors that could affect an agreement or record, then retest the revised flow. Report observations separately from automated test results.
