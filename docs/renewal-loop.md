# Stage 2 renewal loop

Seneschal records the renewal terms, tracks decisions and preserves the evidence.
The operator remains responsible for checking authority and the sources used.

## Operator workflow

**Renewals → Next actions** uses the current case state to recommend a step.
This example follows a fresh case with a proposed rent change.

| Step | Required access | Action and evidence |
| --- | --- | --- |
| 1. Capture source | `renewals.write` | Use **Save index figure**. Official captures require a source reference. `captureRentIndex` records `INDEX_CAPTURED`. |
| 2. Open assessment | `renewals.write` | **Open renewal case** calls `openRenewalCase` and records `RENEWAL_ASSESSMENT_CREATED`. |
| 3. Record service | `renewals.decide` | **Record notice service** accepts a reference, service document or signed attestation. Without proof, `NOTICE_SERVICE_RECORDED` leaves service pending. Only confirmed service emits `NOTICE_SERVED`. |
| 4. Prepare terms | `renewals.write` | **Terms → Add terms version** calls `proposeOffer`. `OFFER_PROPOSED` preserves the version and its index snapshot. |
| 5. Check approval | `renewals.decide` to request | **Request owner sign-off** creates a one-use `APPROVAL` link. Under the required policy, approval must cover the current proposal before sending. |
| 6. Issue proposal | `renewals.write` and `proofs.write` | **Send to tenant** issues a `TENANT_OFFER` link and queues email. Check delivery status separately. |
| 7. Review reply | Issued link or eligible tenant portal account | Acceptance records `OFFER_ACCEPTED`. A counter creates a new version. A question records `TENANT_ACKNOWLEDGED` and keeps the offer open. Recheck approval before accepting a counter. |
| 8. Complete | `renewals.decide` and, for new cheques, `payments.write` | **Create successor tenancy** calls `mintRenewedTenancy`. Check the successor link and one `RENEWAL_COMPLETED` event. |

