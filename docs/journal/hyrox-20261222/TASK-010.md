# TASK-010 · #816 · Manage track lifecycle

Implement AC-025 and AC-026 on the guarded mobile overview and settings routes.
Read the worker brief, task notes and current persistence contracts. Controller
approved lifecycle-projection.json for the track date and unplanned calendar
representation. The 034 guard retains original occurrence IDs and dates, so
anchor edits mark and unmark authored session dates without moving workouts.
No hosted or external changes. `npm ci --offline --no-audit --no-fund` installed
262 packages. Next write tests, then implement and verify the saved lifecycle.

## Implementation

Added lifecycle tests first. The first unit run stopped at collection because
settingsDraft did not exist. Used lifecycle-plan.ts to avoid the similarly
named Lifecycle.tsx on case-insensitive filesystems. Added review, cancellation,
authenticated compare-and-swap saves, separate pause and resume, active date
refresh on midnight and foreground, and existing-record date and note corrections
in inactive settings. Correction keeps the same mutation on retry. No gallery,
backend or prior test changes. The export README records that explicit empty
availability plus no components is reserved for post-activation gaps. Import
normalizes ordinary authored rest before saving.

`npm test -- src/test/hyrox-lifecycle.test.tsx` passed 14 tests. The initial
typecheck found TS2322 for heterogeneous fixture arrays in a flatMap.
Switched to map plus flat retaining comparison of full ordered component data.
Changed-file ESLint and git diff --check passed. V2 host-locked
`CI=true npm run e2e -- --grep @hx-lifecycle --grep-invert hosted --project=mobile --retries=0`
with inert public config passed all four local cases in 17.7 seconds. Added
a fifth isolated pause/resume test for local proof alongside the hosted case.
Next rerun worker checks and hand off hosted verification to the controller.

## Verification handoff

The fifth local case verified pause/resume PATCH bodies and unchanged activity
credit across reloads. The same mobile command passed 5/5 in 18.6 seconds.
A further goal-only regression exposed reordering of a prepared file's saved
anchors, failing 1/15 tests. Updating existing anchors by occurrence ID now
retains authored order, while an explicitly corrected shared race takes its
anchor to the new date and leaves the original away date in place.

- `npm test -- src/test/hyrox-lifecycle.test.tsx` passed 15/15 including
  23-hour and 25-hour civil days and the shared race regression.
- `npm run typecheck`, `node_modules/.bin/eslint src/app/Hyrox.tsx src/app/hyrox/{Lifecycle*,lifecycle*,activation.ts,calendar.ts,Day.tsx} src/test/hyrox-lifecycle.test.tsx e2e/hyrox-lifecycle.spec.ts`
  and `git diff --check` all exited 0.

Activity correction here is limited to an existing nonvoid track-linked
record's actual date and note, preserving other metrics. Disallow a race
correction if credit, a session, its original date or an allowed entry date
would be displaced. The reserved empty availability representation assumes
new Setup imports. A preexisting record with that exact empty pair cannot
be distinguished from a post-activation gap. No persisted records migrated.
Eric's UAT should check extended dates, the anchor checklist and corrections
on a short phone. No hosted, GitHub or delivery actions by the worker.

The final mobile rerun waited 120 seconds for the shared host lock and
timed out before launching. Retried unchanged after the lock became
available. V2 with-lock and inert process-only public config,
`CI=true npm run e2e -- --grep @hx-lifecycle --grep-invert hosted --project=mobile --retries=0`
passed 5/5 in 18.6 seconds. The hosted two-owner case remains for the
controller together with complete repository checks, review and delivery.
