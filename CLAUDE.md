# Seneschal — working notes for coding agents

Dubai real-estate portfolio-oversight & tenancy-evidence platform.
Next.js 15 (App Router, server components) · TypeScript · Prisma 6 · PostgreSQL · Tailwind v4 · deployed on Vercel.

## Design language (the Record look — document-grade, not a marketing site, not a generic dashboard)

Seneschal is the file clerk: each tenancy is a file, a renewal is a bundle of exhibits, a gap is an empty slot you
can see. The whole product is moving to the **Record look** (design canvas "Seneschal UX Directions", decided Dec 2026).
Use the **`frontend-design`** skill (`.claude/skills/frontend-design`) when building or reshaping UI, and
check the result against the rules below before shipping.

- **The Record look** is the target for every screen: grey-green `desk` ground, white sheets, Zilla Slab titles,
  Public Sans text, IBM Plex Mono figures, one violet `seal` colour. Tokens `desk`, `sheet-line`, `rule`,
  `ink`/`ink-soft`/`ink-muted`, `seal`, `onfile`/`pending`/`gap` (+ `-tint`), `gate-open` live in `globals.css`; the
  Record fonts (`src/lib/recordFonts.ts`) and radii are scoped to the `.record` wrapper. Operator screens build from
  `src/components/record/` (`RecordScope`, `Sheet`, `SheetHeading`, `RecordButton`/`RecordLinkButton`, `RecordField` +
  `recordInputClass`, `RecordTable`/`RecordCell`, `Chip`, `Callout`, `Cite`/`CiteNotes`, `Figure`, `Lifeline`,
  `ExhibitStrip`, `EvidenceRegister`, `FolderTabs`); the bilingual link-page pieces stay in `src/app/link/[token]/parts.tsx`.
  - `seal` marks issue stamps and citation marks only. `onfile` = recorded / on file, `pending` = started, not
    finished, `gap` = missing / error.
  - **Gates** (notice deadlines) get one colour each: open = `gate-open`, which nothing else uses; met = `onfile`;
    missed = `gap`. The lifeline and exhibit bundle are pure builders (`src/server/services/lifeline.ts`,
    `exhibits.ts`) fed by the renewal workspace — no query of their own, no schema.
- **Screen order** — each step is its own PR; a screen moves whole, with its baselines, never piecemeal:
  1. Secure-link pages (`src/app/link`): done, bilingual.
  2. Tenancy and renewal pages: Horizon's tenancy lifeline on top, Record's exhibit bundle below. Done: the renewal
     case (`/renewals/[tenancyId]`) and the property file with its tenancy view (`/properties/[id]`) have moved.
  3. Home: Custody's Desk replaces the dashboard — what's mine, and who am I chasing. Done: `/dashboard` is the
     Desk, built by `buildDesk` (`src/server/services/desk.ts`, pure, over the existing scoped services). The shell
     move is its own follow-up PR.
  4. Evidence: Record's numbered register, each entry pointing to the exhibit it proves.
- **Both registers**: Public Sans for text, IBM Plex Mono for money and dates (`.figure`) — money and dates are
  **always** mono. 1px borders, small radii, **no shadows** except floating layers (menus, dialogs, toasts). No
  eyebrows, no letter-spaced uppercase labels, no pills. Page subtitles are facts (a count, a date range, a reference),
  never taglines; legal or scope notes go in a footnote, not a card. Money text goes through `formatAed`
  (`src/lib/money.ts`); dates through `formatDubaiDate` / `todayInDubai` (`src/server/calculators/dates.ts`; both
  date formatters take an `"ar"` locale). Don't hand-roll a second money or date formatter.
- **The shell** (sidebar, top bar) stays on the kit until its own PR (after the Desk) moves it; a moved screen wraps its content in
  `RecordScope`, which lays the desk under the shell's main area.
- **Operator kit — screens not yet moved.** Until its PR lands, an operator screen stays on the kit in
  `src/components/ui.tsx` (`PageHeader`, `Panel`, `StatStrip`/`Stat`, `Segmented`, `Card`, `Badge`, `Table`/`Td`,
  `Money`, `Field`, `inputClass`, `SearchForm`, `Footnote`…) and its palette: surfaces `ivory-50` / `ivory-100` /
  `white` / `line`; ink `navy-900` / `navy-700` / `navy-500` / `muted`; semantic `verde` = good · `amber` =
  in-progress/warn · `claret` = risk/danger; `gold` is the brand mark and the keyboard focus ring **only**. Status is a
  small square chip (`Badge`), filters a `Segmented` control, figures a `StatStrip`, tables 34px single-line rows in
  a `Panel`. Never mix the registers on one screen: no Record tokens on a kit screen, no kit pieces on a Record screen.
