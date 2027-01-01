# Seneschal UX rollout

The Arch workflows are ready for local review. Record the exact revision under test. The [Step 8 study](ux-validation.md) still needs participants. No participant results have been recorded.

## Candidate handoff

| Journey | What to verify |
| --- | --- |
| Operator | Find a contact and return to the search. Open the correct unit from a risk flag. Add a dated reminder and check the month, upcoming list and read-only view. |
| Portfolio setup | Add a property and tenancy. Compare the proposed dates with the latest contract. During extraction review, correct a field, resolve an error and verify the correction survives. |
| Documents and notifications | Open a file record, then download it. Only requesting the file should issue a signed URL. Cancel an archive and check the file is still active. Compare an administrator’s actions and delivery details with those of an auditor. |
| Landlord and tenant | Check the unit, rent, date qualification and payment schedule at confirmation. Cancel before submitting. Try a counteroffer with fils. Verify Arabic cheque counts and custom instructions in both languages. |

The contact file limits shared vendors’ proof requests to the viewer’s authorized records. Delegates upload through assigned properties. The file route rechecks access when a download starts. The owner approval policy, stored proposal terms and data schema are unchanged.

**Local verification** covers a production build, type checks, lint, the scope audit and its self-test, Vitest and Playwright. Local Chromium checks use synthetic records. The visual review includes mobile and desktop layouts, operator and portal screens and both directions of the secure decision pages.

**Open release checks** include the participant study, native English and Arabic comprehension, and physical iOS and Android checks with VoiceOver and TalkBack. Record any misunderstanding of consent, dates, rent or payment status and retest the affected task before release. Compare the candidate with the current main branch and rerun checks on the integrated revision before publishing.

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

### Ejari scan

