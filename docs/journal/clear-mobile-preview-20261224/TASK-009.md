# TASK-009 · Mixed history and pinned mobile verification

2026-12-24 · #934 on `v2/clear-mobile-preview-20261224/task-009-a1`,
starting at `8e312cba`. Prove independent sample reset and trusted history at
both phone sizes. Reconcile earlier evidence and document the verification
procedure, ownership and rollback for AC-091 through AC-093.

Installed 276 packages with `npm ci --no-audit --no-fund`. The locked PRE-001
probe verified executable Vite and Playwright and launched Chromium. Added
the mixed-history tests first. The standard `visit` is bound to the primary
page. Use it for trusted screens and a task-local second-phone visit fixture
for the separate sample with full axe checks and no raw reports. No shared
fixture edits. No external changes or credentials used by this worker.

## Result

Added `e2e/clear-p2-coexistence.spec.ts` and its sole-use
`e2e/support/clear-p2-coexistence.ts`. Compare exact authenticated run and
lift heads, peer isolation, Previous workouts and weekly run credit before
sample changes, after checkoff and two edits, and after reset. Confirm Day
still reflects the linked run. Report only a count for the peer and equality
for the owner. No old test, look or wording assertion changed.

Updated [PROJECT_MAP](../../../PROJECT_MAP.md#mobile-preview-and-regression)
and [the E2E guide](../../../e2e/README.md#pinned-mobile-verification).
Inspected normalized checkpoint `run-o1cSI8` and both earlier failures.
[Results by target](../../../e2e/README.md#comparison-evidence) apply only
to those revisions. The base-to-input diff leaves startup and shared routing
unchanged. The shared provisioner retains hx25, hx32, hx33, hx34 and its
earlier identifiers.

- Locked `npx playwright test --project=mobile --grep "@clear-p2-coexistence" --trace=off`
  first failed collection on the missing second-phone helper. Implemented it
  with the existing trusted and sample fixtures. Both subsequent runs selected
  two cases and skipped both without staged credentials. Zero live passes.
- `npm run typecheck` and
  `./node_modules/.bin/eslint e2e/clear-p2-coexistence.spec.ts e2e/support/clear-p2-coexistence.ts`
  passed twice. `git diff --check`, local link and intake column checks passed.

Next the controller must verify the committed candidate with the approved
isolated service, run the final pinned comparison and record independent
review at the matching SHA. Neither discovery nor the checkpoint proves
coexistence. Physical Safari privacy and keyboard checks remain separate
and pending. No deployment, release or scanner authorization.