See the [operator walkthrough](../README.md#stage-2-renewal-acceptance-walkthrough),
[browser journey](../e2e/renewals/walkthrough.spec.ts) and
[owner approval tests](../tests/integration/ownerApproval.test.ts).
The sample Marina case may already have a proposal. The seed only prints
fresh links when available.

## Landlord authority

| Question | As built |
| --- | --- |
| What is authority? | A **workspace membership** with `renewals.write` / `renewals.decide`, scoped by `AuthzContext`. There is no separate “landlord mandate” aggregate. |
| Verified ownership? | `Contact.verifiedAt` + append-only `LANDLORD_VERIFIED` (`src/server/services/landlords.ts`). Used as a listing badge / fact. **Not a gate** on `openRenewalCase`, `proposeOffer`, or `mintRenewedTenancy`. |
| Delegated portfolio authority? | `MANAGING_AGENT` via live `PropertyAssignment` rows (`delegateScope.ts`). The delegate may prepare inside the assigned property book. |
| Signed landlord mandate? | Episodic **`APPROVAL` secure link** to the absentee owner (`decideApprovalViaLink`). Optional by default. The workspace can require it for commitments. Assessment and drafting stay open. |
| Can an operator prepare without proven authority? | **Yes.** `openRenewalCase` only checks `renewals.write` and tenancy scope. Serving notice, proposing, and minting are further capability / case-state checks, not a verified-landlord check. |
| Minimum pilot-safe proof for one landlord / one property / one tenancy? | Seed path: OWNER contact on the tenancy (`landlordContactId` / `ownerContactId`), fiduciary or manager membership to run the loop, tenant as `TENANT_OFFER` link-party. Verify the owner according to the mandate. Request owner sign-off when required. |

## Follow-up and authority

The Desk defaults to **Team**, limited to records the caller can already see.
**Mine** means the caller holds the live managing-agent assignment on the
property. **Unassigned** includes work with no single property, such as a
portfolio-wide proof request. A tenant or proof contact can owe a response
while a different person coordinates follow-up. Decision rights still come
from the relevant capability. Only renewal decision-makers and scoped managing
agents see follow-up assignments. Assignment changes use the existing
assignment list at `/members/assignments` and require `clients.assign`.

When sign-off is optional, an authorised operator can proceed even after a rejection. Decision-makers can
see the latest request for the current version in Terms. The intended recipient
must be the active OWNER contact on the tenancy, falling back to the property
owner if the tenancy has no landlord. A one-use bearer link records a response.
Anyone with a forwarded link can use it, so the evidence alone cannot establish
the respondent's identity or prove a standing mandate.

Each request binds the contact, offer, unit, version, party, annual rent,
payment method and schedule, term length and any explicit start and end dates.
A date left open is outside that sign-off. Earlier links for offers with
explicit dates need reissuing because the old snapshot omitted dates.
A change of terms or owner makes the old receipt inapplicable. Reissuing
cancels the previous link. Prior decisions remain in the evidence record.

## Tenant access to renewal offers

A prepared offer can already have status `SENT`. A tenant sees landlord terms
in the portal only after issuance to their own contact. Issuance is the creation
of the tenant offer link. It does not establish email delivery. A new contact
on a reassigned tenancy cannot read a previous recipient’s offer or counter.

The portal asks for a reply only on an active, negotiating case’s current
landlord proposal. A signed-in response checks the active membership, tenancy,
contact and unrevoked issuance inside the transaction. It leaves the public
link’s use count unchanged. The expiry and use limit still apply when
responding through the link. A tenant cannot accept their own counteroffer.

## Failed proposal email

Use **Terms → Resend proposal** after checking the tenant address. This requires
renewal and link write access, a current open landlord proposal, an unused
unrevoked link for the same tenant, and a valid email on that contact. The
last outbound proposal message and its delivery job must both have failed.
Leave a queued message to the worker. Provider acceptance and confirmed
delivery have separate status labels.

Under the renewal case lock, the service verifies the version, recipient and
current owner approval policy. It revokes the old link, creates a replacement,
queues one message and records the audits in one transaction. Earlier attempts
stay in the terms history. A repeat submission for the old failure cannot
create another replacement. If the reviewed address changes before dispatch,
the worker stops the send. A reassigned tenant cannot use the previous
recipient’s link. As with any bearer link, the intended recipient can forward it.

## Workspace approval policy

Apply migration `20261214120000_renewal_owner_approval` before deploying the
updated application. Regenerate the Prisma client. Existing and new workspaces
start with `requireRenewalOwnerApproval` set to false.

An administrator with `workspace.configure` can open **Settings → Workspace
renewal policy**, choose **Required for every renewal** and save. The change
applies immediately to the next operator action in open and future cases.
To return to the default, choose **Optional** and save. Each change records
the administrator, workspace, timestamp and direction in the audit log.

| Action | When sign-off is required |
| --- | --- |
| Open an assessment, record notice service or draft terms | Existing capability and case checks continue to apply. |
| Send or resend an offer, accept a counter or create the successor tenancy | The latest request must be approved for this version, owner and recorded terms. |
| Respond to an offer already sent | The tenant may still respond. Staff need current sign-off to complete the renewal. |

The Desk and renewal queue direct decision-makers to **Review owner sign-off**
when required approval is missing. The **Ready to complete** filter excludes
those blocked cases until the current version is approved.

In **Terms**, request sign-off and share the one-use link privately. Reload
the case after the owner responds. A new request replaces the old one. A
pending, rejected or stale request blocks commitments. If the owner is missing,
correct the contact record before requesting approval. The check runs within
the write transaction so a blocked send cannot queue a message or create a
tenant link. Existing agreements, links and completion evidence are preserved.

The workspace rule does not encode per-property mandates. Check that a common
rule fits the portfolio and that the recorded terms cover the owner's mandate.
An approval does not establish identity, standing authority or consent to
dates omitted from the approved offer.

## What can stay manual in the first pilot

- Capturing the DLD Smart Rental Index figure (an operator types the source
  reference; Seneschal does not scrape DLD).
- Physical service of notice. The app records the method and evidence supplied.
- WhatsApp delivery. Check [channel readiness](whatsapp-readiness.md) before enabling it.
- Landlord verification and private delivery of owner sign-off links.

## Follow-ups (not blocking a one-landlord demo)

1. Decide whether mixed portfolios need owner-specific mandates or stronger identity verification.
2. Maintenance UI, WhatsApp inbound proof, and the payments/DDS rail remain
   outside this loop. WhatsApp proof intake has no implementation.

## Files

- Engine: `src/server/services/renewals.ts`, `notice.ts`, `approvals.ts`,
  `renewalNextAction.ts`, `renewalWorkspace.ts`
- UI: `src/app/(app)/renewals/`, `src/app/link/[token]/`
- Calculators: `src/server/calculators/rent.ts` (`decree_43_v1`)
- Authority primitives: `src/server/authz.ts`, `landlords.ts`, `delegateScope.ts`
- Agent book: `src/server/services/assignments.ts`, UI `/members/assignments`
