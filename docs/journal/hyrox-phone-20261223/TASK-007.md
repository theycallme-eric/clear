# TASK-007 · #857 · Fixed 5 × 5 primary barbell lift

Branch `v2/clear-hyrox-phone-20261223/task-007-a1` at `896ea27fd`. Resolve the primary working lift in all 27 written strength prescriptions while preserving source recipes, caps on other movements and saved versions. No external service changes.

## Inspection

Node v24.12.0 and npm 11.6.2 available. `npm ci` succeeded (262 packages installed, 22 audit findings reported, no dependency edits). Day and Library read assignedWorkout. Saved activities use performedWorkout. Changing strengthRevision would invalidate existing prepared plans. Keep that import revision and distinguish new effective prescriptions separately. Next, exercise both versions and estimate the independent time budget.

## Implementation and verification

Added `src/test/hyrox-target.test.ts` and updated `hyrox-assignment.test.tsx` and `hyrox-recipes.test.ts` first. Retained position checks on original bench prescriptions, archive hashes and saved caps. First `npm test -- hyrox-target.test.ts` could not create the sandboxed Vite cache. Retrying with worktree access yielded 29/29 expected failures against the original revision, targets and timing. Updated only `src/state/hyrox/recipes.ts` in product code. Apply 5 × 5 after dose overrides to the cloned first main slot in the reviewed bench set. Each of the 27 cases compares the whole prescription to its source without a cap and with caps 1, 2 and 3. No edits to recipe files, preparation, other exercise targets, activities or storage. No UI wording tests removed.

- `npm test -- hyrox-target.test.ts` passed 29/29.
- `npm test -- hyrox-recipes.test.ts hyrox-assignment.test.tsx` passed 44/44.
- `npm run typecheck` passed. `npm run lint` passed with 172 warnings and zero errors. `git diff --check` passed.

[inferred] At 30 seconds setup per movement and 2 seconds per rep, counting both sides, timed holds, preparation, cooldown and rest between sets, required work fits all 27 estimates at the low ends of written ranges. High ends exceed the 30-minute full-body estimate by 60, 92 and 160 seconds for A, B and C respectively. Optional practice excluded. No physical rehearsal or guarantee of fit. Keep the source time policy and needed rest intact.

## Handoff

`strengthRevision` stays the prepared-plan source. `assignedWorkout` returns `effectiveStrengthRevision` (`draft-2026-12-21-bench-5x5`) in contentRevision. `performedWorkout` accepts that revision for new work and the three original revisions for historical prescriptions. No suggestion writes actuals. The pure tests do not exercise a database.

Controller to run full verification. TASK-008 should use the effective prescription for unsaved detail views (Workout currently defaults to the source). New completion/log integration must retain the effective version separately from plan identity and use it when reopening. The current activity writer copies plan.contentRevision, so that field alone cannot distinguish new checkoffs from earlier ones. Keep earlier records untouched. UI and persistence were outside this resolver assignment.
