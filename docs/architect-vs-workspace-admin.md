# Platform administration and workspace access

## Who can see a portfolio?

The platform administrator provisions workspaces from `/admin`. The console
shows operational statistics. Platform administration grants no customer
membership, impersonation or workspace switcher. The console uses a
`PlatformAdminContext`. Portfolio services expect a scoped `AuthzContext`.

[Provisioning](../src/server/admin/provisioning.ts) creates the workspace
and invites its first `WORKSPACE_ADMIN` without setting their password.
Existing account holders sign in before accepting. A new user first sets
a password using an independent email sent to the invited address.

The licence controls provisioning and available seats. [Home routing](../src/server/auth/request.ts)
uses the role. An office administrator lands on `/members`, a landlord or
tenant member on `/portal` and other portfolio members on `/dashboard`.

## Memberships and private links

A membership connects a user to a workspace and a role. A secure link grants
a specific action to its holder without requiring an account. The same person
can use both. A forwarded link alone cannot establish the identity of its user.

| Relationship | Authority | Example |
| --- | --- | --- |
| Portfolio team | Membership and capabilities | A manager works from Desk. A managing agent sees their assigned properties. |
| Office admin | `ORG_ADMIN` | Manages access without portfolio data permissions from this role. |
| Client owner | `LANDLORD` bound to an owner contact | Reviews their units in the portal. |
| Absentee owner | `CLIENT_VIEWER` pinned to one client, plus a separate `APPROVAL` link when needed | Reads the portfolio on Desk. Reviews one proposal version through a link. |
| Tenant with a link | `TENANT_OFFER` or `PROOF_UPLOAD` scoped to the intended transaction | Responds to an offer or supplies proof without a login. |
| Tenant with a membership | `TENANT` bound to a tenant contact | Reviews their tenancy and responds to proposals issued to that contact in the portal. |

The standard invitation screen offers no tenant seat. Existing tenant
memberships are supported. The [demo seed](../src/server/seed.ts) uses a
link-only tenant, while the [browser fixtures](../e2e/fixtures/globalSetup.ts)
also exercise signed-in tenant access. See [tenant offer checks](renewal-loop.md#tenant-access-to-renewal-offers).

## Demo and audit checks

Use the [local demo accounts](../README.md#local-demo-accounts) to compare
views. The CLI uses `operator@example.com` for the gallery admin.
`SEED_ADMIN_EMAIL` applies to the optional build-time seed. The seed API
takes `adminEmail` in its request body. Avoid copying bearer links into
tickets, logs or study materials.

- [Platform plane](../tests/integration/platformPlane.test.ts) and
  [admin imports](../tests/unit/adminAllowlist.test.ts) check the separation.
- [Notification tests](../tests/integration/notifySensitive.test.ts) check
  sensitive delivery bodies. A pending outbox job can contain the live
  link until the job reaches a terminal state.
- [Seed tests](../tests/integration/seed.test.ts) verify the demo roles.
  [Portal response tests](../tests/integration/authenticatedOffer.test.ts)
  cover signed-in offer replies.

## Licences and invitations

The platform provisions two workspace licences.

| Licence | `Workspace.type` | Who the principal is | Owner invite from `/members` |
| --- | --- | --- | --- |
| **Landlord** | `OWNER` | Self-managing owner of this book. Seat-zero `WORKSPACE_ADMIN`. | **No.** They already are the owner. |
| **Fiduciary** | `FIDUCIARY` | Office principal. Seat-zero `WORKSPACE_ADMIN`. They invite staff, agents, and client owners. | **Yes** — `LANDLORD` + `subjectContactId` bound to a live `Contact(kind=OWNER)`. |

`OPERATOR` and `INTERNAL` remain **demo shells** in the seed so every historical type is reachable. They are not provisionable licences (`provisionWorkspace` refuses them).

**Seats invited by email** (never the Role enum on the members surface):

- Office admin → `ORG_ADMIN`
- Staff → `MANAGER` (FIDUCIARY is not a second invite seat)
- Agent → `MANAGING_AGENT` (empty book signs in)
- Owner → `LANDLORD` + OWNER contact — **fiduciary workspaces only**

Workspace admin is **seat-zero** (provisioning). It is not invited from `/members`. There is no custom role editor and no platform act-as.

A landlord licence does not grow a second "owner" seat: the principal runs the book. A fiduciary invites a client owner so that person lands on `/portal`, scoped to the contact they act as. Vacant sibling units of a client the office serves stay invisible to that owner until those units are recorded against their contact.
