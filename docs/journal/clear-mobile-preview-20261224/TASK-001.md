# TASK-001 · Deterministic mobile scenarios

## Scope and first checkpoint

Issue #926 on `v2/clear-mobile-preview-20261224/task-001-a1` covers AC-011 and AC-012.
Provide repeatable, isolated test data for phone review and trusted automation.
Added focused Vitest cases before implementation for history, linked and corrected runs,
mixed lift units, retry identity, fixed dates, namespaces and mutation isolation.
`npm ci --no-fund --no-audit` installed 276 packages successfully.
No external changes. Next, run the selection and implement the shared factory.

## Result

The initial `npm test -- clear-p2-scenarios` failed during collection because the
test-first import had no implementation yet. Zero tests ran. Added
`e2e/support/clear-p2-scenarios.ts` with only type imports. The factory supplies
empty, populated and linked activity lists, the sample run metrics, a corrected
past run, independent catalog lift rows and two isolated copies of one linked
request for a 503 followed by a successful retry. No production files changed.

`npm test -- clear-p2-scenarios` passed 5/5 cases in one file. After strengthening
the date, owner namespace and independent unit assertions in
`src/test/clear-p2-scenarios.test.ts`, the same command passed 5/5 again with no skips.

The sample uses 2026-12-24 UTC. Trusted setup supplies its own synthetic owner
and UTC activation day, since migration 034 checks that day on insert. A distinct
12-digit lowercase hex namespace separates each concurrent consumer's keys.
It defaults to the owner's UUID suffix when supplied.

No open findings or external changes. The controller runs independent full checks
and review next. No browser, device, authenticated or deployment checks ran here.
