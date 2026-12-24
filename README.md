# Seneschal

Portfolio oversight and tenancy evidence platform for Dubai real estate.

**Know what is due. Know who owns it. Keep the proof.**

Owners, fiduciaries and licensed operators keep one trusted record of
properties, leases, cheques, deadlines, documents and proof — without replacing
licensed execution or holding funds. Evidence-first, workflow-second, AI-third:
AI never writes trusted records; every extracted field passes human review.

[Setup](#setup) · [Ejari OCR](#scan-an-ejari-certificate) · [Tests](#tests) · [Deployment](#deploy-vercel) · [Documentation](#documentation-map)

## Stack

Next.js 15 (App Router) · TypeScript · Tailwind v4 · Prisma 6 + PostgreSQL ·
email + password auth (scrypt; hashed `Session` cookie) · private object storage
with signed expiring URLs · Resend email gateway (WhatsApp Meta Cloud API
adapter built, off by default) · Outbox + in-process job runner · Vitest +
Playwright.

## Setup

Use Node.js 22 LTS, pnpm v10.33.0 (pinned in [package.json](package.json)) and
PostgreSQL 16. Start PostgreSQL and create two local databases with a role
permitted to run migrations. Use a separate, disposable database for tests.
The example URL assumes a local `seneschal` role. Adjust the URL and database
owners to match your installation. The commands assume the roles `seneschal`
and `test_user` already exist and can sign in to their respective databases.

From a fresh checkout, prepare the development environment.

```bash
corepack enable
pnpm install --frozen-lockfile
cp -n .env.example .env
openssl rand -hex 32
```

Set `APP_SECRET` in `.env` to the generated value and check `DATABASE_URL`.
Create the databases if needed, using the intended local database owners.
Keep development and test credentials separate.

```bash
createdb --owner=seneschal seneschal
createdb --owner=test_user seneschal_test
pnpm db:deploy
pnpm db:seed
pnpm dev
```

Open [the local login](http://localhost:3000/login). Run `pnpm worker` in
a second terminal for queued notifications and daily jobs. The six sample PDFs
are checked in. Run `pnpm fixtures:render` after changing the
[fictional source documents](fixtures/seneschal-fixtures-documents.md).

### Local demo accounts

| Login | Starting view |
| --- | --- |
| `operator@example.com` | Workspace admin on Desk |
| `farina@example.com` | Fiduciary on Desk |
| `managing-agent@example.com` | Assigned properties on Desk |
| `absentee-owner@example.com` | Read-only client portfolio on Desk |
| `owner@example.com` | Landlord portal |
| `staff@seneschal.example` | Platform administration without workspace membership |

The development password defaults to `seneschal-dev`. The seed also prints
private, time-limited links for demo counterparties when it creates them.
Use a separate browser session to test a link. Keep the output private.

**Only run the CLI seed against disposable development data.** Rerunning
with a demo password sets that password again for matching logins and
clears their lockouts. The CLI does not read `SEED_ADMIN_EMAIL`.
See [production provisioning](#production-provisioning) before deployment.

## Auth

Users sign in with email + password. Policy is ≥10 characters (`MIN_PASSWORD_LENGTH`).
Five failed guesses lock the account for 15 minutes — even the correct password
is refused until then, and unknown emails / wrong passwords / lockouts share one
message. A workspace invitation reserves a seat. Existing
accounts sign in before accepting. A first-time user requests an independent
setup email to the invited address, sets a password via its short-lived link,
then accepts while signed in. Password resets invalidate the account's prior
sessions and unused recovery links. Internal document downloads require the same
authorized account and workspace that requested the link.
The demo tenant uses secure links without an account. Existing `TENANT`
members can also respond to issued offers in the portal. The invitation
screen does not offer a tenant seat. See [access models](docs/architect-vs-workspace-admin.md).

The console email adapter redacts reset and secure-link tokens. Use a
verified Resend sender and a controlled test inbox to check real delivery.
Keep passwords, invitations and recovery links out of logs and screenshots.

`AuthOtp` remains in the catalog unused (OTP login was removed). `Session` and
`PasswordReset` are live. `generateOtp()` in `src/server/crypto.ts` is leftover
and must not be wired back up.

## Access (as built)

Two provisionable licences (`src/lib/licences.ts`): **Landlord** (`OWNER`) and
**Fiduciary** (`FIDUCIARY`). `OPERATOR` / `INTERNAL` are demo shells in the seed;
`provisionWorkspace` refuses them. Workspace type is a licence, not a UI
layout — navigation is role-driven via `homePathFor`. The platform admin is
data-blind (no membership). Detail: `docs/architect-vs-workspace-admin.md`.

**Invite by seat**, never by Role enum or capability bundle (`src/lib/seats.ts`,
`/members`):

| Seat (UI) | Role stored | Notes |
| --- | --- | --- |
| Office admin | `ORG_ADMIN` | People/config only; cannot open a tenancy |
| Staff | `MANAGER` | Day-to-day portfolio work. `FIDUCIARY` is not a second invite seat |
| Agent | `MANAGING_AGENT` | Empty book signs in to empty lists |
| Owner | `LANDLORD` + OWNER contact | Fiduciary workspaces only |

Workspace admin is seat-zero (provisioning), not invited from `/members`. Additive
grants honor **only** `ORG_ADMIN` (`GRANT_HONORED_BUNDLES`) — data shapes come from
the base role, because a grant carries no scope.

**Agent book:** one responsible `MANAGING_AGENT` per property via
`PropertyAssignment` (`/members/assignments`). Vacant sibling units stay invisible
until assigned. An empty book is a valid login.

## Tests

**The suites clear the test database.** In a separate terminal, use a local
test-only role that owns `seneschal_test`. Replace the example credentials
below. Both URLs must match exactly, use a loopback host, and have no query
or fragment. Keep the development server and worker off this database.
Run one suite at a time.

```bash
export TEST_DATABASE_URL='postgresql://test_user:test_password@127.0.0.1:5432/seneschal_test'
export DATABASE_URL="$TEST_DATABASE_URL"
export APP_BASE_URL='http://127.0.0.1:3023'
pnpm db:deploy
pnpm lint
pnpm typecheck
node scripts/scope-audit.mjs --selftest
pnpm scope-audit
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

Vitest runs its migration setup even for `pnpm test:unit`. Use
`pnpm test:integration` for service tests alone. Playwright starts a dedicated
local server and uses synthetic data, local storage, console delivery and
mock general extraction. The Ejari spec runs real server-side OCR.
Browser traces and `e2e/.auth` can contain access credentials.

[CI](.github/workflows/ci.yml) also runs `node scripts/audit-production-deps.mjs`,
renders the fixtures, builds with `pnpm build` and runs Playwright against
`pnpm start` with Linux Chromium. Review the audit output even on a passing
run. The script allows one narrowly scoped Prisma tooling advisory until
1 February 2027. See [Git and release checks](docs/branch-lifecycle.md).

## Architecture notes

- **Authorization**: every service function takes an `AuthzContext` from
  `authz()` (`src/server/authz.ts`). No Prisma from `src/app` — an ESLint rule
  fails the build if a route imports `@/server/db` or `@prisma/client`. Writers
  live under `src/server` (services, auth, audit, evidence, outbox, notify,
  admin, seed). CLIENT_VIEWER contexts are pinned to one ClientPrincipal; persona
  roles pin `subjectContactId`; `MANAGING_AGENT` is confined to
  `delegatePropertyIds`. Capability matrix: `src/server/capabilities.ts`.
- **Calculators decide** (`src/server/calculators/dates.ts`, `rent.ts`): pure,
  versioned; every Deadline row stores `{rule, version, inputs}`. Computed for
  the Asia/Dubai calendar, stored UTC.
- **Append-only evidence**: `EvidenceEvent`, `AuditEvent`, `DocumentAccessLog`
  are insert-only — enforced in the app layer *and* by DB triggers
  (migration `insert_only_guards`). All writes go through `recordEvidence()` /
  `recordAudit()`.
- **Outbox** (`src/server/outbox`): request handlers enqueue side effects; the
  runner dispatches with retry/backoff and runs the daily jobs (late cheques,
  overdue proofs, risk re-evaluation, alert ladders).
- **Documents**: SHA-256 at ingest, verified again on every download; no public
  URLs — only HMAC-signed expiring links served by `/api/v1/files/[id]`, every
  access logged.
- **Secure links** store a token hash, expiry and use limit. The delivery
  outbox can hold the live link until the job reaches a terminal state. Purposes in the live product include
  `PROOF_UPLOAD`, `TENANT_OFFER`, and `APPROVAL`.
- **Intake**: OCR (`ExtractionJob` → review screen → confirm) and CSV both
  commit through the same `ImportBatch` machinery. Conflicts block the row, not
  the batch; commit is atomic; rollback archives via `createdRecordRefs`.
- **Risk rules**: one open flag per code per scope; raise/clear write evidence.
  **Evaluated** by `src/server/services/risk.ts`: `MISSING_EJARI`,
  `MISSING_END_DATE`, `CHEQUE_TOTAL_MISMATCH`, `NOTICE_GATE_WITHIN_30D`,
  `PROOF_OVERDUE`, `PAYMENT_LATE`, `TENANCY_OVERLAP`, plus Stage 2
  `PROPOSED_INCREASE_ABOVE_INDEX_BAND` and `RENEWAL_NOTICE_WINDOW_MISSED`.
  **Reserved** (reason strings only; no raise path yet — maintenance UI is
  schema-only): `AGENT_UNRESPONSIVE`, `INVOICE_WITHOUT_QUOTE`,
  `MAINTENANCE_DONE_WITHOUT_TENANT_CONFIRMATION`, `DOCUMENT_EXPIRED`,
  `APPROVAL_PENDING_TOO_LONG`.
- **Schema**: `prisma/schema.prisma` is the v1.0 schema with Prisma multi-line
  enums, password-auth tables (`Session` / `PasswordReset`; leftover `AuthOtp`
  unused), and Stage 2 renewal models (shipped — not deferred). Non-polymorphic
  trust refs (`Tenancy` parties, `Property` client/owner/agent, plus
  `PropertyAssignment`) are real FKs (`docs/trust-references.md`). The renewal
  loop is mapped in `docs/renewal-loop.md`.

## Operator surfaces

[Navigation](src/components/shell/nav.ts) follows the member’s permissions.
Desk, Renewals, Properties, Clients, Payments and Evidence are the main views.
**More** includes Calendar, Risk flags, Proof requests, Document vault,
Contacts, Reports and Import tenancies. Use **+ New → Onboard tenancy** or
**+ New → Property** to add records. Find assignments under **Members & access**.
See [the UX walkthrough](docs/ux-rollout.md) for role-specific tasks.

## Scan an Ejari certificate

From **New tenancy** or **Import tenancies**, open **Scan an Ejari certificate**.
Choose a clear, upright PDF (one or two pages), JPEG, PNG or WebP up to 4 MB.
A new upload is saved in the workspace vault, even if recognition fails. You
can also scan an existing workspace or property Ejari from its vault page.
The reviewer needs import management and document read/write permissions.

The application server renders PDF pages using PDFium and reads English
labels and values with bundled Tesseract data. This workflow works without
external extraction credentials and never sends the scan to an AI provider.
Arabic-only documents need manual entry. Compare suggestions with the source,
fill in blanks and correct any errors. Only **Confirm & create tenancy**
creates a tenancy. This flow cannot replace an existing tenancy.

For an image-only test, run the Playwright spec in
`e2e/navigation/ejari-scan.spec.ts`. It generates fictional scans from
pixels and checks the review and confirmation flow. The separate sample
document option below replays recorded demo data.

## Acceptance walkthrough

Use fictional records in an isolated workspace. The seed already contains
some of the same properties and tenancy references as the fixtures. Reusing
them can produce legitimate duplicate warnings.

1. **Set up a tenancy.** Use **+ New → Onboard tenancy** to choose or create
   a property, client and contacts. Check the dates, annual rent and cheque
   count before saving. Open the property’s tenancy and payment tabs.
2. **Review an import.** Use **Import tenancies** to download the CSV
   template or scan an Ejari. Check source excerpts, edit a suggestion and
   confirm the saved values. Inspect skipped rows before committing a CSV.
   For rollback, review the affected records and cancel to leave them intact.
3. **Check evidence.** Record a cheque as received, deposited and cleared.
   Review the events in Evidence and the dates in Calendar. For a proof
   request, use a fresh demo upload link or a controlled mailbox. Check
   consent and the submitted file before approval. Verify the download
   appears in the vault access log.
4. **Check reporting.** Review risk flags and notifications, then generate
   a client report. Compare its CSV and printable view with the underlying
   portfolio. See [the role walkthrough](docs/ux-rollout.md) for access checks.

For recorded samples in local development, set `EXTRACTION_PROVIDER=mock`
and `EXTRACTION_DEMO_FIXTURES=true` and restart `pnpm dev`. Under **Try
extraction with a sample document**, select an unchanged PDF from
[fixtures/pdf](fixtures/pdf). The first contract has four cheques. The
second has a 60-day notice clause and no Ejari number. This option replays
[recorded results](fixtures/recorded-extractions.json). It cannot evaluate
a new scan.

## Stage 2 renewal acceptance walkthrough

Use **Renewals → Next actions**. The case recommends the next action from
the current record. A seeded case may already have a proposal. The
[browser walkthrough](e2e/renewals/walkthrough.spec.ts) exercises a fresh case.

1. Capture the average rent, date and source. Official figures require a
   source reference. Treat the calculated band as an estimate for review.
   Open the renewal case when prompted.
2. Record notice service with a delivery reference, service document or
   signed attestation. Without evidence, service remains unconfirmed.
3. In **Terms**, add the proposed rent and payment schedule. If the workspace
   requires owner sign-off, obtain approval for the current version before
   sending. Follow [the approval rules](docs/renewal-loop.md#workspace-approval-policy)
   for changes, resends and counteroffers.
4. **Send to tenant** queues a proposal. Check delivery separately. A tenant
   can ask a question, counter or review and confirm acceptance through
   the issued link or an eligible portal account.
5. After agreement, review dates and the payment schedule, then choose
   **Create successor tenancy**. Verify the completion receipt, link to the
   predecessor, and single `RENEWAL_COMPLETED` event. See the
   [renewal map](docs/renewal-loop.md) for permissions and the evidence trail.

## Deploy (Vercel)

`pnpm vercel-build` runs the environment check, generates the Prisma client,
runs `prisma migrate deploy` and invokes the optional seed before
`next build`. `vercel.json` schedules the daily job pass at 03:00 UTC (07:00
Dubai) against `/api/v1/jobs/run`, and user-facing sends (reset, invite, proof links) flush
the outbox inline with the cron as retry backstop. `pnpm worker` remains the
local-dev runner. Production startup requires the configured environment
(`src/server/config/env.ts`, `scripts/check-deploy-env.mjs`).

| Env var | Value |
| --- | --- |
| `DATABASE_URL` | from the Neon (Vercel marketplace) integration |
| `APP_SECRET` | `openssl rand -hex 32` (≥32 chars in production) |
| `APP_BASE_URL` | `https://<your-domain>` (used in emails + secure links) |
| `EMAIL_PROVIDER` / `RESEND_API_KEY` / `EMAIL_FROM` | `resend` + your key + verified sender |
| `STORAGE_DRIVER` / blob auth | `blob`. Create a **private** Blob store (Project → Storage) and connect it to Production. Auth is `BLOB_READ_WRITE_TOKEN` (static) and/or `BLOB_STORE_ID` (OIDC; `VERCEL_OIDC_TOKEN` is runtime-only and must not be required at build) |
| `CRON_SECRET` | `openssl rand -hex 32` (auth for the cron route) |
| `SEED_API_ENABLED` | leave unset. Only set to `true` while bootstrapping via `POST /api/v1/jobs/seed`, then unset — the route is default-deny on this flag *and* `CRON_SECRET` |
| `SEED_ON_DEPLOY` / `SEED_ADMIN_EMAIL` | optional bootstrap; the email is seated as **workspace admin**, not FIDUCIARY |
| `SEED_DEMO_PASSWORD` | Leave unset in production. A value resets passwords for matching seeded users. |
| `EXTRACTION_PROVIDER` | Optional general extraction via `gemini` + `GEMINI_API_KEY` or `anthropic` + `ANTHROPIC_API_KEY`. Demo mode is disabled in normal production. Local Ejari OCR works independently. |
| `EXTRACTION_EXTERNAL_ENABLED` / `EXTRACTION_APPROVED_WORKSPACE_IDS` | External file processing is disabled by default. Enable only for an explicit comma-separated list of approved workspaces after confirming provider handling and retention. |
| `EMAIL_INTAKE_ENABLED` / `EMAIL_INTAKE_DOMAIN` / `EMAIL_INTAKE_SECRET` | Leave disabled unless a trusted mail relay verifies the provider and signs the normalized request. Use a dedicated random secret and the exact intake domain. |
| `WHATSAPP_PROVIDER` / `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_ACCESS_TOKEN` | Optional outbound. Use `meta` with a phone ID and token. Eligible messages can be sent before webhooks are configured. Missing consent, phone or configuration triggers email fallback. |
| `WHATSAPP_VERIFY_TOKEN` / `WHATSAPP_APP_SECRET` | optional webhook (GET handshake / POST HMAC). Do not gate outbound. Full channel = all five (`docs/whatsapp-readiness.md`) |

Use a reachable HTTPS origin for `APP_BASE_URL` and test delivery from that
domain. The [password reset service](src/server/auth/index.ts) has one
narrow exception in Vercel production. When the configured origin is
`https://seneschal.ae` and a reset is requested from the approved
`https://seneschal-das5.vercel.app` alias, the email uses that alias.
Other generated links still depend on the configured origin.

Keep preview databases, private storage and delivery credentials separate
from production. A preview build can still apply migrations. The Vercel
build preflight and Node runtime have different production checks. Verify
both before release.

### Production provisioning

Use the platform admin console to provision a customer workspace and invite
its first administrator. The demo seed creates sample data and multiple
accounts. Keep `SEED_ON_DEPLOY` and `SEED_API_ENABLED` off for normal operation.

For an isolated demo deployment, choose one bootstrap path.

- `SEED_ON_DEPLOY=true` runs the seed during the build. Set
  `SEED_ADMIN_EMAIL` to the intended workspace admin address.
- `POST /api/v1/jobs/seed` requires `SEED_API_ENABLED=true` and a bearer
  `CRON_SECRET`. Supply the intended `adminEmail` in the JSON body. The
  response can include a live proof link. Treat it as confidential.

Disable the option after use. In production, keep `SEED_DEMO_PASSWORD`
unset and use password recovery for the seeded administrator.

## Product boundaries

Seneschal records payments and evidence. It does not hold funds, process
payments, broker transactions or provide legal advice. Stage 2 refers to
renewals. Phase 2 refers to a possible future payments rail. Maintenance
has schema support only. Marketplace and tenant passport routes remain
[quarantined](QUARANTINE.md).

## Documentation map

| Guide | Covers |
| --- | --- |
| [Access models](docs/architect-vs-workspace-admin.md) | Licences, members, portal users, secure links and platform administration |
| [Renewal loop](docs/renewal-loop.md) | Services, owner approval, tenant responses and completion |
| [Trust references](docs/trust-references.md) | Foreign keys and scope identifiers |
| [WhatsApp readiness](docs/whatsapp-readiness.md) | Delivery and webhook configuration |
| [UX rollout](docs/ux-rollout.md) | Arch workflows, accessibility and remaining release checks |
| [Usability study](docs/ux-validation.md) | Moderator tasks, scoring and retests |
| [Git workflow](docs/branch-lifecycle.md) | Branch review and cleanup |
| [Static assets](public/README.md) | Arch logo and browser icon |
| [Quarantine](QUARANTINE.md) | Disabled marketplace and passport surfaces |
| [Engineering notes](CLAUDE.md) | Design system and implementation rules |
