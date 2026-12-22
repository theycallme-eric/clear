# TASK-014 · #820 · Independent planned completion

AC-036–038 and JOURNEY-014 on v2/clear-hyrox-20261222/task-014-a1.
Read the brief, runner summary, project and Day contracts. Installed dependencies
with npm ci --offline --no-audit --no-fund. Added focused mobile specs first for
retry, stale credit, signed-out protection and the two-user adjusted Both journey.
No remote access. Next wire completion and verify locally.

## Implementation and handoff

The first unit run failed before collection on the missing completion module.
Implemented the shared Checkbox in CheckoffSlot with live feedback, stable
mutation replay, revisioned undo and restore, and an explicit stale-day refresh.
Read current heads back into the existing owner query without unmounting Day.
Use a fresh record when the date, content revision or assignment has changed.
Migration 035 takes the immutable snapshot on record. Outside matches are
never restored as if they were a newly performed planned prescription.

Automatic review rejected putting the Log trigger inside CheckoffSlot because
that could duplicate TASK-015. No such edit landed. The controller amended
the lane via checkoff-log-entry.json. DetailsSlot now holds the single
Log run or Log workout button, enabled by persisted credit. TASK-015 must
connect its editor to that button. No editor action yet. No shared UI,
schema, old test or external service changes.

The first typecheck rejected findLast and access to id on the broader
mutation union. Used reverse lookup on a copy and narrowed the union to
the three checkoff operations. Final local checks passed.

- npm test -- src/test/hyrox-completion.test.tsx passed 2/2.
- npm run typecheck, npm run lint:ds, git diff --check and
  node_modules/.bin/eslint src/app/hyrox/{CheckoffSlot.tsx,DetailsSlot.tsx,completion.ts} e2e/hyrox-completion.spec.ts src/test/hyrox-completion.test.tsx passed.
- V2 with-lock with CI=true and inert public config ran npm run e2e --
  --grep @hx-completion --project=mobile --retries=0. First 3 passed.
  After adding the strength position and double-click test, 4 passed in
  12.2 seconds. Both runs skipped one hosted test without backend access.

Controller to run the dedicated two-owner test with a real adjusted Both
day, policy check, stale correction, calendar return, undo and restore,
then full checks and delivery. UAT should check mobile touch, long titles,
and that pending feedback and success leave the controls in place.
