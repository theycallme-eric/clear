# TASK-009 · #815 · Schedule activation

Implement AC-023, AC-024 and JOURNEY-009 on the authenticated mobile Setup and Plan routes.
Read the approved brief and handoffs. The controller added the Lifecycle summary and
LifecycleSettings slot to the lane in activation-summary.json. Use the existing schedule
parser and track adapter. The reference has no public hybrid catalog. The controller
specified the initial v1 identifiers and dose bounds for later authored exports.
`npm ci --offline --no-audit --no-fund` installed 262 packages. No hosted changes.
Next add focused tests first, then connect the controls and verify the phone flow.
## Initial integration

Added mobile and catalog checks before implementation. `npm test -- src/test/hyrox-activation.test.tsx`
passed the unknown-ID case and failed all three supported identifiers against the empty catalog.
Wired both directions through access.ts. Replaced the Setup placeholder with a device chooser,
local review, confirmation and authenticated insert. Lifecycle now renders the saved goal, start,
countdown and count. Its settings slot remains separate for TASK-010. No prior tests changed.
Changed-file ESLint and `npm run typecheck` exited 0. The focused unit rerun passed 4/4.
Host-locked `CI=true npm run e2e -- --grep @hx-activation --grep-invert hosted --project=mobile --retries=0`
with inert public config passed all four local cases in 18.5s. No backend access.
Next refine early conflict detection, strengthen the authenticated client proof and document the exporter.
## Verification handoff

A stale empty account cache could allow review of a file after another client activated
a track. Added a test first and rechecked owner state at review as well as on save.
The authenticated test provisions two synthetic identities, checks the persisted row
and denial to the other account, then reopens the plan on a second isolated mobile
context with a fresh session. The second-phone fixture pairs launch with an axe scan.

- V2 with-lock, CI=true with inert process-only public config,
  `npm run e2e -- --grep @hx-activation --grep-invert hosted --project=mobile --retries=0`
  passed all 5 local cases in 17.7s. Included touch, keyboard, Clear, Mono, phone
  and narrow phone, reduced motion, error recovery and signed-out guard.
- `npm run typecheck`, changed-file ESLint and `git diff --check` passed.
  ESLint targeted Setup, ActivationReview, ActivationSummary, Lifecycle,
  LifecycleSettings, activation, access, practice and both activation test files
  plus the second-phone fixture.
- The worker performed no service or GitHub actions. Hosted verification, full
  repository checks, independent review and delivery remain with the controller.

For TASK-010, keep ActivationSummary in Lifecycle and use LifecycleSettings with
Workspace for existing tracks. All consumers should use the trusted catalog in
access.ts. See the [export contract](../../../src/state/hyrox/README.md) for the
initial hybrid vocabulary and conservative away-day restriction. The caps are
validation limits. No personal training schedule, movement fallback or duration
was inferred. UAT should check the native picker, time zone, long review and
start confirmation on a phone.

## Repair round 1

Review 33ecadaa09b6 found that AC-023 failed even though the initial controller
checks passed. A generic error masked blank goals, unsupported fields and empty
day lists. Reading free-form error text also mistook an unknown key containing
“anchor” for a scheduling problem. Added regression tests first. The initial
`npm test -- src/test/hyrox-activation.test.tsx` failed all 10 new cases and
passed all four original cases.

Setup now uses the first structured issue code and path to give a correction
with fixed labels and numeric positions. It does not display imported keys,
values or raw errors. The existing schema and parser are unchanged. Strengthened
the mobile version and date assertions, tested invalid file shapes, confirmed
no write after each failure and reselected a valid file through the picker.

- `npm test -- src/test/hyrox-activation.test.tsx` passed 14/14.
- V2 with-lock and inert process-only public config, `CI=true npm run e2e -- --grep '@hx-activation rejects bad files' --project=mobile --retries=0` passed 1/1 in 6.6s.
- `npm run typecheck`, `node_modules/.bin/eslint src/app/hyrox/activation.ts src/test/hyrox-activation.test.tsx e2e/hyrox-activation.spec.ts` and `git diff --check` exited 0.

No hosted access or external changes. Next the controller verifies the repaired
candidate and requests independent review.

## Repair round 2

Review 93c6b0e71d62 reproduced misleading session guidance for an invalid original
date, blank title, optional flag and instruction. The first repair stopped at the
session position. Some schema issues point directly to the field and others
return separate issues for each possible session type.

Added regression checks first. `npm test -- src/test/hyrox-activation.test.tsx`
initially failed 40/55. The valid mixed schedule and earlier checks passed.
The new activation-issues.ts uses the branch with no kind or sessionKind
mismatch, independent of union order. Known labels and numeric positions
locate the correction without displaying unknown keys, input or raw messages.
The schema, accepted files and persistence code are unchanged.

The same focused unit run passed 55/55, covering every session family, common
fields, display, dose overrides, date lists, anchors, shared and away flags.
`npm run typecheck`, `node_modules/.bin/eslint src/app/hyrox/activation*.ts src/test/hyrox-activation.test.tsx e2e/hyrox-activation.spec.ts`
and `git diff --check` exited 0.

The first V2 host lock wait timed out before launching Playwright. The unchanged
retry under the lock with inert public config, `CI=true npm run e2e -- --grep '@hx-activation rejects bad files' --project=mobile --retries=0`,
passed 1/1 in 7.1s. It exercised all four reported cases on a narrow phone,
checked privacy and no writes, and selected a valid file after rejection.
No hosted activity or external changes. Next the controller verifies and
independently reviews the repair.
