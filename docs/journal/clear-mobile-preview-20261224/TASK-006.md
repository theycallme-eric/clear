# TASK-006 · Mobile isolation and comparison

Issue #931 on `v2/clear-mobile-preview-20261224/task-006-a1`. Check AC-061
through AC-063 with real sample OCR, normal and off builds and matching mobile
selection and outcomes. No account writes in the new isolation tests. No
GitHub, deployment, app or credential changes.

Added test cases first. `npm ci --no-fund --no-audit` installed 276 packages.
The PRE-001 Node executable and Chromium launch check passed under the host
lock. Existing Vitest assertions pin the e2e command and deployed ignore list.
Keep both intact and use project filtering and a comparison script that calls
the existing command. Next, implement the fixtures and run the focused cases.

## Result and handoff

The first host-locked selection failed collection on the still missing policy
module. After implementation 5/8 passed. All three sample checks flagged one
blocked script evaluation before scanning. A focused run reproduced that CSP
signal. Count network violations, including blocked remote loads, separately
from local eval refusal. The failure also revealed Playwright's automatic
error-context attachment despite the disabled recordings. Adopted the trusted
suite's private artifact fixture and explicit phone context. The focused
`--grep "@clear-p2-isolation.*AC-061"` retry passed 3/3. The first typecheck
reported two untyped callbacks crossing the JS reporter boundary. Typed both.

- Host-locked `npx playwright test --project=mobile --grep "@clear-p2-isolation" --trace=off`
  passed 8/8 without credentials. Both 390 × 844 and 320 × 568 performed a
  synthetic OCR scan through simulated protected asset access, refused a redirect,
  preserved manual input and checked the edited values. A disposable page caught
  four transient storage operations and two forbidden requests. Both production
  and run-reader-off builds checked signed-out paths, stale shell, gallery and
  manual run and lift submissions using the existing synthetic session and RPC.
- Local and inert external `npx playwright test --project=mobile --list` passed
  with the metadata reporter. A Node discovery and source-hash probe hit the
  host lock wait limit, then passed unchanged, finding 75 affected mobile cases
  across 17 files at this checkpoint on Playwright 1.63.0. The locked
  `npm run e2e -- --workers=1 '(?:^|/)clear-p2-isolation\.spec\.ts$' --grep '@clear-p2-isolation.*AC-063' --trace=off --reporter=./scripts/e2e/clear-p2-verify/reporter.mjs`
  passed 1/1 and emitted only the selection settings, identity and outcome.
- `npm run typecheck`, `./node_modules/.bin/eslint playwright.config.ts e2e/clear-p2-isolation.spec.ts e2e/support/clear-p2-isolation/*.ts`
  and `git diff --check` passed.

The controller runs `npm run e2e:compare -- /absolute/base /absolute/evidence --checkpoint`
under the shared host lock from a clean committed candidate. Prepare the clean
base at `5906bba11e711c4dc6819a592ea14e19c564c8fe`, both installs, existing
B05 references, and the approved controller-staged isolated test environment
in both roots. Use a trusted controller-owned evidence directory outside both.
The checkpoint includes 003 and 007 whenever present. Omit `--checkpoint`
at TASK-009, requiring all seven private suites. The wrapper checks external
selection equality without visiting a deployment, then runs the focused local
cases through `npm run e2e` on each revision. This includes the existing hosted
post-authentication scan and trusted lift checks. It preserves failed attempts,
rejects skips and nonzero exits, and reuses only matching baseline evidence
in the same directory. A fresh independent run needs a new directory.
Inspect `run-*/comparison.json` for the verdict, exits and assertion changes
and `discovery.json` for the local and external inventories. No existing
assertion, workflow, job protection, timeout or sample pin changed.

Live authenticated results, comparison on both committed revisions, repository
checks and independent review remain with the controller. This worker used no
backend credentials, account writes, deployed browser or physical Safari.

## Repair 1 · Match the legacy manual-only case to its build