- **Link pages are bilingual** (English + Arabic by default; `?lang=en|ar` narrows). Copy lives in `src/lib/linkCopy.ts` as `{en, ar}` pairs; renewal-figure wording goes through `renderTenantOfferPositionNote` (compliance gate). Consent writes record the language shown via `localizedNoticeVersion`, so keep the English notice text verbatim. The Arabic still needs a native speaker's review.

## Engineering non-negotiables (the parts that actually have to be right)

- **Authz**: every service fn takes `AuthzContext`; gate with `require_(ctx, capability)` and filter with `scope(ctx)`. No Prisma from `src/app` (ESLint). Writers live under `src/server` (services, auth, audit, evidence, outbox, notify, admin, seed). CLIENT_VIEWER is scoped to one client — for scope-polymorphic tables use `resolveClientScopeIds` (see `listDeadlines` / `listRenewalPipeline`). Capability matrix is the single source of truth (`src/server/capabilities.ts`); update its test when you add one.
- **Seats**: invite from `/members` by seat (Office admin / Staff / Agent / Owner), never by Role enum or capability bundle. Owner seats (`LANDLORD` + OWNER contact) exist only on FIDUCIARY workspaces. Agent books are `PropertyAssignment` rows (one responsible `MANAGING_AGENT` per property); empty book is a valid login. Additive grants honor only `ORG_ADMIN`.
- **Evidence & audit are insert-only**: write via `recordEvidence` / `recordAudit` only (corrections are new events via `supersedesId`). Never write `EvidenceEvent`/`AuditEvent` directly.
- **Payments are record-keeping only** — Seneschal never holds funds. Say so in payment UI.
- **Dates are date-only, reasoned in Asia/Dubai** (UTC+4, no DST): store UTC midnight via `toUtcDateOnly`; never `new Date()`-compare contract dates. Calculators carry `{rule, version, inputs}` so every derived row cites its math (`dates.ts`, `rent.ts`).
- **Secure links**: raw token returned once; only the hash is stored; never log tokens. Public token routes live under `src/app/link/[token]`.
- **Auth**: email + password for Users (scrypt hash; hashed `Session` cookie). Invite-accept and forgot-password set the hash. Tenants stay on SecureLink — they never get a password. Never log passwords or raw reset tokens.

## Dev workflow

- Develop on the assigned feature branch → commit → **PR to `main`** → CI green → merge. Never push to `main` directly.
- Local tests need Postgres: `service postgresql start`, then run with `DATABASE_URL=postgresql://seneschal:seneschal@localhost:5432/seneschal_test`. Gates: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
- Migrations: `pnpm exec prisma migrate dev --name <name>` (prod runs `migrate deploy` in `vercel-build`).

## A caution

A design skill makes screens *look* right — which is seductive because Seneschal's risky parts are invisible: client scoping, evidence integrity, the OCR review gate, consent records. Use `frontend-design` for polish, but the **acceptance walkthrough and the integration/security suite are what tell you it works**. A pretty proof-upload page is not proof the consent record and evidence event actually wrote — confirm that.

## gstack (optional review tooling)

[gstack](https://github.com/garrytan/gstack) is an external, MIT-licensed Claude Code skill pack. We adopt only its **review-and-safety** subset here — not its full opinionated workflow, and **not** its browsing-routing rule (we keep our own browser/MCP tooling). The skills below are available **only if** gstack is installed in `~/.claude/skills/gstack` (prerequisite: Bun v1.0+, then `git clone --single-branch --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack && cd ~/.claude/skills/gstack && ./setup`). If they don't resolve, gstack isn't installed — skip them, don't guess.

- `/review` — production-bug-focused code review of a diff.
- `/codex` — second-opinion review via an alternate model.
- `/investigate` — root-cause a bug or failing test before changing code.
- `/careful` — extra-rigorous mode for high-stakes edits (use around authz, evidence/audit, and secure-link code per the non-negotiables above).
- `/freeze` — snapshot/guard known-good state before a risky change.

These complement, not replace, the Seneschal gates (`pnpm lint && pnpm typecheck && pnpm test && pnpm build`) and the integration/security suite.
