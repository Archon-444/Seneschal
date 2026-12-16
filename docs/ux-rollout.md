# Seneschal UX rollout

This plan describes proposed changes and how to verify them. Review each phase on desktop and phone before extending its patterns to more screens.

## 1. Establish the Arch visual language

Give Desk and Renewals shared page headers, filters and active states using the Record components. Keep the Arch mark in the shell. Use slab headings for page titles, sans serif for tasks and aligned figures for AED amounts and Dubai dates.

**Check** that both pages show the current selection and keyboard focus clearly. Long names and large amounts must leave the primary action readable.

## 2. Simplify daily work

On Desk, lead with the next task, unit, deadline and follow-up assignment. Keep the preview beside the queue on desktop and inline on phones. Distinguish who follows up from who owes a reply.

In Renewals, default to **Next actions**. Offer **Compare rents** for reviewing figures across units. Keep source quality and estimates visible when comparing. Put supporting details behind an expandable control. This costs a tap, so keep blockers and deadlines visible in the queue.

**Check** that switching views preserves filters and sort. Expand a row by keyboard, open the relevant case and return to the same list. Verify scoped and read-only accounts separately.

## 3. Recover safely and simplify setup

- **Proposal email.** Offer resend only after a confirmed terminal failure. Recheck `renewals.write`, property access, recipient, current open offer version and [owner sign-off policy](renewal-loop.md#workspace-approval-policy) inside the transaction. Invalidate the old link when issuing its replacement. Preserve the offer and delivery history. Show provider acceptance and confirmed delivery separately.
- **Bulk import.** Provide a CSV template and highlight conflicts. Before rollback, show what will be archived, explain any exclusions and require confirmation. Recheck the batch before committing.
- **Onboarding.** Guide users from client and property through parties, dates and rent to review. Offer inline client creation where allowed. Collapse unused fields when reusing records and retain entries after validation errors.

**Check** that simultaneous resend attempts queue one replacement, stale or pending sends queue none, and cancelling rollback changes nothing. Complete setup in an empty workspace and again with existing contacts without creating duplicates.

## 4. Align operator modules

Start with Properties, Clients and Payments, then cover Evidence, Proof requests, Reports and administration. Migrate one complete screen at a time. Reuse headings, status labels, filters and return links while keeping task-specific columns.

**Check** that a user can follow a payment to its property and back without losing context. Test that restricted actions remain unavailable.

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
