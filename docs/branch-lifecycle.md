# Keeping Git branches tidy

- Keep `main` as the deployment branch. Use one short-lived working branch per
  change set. Reuse it for follow-ups on the same open PR.
- Before merging, verify required CI and that the reviewed SHA is still the
  PR head. Do not move or remove `main` or a protected branch for cleanup.
- After verifying the merge, archive the closed working branch out of the
  active branch list. Record the merged PR and its exact head SHA. For a
  regular merge, first confirm that the branch tip is already an ancestor of
  `main`; then use GitHub's **Delete branch** on the merged PR. Its history stays
  on `main`, and the PR records the original branch reference.
- Leave branches alone if the tip changed after review, there is an open PR or
  dependency, or Git still shows commits not reachable from `main` (including
  after squash or rebase merges). Review those separately; keep a durable tag
  at the exact tip before any later removal if the history must be preserved.
- To restore a removed branch from an approved ancestor, use **Restore branch**
  on the merged PR if available, or recreate it from the documented commit SHA.

## Before a cleanup

Inspect every worktree separately. A clean branch can coexist with another
checkout containing uncommitted work. Preserve local files, ignored secrets
and database state when comparing revisions.

```bash
git worktree list
git status --short --branch
git branch -vv
git ls-remote --heads origin
git fsck --full --no-dangling
git diff --check
git diff --cached --check
```

After confirming the local `origin/main` reference matches the remote,
review `git diff --stat origin/main...HEAD` and `git diff --check origin/main...HEAD`.
A squash merge gets a new commit ID. Compare the original tip with the
actual squash commit using `git diff --exit-code <tip> <squash-commit>`.
An identical tree confirms the files match at that point. Check for later
commits, open reviews and dependencies before considering branch removal.

## Release checks

- Follow the [test instructions](../README.md#tests) from a clean checkout.
- Run `pnpm fixtures:render` and check `git diff --exit-code -- fixtures/pdf`.
  Commit intentional fixture changes with their source. Each file has fixed
  publication metadata so unchanged sources produce repeatable demo inputs.
- Run `node scripts/audit-production-deps.mjs`. All high and critical
  production findings block release. Prisma 6.19.3 requests `deepmerge-ts`
  7.1.5, affected by `GHSA-ggr8-5vv4-36mx`. The package override targets that
  exact request from `@prisma/config`. On a Prisma upgrade, check
  `pnpm why deepmerge-ts` and remove the override when the upstream dependency
  is safe. Rerun the audit, schema validation, migrations and test suite.
- Run `pnpm audit` to review the development tools as well. Commit the lockfile
  with dependency changes and verify a frozen install before release.
- Keep `.env` files, access links, test sessions, traces, storage directories
  and credentials out of commits. The tracked `.env.example` is a template.
