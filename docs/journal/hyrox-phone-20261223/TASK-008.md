# TASK-008 · #858 · Day prescription and duration

Branch `v2/clear-hyrox-phone-20261223/task-008-a1`, base `1721fffab`. Bind Day and inline Workouts to one effective primary target and a single working-set total. Switch durations with C and reopen completed prescriptions without changing earlier activity. This task-owned entry satisfies the journal requirement.

The base validates the plan source and copies it into planned.contentRevision. The current RPC cannot use that field for the effective revision. Controller confirmed integration of TASK-011 must precede TASK-008. Use its actual.recipe metadata alongside the unchanged planned snapshot. No schema, service or GitHub changes by this worker. Node v24.12.0, npm 11.6.2. `npm ci` installed 262 packages and reported 22 audit findings. Next, extend the assignment journey and verify against the integrated contract.

## Work and initial checks

Wrote the mobile assertions first. Day uses the shared SegmentedChoice for two or three authored options, retaining the single practice choice. Selection moves C’s fill and check after the saved heads reload in place. Reduced motion settles immediately. Failed edits preserve the displayed recipe and retry request. Keyboard focus returns to the selected button or recovery action. WrittenWorkout totals only the required rows in its existing single pass. The unsaved detail uses the effective revision. Day and linked detail share saved recipe resolution, with the original planned dose, ID and minutes checked. New strength checkoff includes only recipe metadata and empty observations. Restore still uses the existing record.

Affected expectations for UAT, with historical checks retained:

- hyrox-assignment.spec.ts now uses short duration buttons, checks 5 × 5 on live 1/2/3-cap examples and exercises the hosted checkbox instead of seeding a legacy record. Added Upper C on Day and inline Workouts, keyboard focus, touch, short phone, insets, larger text, reduced motion, totals and new versus previous snapshots.
- hyrox-library.spec.ts uses the effective revision and first target for all 27 inline recipes, checking the other rows against the original files plus the total.
- hyrox-completion.spec.ts and hyrox-connected.spec.ts scope the 45 minute and 60/30 minute controls respectively to the Upper push duration group.
- hyrox-history.spec.ts changes the unsaved detail version and 3 × 5 expectation only. No stored version expectations changed.

Initial verification before TASK-011 integration:

- Every browser command uses `node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock --`. `node_modules/.bin/playwright test --project=mobile hyrox-assignment.spec.ts --grep 'Upper C'` failed before the control was available to the test because local Vite lacked public client configuration. Subsequent local runs use the repository CRT harness’s synthetic invalid origin and public placeholder via process variables. No service or credential access.
- `node_modules/.bin/playwright test --project=mobile hyrox-assignment.spec.ts --grep-invert 'checkoff locks|hosted owner'` passed 7/8. The global accessibility stylesheet uses 0.01 ms, so checking the exact string 0s failed. Matched the global maximum and corrected the inset injection to target the actual shell content. `--grep 'Upper C'` then passed 1/1.
- `npm run typecheck` passed before adding the TASK-011 call sites. `git diff --check` passed.
- [inferred] Independently calculated the required time range in Python from recipes-bench.json for all 27 variants, uncapped and with caps 1, 2 and 3. Counted setup at 30 s per movement, 2 s per rep or the written timed holds, both sides, full inter-set rests, preparation and cooldown. Excluded optional practice. All 108 low estimates fit with at least 256 s spare. At high estimates 30-minute full-body A/B/C run over by 60/92/160 s respectively except under cap 1. No physical rehearsal or guarantee of fit.

## Integration handoff

After TASK-011 lands, verify the merged actual.recipe and strength_extension shapes, typecheck, run the complete local mobile assignment suite, and hand off to the controller for the hosted owner/peer case and full checks. Do not treat the pre-integration checks as hosted evidence.

## Pre-integration checkpoint on 1721fffab

- `npm run lint -- --quiet` passed, as did `git diff --check`. Final pre-integration `npm run typecheck` reported two TS2339 errors, both for the missing TASK-011 recipe property (assignment.ts and hyrox-assignment.spec.ts).
- Locked `node_modules/.bin/playwright test --project=mobile hyrox-assignment.spec.ts` with the synthetic public placeholders passed 8, failed 1 and skipped the hosted case. The checkoff test hit a Vite syntax error before the heading mounted. An unchanged isolated rerun with `--grep 'checkoff locks'` mounted successfully and failed on the unchecked box. The current strict save schema rejects the new recipe, as expected before integration. Recheck both failures after integration.
- Worktree remains on 1721fffab. The controller must integrate TASK-011 before resuming. Completion and hosted verification are pending. No checks weakened, no sibling checks rerun.

## Resumed on 6563a6d50

The controller fast-forwarded the worktree to include TASK-011. Confirmed the merged schema and 037 contract. The checkoff now takes plannedMinutes from the validated 30/45/60 choice used to resolve the workout and retains the effective ID and revision alongside empty observations. The pre-integration missing-property errors and rejected checkoff are resolved. The earlier Vite startup error did not recur.

- `node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock -- env VITE_SUPABASE_URL=https://synthetic-crt-field.supabase.invalid VITE_SUPABASE_ANON_KEY=synthetic-crt-field-public-placeholder node_modules/.bin/playwright test --project=mobile hyrox-assignment.spec.ts` passed all 9 local tests in 18.4 s, zero failures. One hosted owner/peer test skipped without the controller backend. This includes checkoff, before/after reload, original capped bench and barbell snapshots, effective Day and linked detail, and Upper C at all three durations.
- `npm run typecheck` passed. `npm run lint` exited 0 with 172 warnings and zero errors. `git diff --check` passed.
- No service access, schema changes, commits or merges by the worker. Next action for the controller is the full candidate gate including the isolated hosted test with no skips. Phone visual acceptance and physical duration rehearsal remain unverified.
