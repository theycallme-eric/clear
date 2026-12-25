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
