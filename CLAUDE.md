# Seneschal — working notes for coding agents

Dubai real-estate portfolio-oversight & tenancy-evidence platform.
Next.js 15 (App Router, server components) · TypeScript · Prisma 6 · PostgreSQL · Tailwind v4 · deployed on Vercel.

## Arch and Record components

The authenticated workspace and portal use the Arch shell. The navy rail,
brass accents, white sheets and cool grey page background come from
`.arch-shell` in `src/app/globals.css`. Use [the Arch logo](public/README.md)
and [workflow guide](docs/ux-rollout.md). Keep the public bilingual link
pages on their own Record palette.

Use the **`frontend-design`** skill (`.claude/skills/frontend-design`) when
building or reshaping UI. Check the result against these rules before shipping.

- **Shared components.** Build from `src/components/record/`. Use `RecordScope`
  for page styling, `WorkspaceHeader` for the page title, the shared field,
  button and table components for tasks, and the existing evidence register,
  lifeline and exhibit strip for renewal records. Keep legacy kit components
  on their existing surfaces. Update affected visual baselines with the change.
- **Type and layout.** Use Zilla Slab headings, Public Sans body text, IBM
  Plex Sans Arabic for Arabic and IBM Plex Mono (`.figure`) for amounts and
  dates. Use thin borders, small radii and shadows only for floating layers.
  Keep headings and supporting copy factual. Format amounts with `formatAed`
  and dates with `formatDubaiDate`, using the appropriate locale.
- **Meaning.** Reserve `seal` for stamps and citations. `onfile` means recorded,
  `pending` means started and `gap` means missing or in error. Use `gate-open`
  only for an open notice deadline. Include the status in text.
- **Link pages are bilingual** (English + Arabic by default; `?lang=en|ar` narrows). Copy lives in `src/lib/linkCopy.ts` as `{en, ar}` pairs; renewal-figure wording goes through `renderTenantOfferPositionNote` (compliance gate). Consent writes record the language shown via `localizedNoticeVersion`, so keep the English notice text verbatim. The Arabic still needs a native speaker's review.

## Engineering non-negotiables (the parts that actually have to be right)

- **Authz**: every service fn takes `AuthzContext`; gate with `require_(ctx, capability)` and filter with `scope(ctx)`. No Prisma from `src/app` (ESLint). Writers live under `src/server` (services, auth, audit, evidence, outbox, notify, admin, seed). CLIENT_VIEWER is scoped to one client — for scope-polymorphic tables use `resolveClientScopeIds` (see `listDeadlines` / `listRenewalPipeline`). Capability matrix is the single source of truth (`src/server/capabilities.ts`); update its test when you add one.
- **Seats**: invite from `/members` by seat (Office admin / Staff / Agent / Owner), never by Role enum or capability bundle. Owner seats (`LANDLORD` + OWNER contact) exist only on FIDUCIARY workspaces. Agent books are `PropertyAssignment` rows (one responsible `MANAGING_AGENT` per property); empty book is a valid login. Additive grants honor only `ORG_ADMIN`.
- **Evidence & audit are insert-only**: write via `recordEvidence` / `recordAudit` only (corrections are new events via `supersedesId`). Never write `EvidenceEvent`/`AuditEvent` directly.
- **Payments are record-keeping only** — Seneschal never holds funds. Say so in payment UI.
- **Dates are date-only, reasoned in Asia/Dubai** (UTC+4, no DST): store UTC midnight via `toUtcDateOnly`; never `new Date()`-compare contract dates. Calculators carry `{rule, version, inputs}` so every derived row cites its math (`dates.ts`, `rent.ts`).
- **Secure links**: store the token hash on the link record. Treat pending outbox bodies as sensitive and keep bearer credentials out of logs. Public token routes live under `src/app/link/[token]`.
- **Auth**: email + password for Users (scrypt hash; hashed `Session` cookie). Invitation acceptance requires sign-in. New users set their password through a separate setup email. Demo tenants use secure links. Existing tenant members can use the portal. Never log passwords or raw reset tokens.

## Dev workflow

- Develop on the assigned feature branch → commit → **PR to `main`** → CI green → merge. Never push to `main` directly.
- Follow the [local test setup](README.md#tests). Use a dedicated loopback `seneschal_test` database. The suites truncate its contents. Run the scope audit and its self-test alongside lint, type checks, Vitest, build and Playwright.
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
