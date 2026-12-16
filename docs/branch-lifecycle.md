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
