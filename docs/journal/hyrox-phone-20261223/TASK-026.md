# TASK-026 · #876 · Account training read model

Branch `v2/clear-hyrox-phone-20261223/task-026-a1`, base `c44b6749`. Provide complete current-owner training records, separate scheduled occurrence credit, performed dates and shared invalidation for AC-050 and AC-051. This task provides the foundation for downstream screens.

- Confirmed current paths through activity-store, EditSlot, CLEAR History pages, CLEAR finish invalidation and the existing streak and rest policy. The task-owned note satisfies the daily journal rule for this body.
- `npm ci` installed 262 packages with 22 audit findings. Named tests first, then the projection and authenticated reader. No hosted operations by the worker.

## Implementation and assumptions

- `src/app/hyrox/training-read.ts` supplies `useTrainingRead(owner, { now, timeZone, marks })` over the signed-in owner’s complete History and activity pages. Consumers pass the relevant CLEAR clock and existing rest-day index. No projection appears until both sources succeed. Retry starts over. The last observer releases private rows. History adds an ID tie-break for stable paging.
- `src/state/hyrox/training.ts` projects full source rows with keys and original detail targets, current HYROX activities, scheduled credits by track and component, unique trained days and streak. A linked row keeps its scheduled date for credit and its actual date for performance. An independent entry gets no occurrence. Use the track and required flag when tallying the current plan. Existing CLEAR partial workouts count for Home, while streak uses eligible completions. The same calendar walk and rest-day policy apply to merged dates.
- [inferred] The schema has no passive-note flag. Treat unlinked Other without elapsed time or loads as passive. Explicit checkoffs and named workout modalities need no metrics. Keep HYROX civil dates literal, using the supplied zone for today and CLEAR completion or start timestamps.
- `activity-store.ts` and Edit Day invalidate account History and streak keys on mutation, including ambiguous outcomes. All weeks, trends and previous entries derive from one owner History subkey, also invalidated by CLEAR Finish. Existing observers share last-reader cleanup. Wiring the downstream views belongs to their assigned tasks.

## Verification and next action

- Wrote `src/test/hyrox-training-read.test.ts` first. Initial `npm test -- hyrox-training-read.test.ts` failed collection on the missing reader. After implementation 11/11 passed. Two added recovery cases exposed one failure in 13. A mounted read invalidated mid-page stayed loading because the cache published the identical loading object. `src/state/query.ts` now publishes a fresh snapshot on invalidation. The generation check still rejects obsolete responses.
- Initial `npm run typecheck` found an overly broad test request type. Excluded plan edits from the saveActivity test requests. Initial `npm run lint` exited 0 with output suppressed. Final `npm test -- hyrox-training-read.test.ts` passed 13/13 with zero skips. `npm run typecheck` passed. `npm run lint` exited 0 with 0 errors and 172 warnings. `git diff --check` passed.
- The named suite uses synthetic owner and peer identities with mocked transport and the actual typed readers. It covers 251 rows per source, failed later pages, sign-out and owner switches, linked checkoff, correction, void, restore, replay, DST and year edges. It cannot establish hosted RLS or persistence. No credential, backend, deployment or GitHub operations. Next action is independent controller verification including the full suite, build and isolated account evidence.

## Round 1 · AC-050 repair on bcfafc04

- Review 4d8b7fb69f0f found that the earlier passive-note rule dropped a named outside workout saved with blank optional fields. The actual outside form defaults to Other, requires a title and accepts empty observations. The current Other schema permits elapsed time and exercise loads as measurements.
- Added a regression through the outside form parser before changing eligibility. `npm test -- hyrox-training-read.test.ts` initially passed 13 of 14 and failed because Swimming disappeared. Corrected the earlier inference in `src/state/hyrox/training.ts`. [inferred] Only unlinked Other with a note and neither time nor recorded loads is passive. A named workout saved with empty observations counts once. A note beside a time or load still counts. Existing placeholder, future and void exclusions and explicit checkoffs are unchanged.
- `npm test -- hyrox-training-read.test.ts` passed 14/14 with no skips after the correction. The paired cases verify activities, merged entries, replay, trained dates, streak and absence of plan credit.
- `npm run typecheck` and `git diff --check` passed. `npm run lint` exited 0 with 0 errors and 172 warnings. No hosted operations or GitHub changes. Next action is controller verification and independent review of this repair. Full suite, build and hosted evidence remain with the controller.