Open **Scan an Ejari certificate** from onboarding or imports. Upload a fictional image-only PDF, then compare the number, dates, rent, unit and parties with the source. Correct a suggestion before confirming. Check that only confirmation creates the tenancy and that the corrected value persists. Try an unreadable scan and verify that the original stays in the vault. The local scanner reads English fields. See [scan limits and permissions](../README.md#scan-an-ejari-certificate) and the [browser test](../e2e/navigation/ejari-scan.spec.ts).

### Guided setup

Choose **Onboard tenancy** in Properties. Select an existing property or add one and choose or create its client. Reuse contacts, add them now or leave them for later. Review the dates, rent, notice deadline and cheque count before saving. A workspace change stops the save. All new records commit together.

**Check** simultaneous resend requests, a change of tenant, a payment added after rollback review and a workspace switch during onboarding. Start in an empty workspace, then reuse the same records. The browser tests use sample records and local delivery adapters.

## 4. Align operator modules

Properties, Clients, Payments, Evidence, Proof requests, Reports, Members, Assignments and Settings use the Arch layout. Property and client searches have return links. A payment opens the schedule for its own tenancy, including a previous contract on the same property. Archived contracts are labelled. Reports show current data when reopened.

**Check** a late payment from the filtered register through to the property and back. Check the previous and latest schedules, keyboard focus after cancelling a removal, mobile category selection, print output and read-only controls. Automated examples live in `e2e/navigation` and `e2e/renewals/recovery.spec.ts`.

## 5. Tailor landlord and tenant views

### Landlord

**Lease coverage** counts properties the landlord owns. Each unit appears once. A current term takes precedence over a later term. A unit with no current or future lease on file may still be occupied. Select a filter, open the lease and use **Back to portal** to restore the selection.

A former landlord can still see dates on their own contract. Standalone property reminders follow the current owner. Upcoming dates use Dubai calendar days. Portal reminders use standard descriptions to avoid showing internal free text.

### Tenant

The home page prioritizes overdue or bounced payments, then renewals awaiting a reply and upcoming payments. **Show payment schedule** expands the amounts and dates. **Open tenancy** opens the full record with receipts and documents. The home and detail pages use the same payment rules. A received or deposited payment awaits clearance. Cancelled payments, missing schedules and cleared balances each have separate wording.

**Review renewal** opens the issued version. Tenants can ask a question, propose other terms or review and confirm acceptance. A question keeps the proposal open. The response service checks the current recipient, version and case before recording a decision. See [tenant access to renewal offers](renewal-loop.md#tenant-access-to-renewal-offers).

### Shared decisions

**Move-in** shows condition notes, available photos and each party’s acknowledgement time. Confirming records only the current party’s acknowledgement. Both timestamps are required for completion.

An owner sign-off link and a tenant renewal link have different purposes. The owner reviews a specific proposal version. The tenant responds to the offer. The secure pages support English, Arabic and both together. Owner decisions and tenant acceptance require a separate confirmation. Backing out before confirmation leaves the decision unchanged.

**Check** tenant and landlord scope, a sold unit, an archived contact, a reassigned tenancy, two simultaneous acknowledgements, cancelled acceptance, a counteroffer after a question, receipt download and an Arabic reply. Automated examples live in `e2e/portal`, `e2e/secure-links` and `tests/integration`. The local browser checks use simulated widths. Physical devices, screen readers and native-language review remain open.

## 6. Test mobile and accessibility across journeys

### Navigation and search

The mobile header gives each control at least 44 × 44 CSS pixels on the tested phone widths. In **Create** and **Account**, use Up, Down, Home and End to change the selection. Escape returns to the trigger. **Notifications** follows normal Tab order. In search, the result count and active match are available to assistive technology. Changing the query clears the previous selection immediately, even during a slow response.

### Records and decisions

On Desk, preview and open are separate targets. In Renewals, deadlines stay visible while supporting details expand. In a property, the payment schedule scrolls within its own labelled region. Tab to it and use the arrow keys to see further columns. Each payment action identifies its instalment.

Onboarding identifies whose details each contact field collects and focuses the invalid contract field. A CSV review can jump from conflicts directly to ready rows. Cancel a rollback to return to its review link. After a tenant response, document upload or move-in acknowledgement, keyboard focus moves to the relevant result. On bilingual decision pages, check both the confirmation and the return path before submitting.

### Notification preferences

Saving keeps focus on the button, announces progress and blocks repeated submissions. If the request is interrupted, the form keeps the selected frequencies and in-app choices so the user can check them and retry. The browser test interrupts the first request, verifies that pressing Enter again while waiting sends no duplicate and checks the saved value after visiting Desk, using Back and reloading Settings.

### Verification

- **Local checks** covered 320, 390 and 430 CSS pixels using synthetic records in Linux Chromium. Browser coverage in `e2e/accessibility`, `e2e/navigation`, `e2e/portal` and `e2e/secure-links` includes focus, target sizes, overflow, keyboard actions and automated accessibility scans. A separate virtual screen reader walkthrough checked labels and text for contact fields, date validation, import conflicts, search and an Arabic question.
- **Physical device checks remain open.** Repeat setup, search, payment review, rollback cancellation and both parties’ decisions on an iPhone with VoiceOver and an Android phone with TalkBack. Check focus and scrolling with the software keyboard visible and larger text enabled.
- **Language review remains open.** Ask native English and Arabic speakers to explain the owner and tenant decisions, the effect of asking a question and when a decision becomes final. Include both single-language views and the bilingual view.

## 7. Polish feedback and transitions

### Waiting for a page

Desk, Renewals, Properties, Payments and the portal name the page that is loading. Placeholders outline the list or form without showing figures or adding keyboard stops. The shimmer stops after two passes and stays off with reduced motion enabled. If a page fails to load, focus moves to the heading and **Reload page** requests fresh data.

### Empty lists and search

A new operator with setup access can start from the Desk checklist or onboard the first tenancy from Renewals or Payments. Read-only users see guidance within their permissions. When a filter hides every result, clearing it restores the full list. In Renewals this keeps the selected sort and display mode. **Retry search** keeps the query, returns focus to the search field and requests fresh results.

### Saving and recovery

An interrupted response can mean the server already saved a change. Renewal forms, CSV imports and document uploads show progress, prevent repeated submissions while waiting and keep the draft or file selection in the current tab if confirmation is lost. Use the record link in a separate tab to check what was saved before deciding whether to try again. Leaving or reloading the form can discard the draft. There is no offline storage or automatic retry.

After an unconfirmed approval request or proposal resend, use **Refresh Terms** to check the current status. A pending request means the owner has yet to decide. Replacing a link cancels the previous one. If an action in a confirmation dialog loses its reply, reload and check the record before making another change.

The signed-in tenancy and secure links give feedback for decisions and uploads. Secure links show the guidance in the selected language. A receipt follows a confirmed response.

### Verification

- In local Chromium, delay Desk, Renewals, Properties and a renewal case at 320, 390 and 430 CSS pixels. Check the loading announcement, page width, reduced motion and keyboard order.
- In `e2e/navigation`, check both administrator and auditor lists. Interrupt search, an index save, a CSV import and a property upload. Verify the entries, selected tenancy and destination of each recovery link.
- In `e2e/renewals`, drop the response after the server creates the owner request. Refresh Terms and verify a single pending request. Also interrupt a resend before it reaches the server. Use `e2e/accessibility`, `e2e/portal` and `e2e/secure-links` to check dialog recovery, repeated input, retained files and decision feedback.

## 8. Validate with real users

The [moderator guide](ux-validation.md) includes paired tasks, a local launcher, a scoring key and a retest plan. No participant outcomes have been recorded. The automated rehearsal led to clearer cheque setup guidance, explicit payment clearance details and more precise wording at the owner and tenant decisions.

Observe operators onboarding a tenancy and handling a blocked renewal, landlords reviewing an approval and tenants interpreting a payment. Use sample records and compare the same tasks on the current and proposed versions.

Record unaided completion, wrong turns, time and misunderstood wording. Prioritize errors that could affect an agreement or record, then retest the revised flow. Report observations separately from automated test results.