Controller r0 passed all eight isolation cases and 7,851 Vitest cases.
The first comparison, `run-25Rdo7` on `5906bba1` and `be50dde0`, failed
on both sides (56/57 and 76/77). The hosted scheduled-run case in
`e2e/hyrox-run-manual.spec.ts` line 114 requires zero file inputs. The default
build deliberately enables a file input. Both original failures remain in the
controller evidence directory.

Added negative tests for lost, duplicated and misplaced outcomes and nonzero
exits on either target. The initial focused run failed collection on the missing
`discoverTargets` export. Added a comparison-only configuration over the real
Playwright settings of each checkout. It starts a fresh Vite process for
each target and disables private recordings, browser failure snapshots and
preserved test output. A disposable output directory is removed even on failure.
The exact legacy title runs unchanged under `--mode run-reader-off` on both
revisions. All remaining cases, including ordinary manual entry and the hosted
scanner, stay on the default build. No old test, permission, timeout, workflow,
product or sample pin changed.

Discovery of each mode must match its share of the full selection. Each
execution must match that discovery. Mode-specific commands and selected IDs
are part of baseline identity, so the original directory can be reused without
reusing the failed single-mode baseline. Inspect `comparison.json` under
`targets.base` and `targets.candidate` for both sets of IDs, statuses and
process exits. The controller command is unchanged.

- Host-locked `npx playwright test --project=mobile --grep "@clear-p2-isolation.*AC-063" --trace=off`
  passed 1/1 after implementation with real discovery in both modes.
- Host-locked `env CLEAR_P2_CONTROLLED_MODE=run-reader-off PLAYWRIGHT_NO_COPY_PROMPT=1 npm run e2e -- --config=./scripts/e2e/clear-p2-verify/mobile.config.mjs --workers=1 --trace=off --grep '@clear-p2-isolation.*AC-063' --reporter=./scripts/e2e/clear-p2-verify/reporter.mjs`
  passed 1/1 and reported the local off-mode server.
- Host-locked `npx playwright test --project=mobile --grep "@clear-p2-isolation" --trace=off`
  passed 8/8 with TASK-003 and TASK-007 present.
- `npm run typecheck`, `./node_modules/.bin/eslint e2e/clear-p2-isolation.spec.ts`,
  `node --check` on all comparison command modules and `git diff --check` passed.

No account or external changes by this worker. The controller still needs to
run both matched targets on the committed revisions with staged test access.

## Repair 2 · Preserve the synthetic calendar's original browser settings

Controller r1 passed 8/8 focused and 7,851/7,851 Vitest checks. The comparison
`run-d6npNa` on `5906bba1` and `898b1a13` passed the rollback case on both
revisions but failed overall at 56/57 and 98/99. Both failures were the same
synthetic calendar month case at `e2e/hyrox-calendar.spec.ts:148`. The
controller reported a contrast violation on `.clr-echo-text__foreground`,
3/3 failures with trace off and 3/3 passes with the original retain-on-failure
setting. [inferred] Scanning during the entry fade may explain that timing
difference. See `e2e/support/route-entry.ts`. Both earlier failed reports
remain intact.

Added coverage first for the exact read-only synthetic case, the hosted
calendar's separate selection, capture settings and a failed calendar exit.
The test initially failed to import the missing calendar identifier.
The dedicated `synthetic-calendar` target now uses the actual default Vite
build and inherits the project's capture settings. Both config and CLI
constrain this worker to that one exact case. Output remains disposable and
only normalized metadata is reported. Reader, account, hosted, rollback and
new checks keep trace, screenshot and video off. Capture mode participates
in the comparison and cache identity. No changes to the calendar spec,
assertions, axe, timeouts, app, credentials, deployment or external systems.

Host-locked `npx playwright test --project=mobile --grep "@clear-p2-isolation.*AC-063" --trace=off`
passed 1/1 with all three real selections. Host-locked
`npx playwright test --project=mobile --grep "@clear-p2-isolation" --trace=off`
passed 8/8. `npm run typecheck`, `./node_modules/.bin/eslint e2e/clear-p2-isolation.spec.ts`,
`node --check` on the command and each helper module, and `git diff --check` passed.
The unchanged controller command still needs to run the actual calendar,
rollback and default selections on the pinned revisions.
