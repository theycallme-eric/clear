# TASK-002 · Isolated summary validation · #852

Branch `v2/clear-hyrox-phone-20261223/task-002-a1`, base `896ea27fd47b0e743aded479c62791b1155c4853`. Preserve legacy activity reads and corrections while accepting run cadence and strength average HR independently at both boundaries (AC-003, AC-004).

## Baseline

- Added independent app and RPC tests. Each synthetic actual has title TASK-002, date 2026-12-01 and exactly one observation, run cadenceSpm 172 or strength hr 138.
- `npm ci` succeeded (262 packages, 22 existing audit findings). Before changing validation, `npm test -- hyrox-summary-boundary.test.ts` failed both tests independently. Zod returned unrecognized key cadenceSpm and Running observations require a run for strength HR.
- `git apply --check` passed for the standing-policy fixture rehearsal. The patch lacks a real owner policy-version change, which the standing probe will also verify.
- Next step is controller confirmation of both RPC failures on the unmodified target. No worker backend or GitHub activity.

## Changes and evidence

- Before implementation, the controller ran `npx playwright test e2e/rls.spec.ts --project=mobile --grep @hx-summary-alone` against the pinned test backend on the integration base. Both independent record RPCs failed across retries with HTTP 400, SQLSTATE 22023, Invalid actual activity. The controller confirmed cleanup.
- Migration `20261223000036_hyrox_summary.sql` extracts run cadence and strength HR before the existing legacy guard validates the remaining JSON. The nullable `summary_extension` uses the activity's existing owner, RLS, transaction and revision. Existing rows need no rewrite. The mutation receipt retains the original request. Reverting the client can leave the additive schema in place without losing data.
- In `src/state/schemas.ts`, strict positive safe integer and modality checks guard the new metrics. The row parser validates and merges the extension. Legacy corrections omit it and keep the existing value. Extension-aware corrections set `actual.summaryVersion` to 2 to explicitly replace the summary, including clearing a missing extended metric. TASK-011 can add movement projection alongside this field, and TASK-012 can opt in to replacement for full-summary edits. The existing read-only pace calculation stays unchanged.
- Applied the checked fixture patch and added an owner policy-version update with readback. The standing matrix now requires both positive controls, including training_contexts. Existing lifecycle and matrix tests already follow the seeded registry, including reset, and the V4 integration positive control is unchanged.
- Updated generated types and the generated-types migration list. Four other exact migration inventories also ended at 35. Per controller confirmation, appended only the new filename to each in `src/data/v4-fallback-set.test.ts`, `src/data/v4-program-resolution.test.ts`, `src/test/goal-focus-journeys.test.tsx` and `src/test/generation-persistence.test.ts`. The fallback test's sorted function list also gains `extract_hyrox_summary`. All prior expectations remain. TASK-011 and TASK-013 should repeat these inventory additions for their ordered versions 37 and 38.
- The focused RPC tests now include fresh sign-in, owner isolation, anonymous denial, replay, legacy read/write, stale revision, invalid modalities and numeric values, missing pairs, explicit replacement and clearing, with owned-user cleanup in finally.

## Worker checks

- `npm run gen:types` regenerated database.types.ts. `npm run gen:types -- --check` passed.
- `npm test -- hyrox-summary-boundary.test.ts` passed 7/7 after implementation. `npm test -- e2e-lifecycle.test.ts rls-standing-matrix.test.ts generated-types.test.ts hyrox-activity.test.ts` passed 45/45.
- `npm run typecheck` passed. `npm run lint` exited 0 with 172 warnings and no errors.
- `npm test -- v4-fallback-set.test.ts v4-program-resolution.test.ts goal-focus-journeys.test.tsx generation-persistence.test.ts hyrox-summary-boundary.test.ts` passed 153/153 after inventory reconciliation.
- `npm test -- --project=unit --maxWorkers=4` began before source inventories were reconciled and reported 7,259 passes and two failures. Both byte-equality tests detected missing migration 36 in generated source lists. Offline `npm run gr:matrix` and `npm run gr:dispositions` added the single migration filename to each of `docs/process/generation-reliability/legal-state-matrix.json` and `docs/process/generation-reliability/configuration-dispositions.json`. No classifications changed. Repeat these generator steps for 37 and 38.
- `npm run gr:matrix -- --check`, `npm run gr:dispositions -- --check` and `git diff --check` passed. `npm test -- legal-state-matrix.test.ts configuration-dispositions.test.ts hyrox-summary-boundary.test.ts` passed 74/74, including both previously failing checks.

## Verification boundary and next action

No worker service calls, schema application, GitHub changes or deployments. Controller owns migration review, test-only application and version parity, rerun of the two isolated summary cases and the entire standing suite including training_contexts owner read and write, cleanup, V4 integration proof, full candidate checks and integration. The worker's offline results alone do not establish hosted acceptance.
