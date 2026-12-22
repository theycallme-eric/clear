# TASK-012 · #818 · Assigned session

Show the authored session inline on Day and persist eligible duration changes.
Cover AC-030–032 and JOURNEY-012 on v2/clear-hyrox-20261222/task-012-a1.
Read the assignment brief, gallery owners, schedule contract and earlier journals.
npm ci installed 262 packages with 22 audit findings. No hosted or GitHub actions.
The v1 hybrid schema and 034 exclude chosenMinutes. Raised the duration storage
question with the controller. Next add tests first, then connect the slot.

## Integration

Added assignment mobile checks and unit coverage before implementation.
`npm test -- src/test/hyrox-assignment.test.tsx` initially stopped before
collection because the assignment helper did not exist. Connected AssignmentSlot
to RunPrescription and WrittenWorkout, exact snapshots, owner-bound edits and
both reload handles. A retry sends the identical request. Outside credit shows
the actual title and modality without presenting the planned exercise list as done.
The real two-user test remains with the controller. No previous tests changed.

Controller amendment assignment-practice.json adds the [practice catalog](../../../src/state/hyrox/practice.ts)
to this lane. Keep the original practice, practice-extended and simulation IDs.
Each has explicit -30, -45 and -60 duration variants with the same import bounds.
Example modifier text is “For 30 minutes use at most 2 rounds. For 45 use at most 3.”
The words “minutes” and “use” are optional. Offer only matching durations
with positive whole caps. Keep the original count, embedded running flag,
modifier, instructions and occurrence ID. Apply the lower count for the selected
duration when reading the plan or completed snapshot. No generic time field or
free-text marker. A strength change retains the authored cap up to the target
recipe's maximum, as required by the parser. A lowered cap persists on subsequent
changes. Owner UAT should review that case and the modifier wording on a phone.

The initial focused unit rerun passed 6/6. The first five synthetic mobile cases
passed in 25.8 seconds. TypeScript TS18048 found that an optional credit was
not narrowed by its separate snapshot variable. Guarded the credit explicitly.
Added a 409 conflict and reload case before final checks.

## Worker verification

- `npm test -- src/test/hyrox-assignment.test.tsx` passed all six cases.
- Under V2 with-lock with synthetic process-only public config, `CI=true npm run e2e -- --grep @hx-assignment --grep-invert hosted --project=mobile --retries=0`
  passed all six local cases in 21.5 seconds. Inspected Clear 390×844 and
  Mono 320×480 captures, including compact rows and historical floor press.
  Included touch, keyboard, scrolling, reduced motion and accessibility scans.
- `npm run typecheck`, `npm run lint:ds`, `git diff --check` and
  `node_modules/.bin/eslint src/app/hyrox/AssignmentSlot.tsx src/app/hyrox/assignment.ts src/state/hyrox/practice.ts src/test/hyrox-assignment.test.tsx e2e/hyrox-assignment.spec.ts`
  passed.
- No worker access to hosted data or remote changes. Next the controller runs
  the two-owner hosted case, full checks, independent review and delivery.

## Repair round 1

Review c030ebfd64c5 identified an AC-031 defect after the controller's original
seven mobile passes. Switching Upper A from 60 to 30 minutes wrote the shorter
recipe's maximum into the plan, leaving two sets after returning to 60 minutes.
The earlier assumption that storing the lower cap was necessary was incorrect.
Added tests first. The initial focused unit run failed 3/36, reproducing the
stored-cap change and rejection of the original cap on a shorter recipe.

Controller amendment assignment-authored-cap.json added schedule validation
and its tests. Duration changes now retain the authored cap and omissions.
Validation bounds the cap by trusted 30, 45 and 60 minute recipes sharing
that focus and variant. The existing recipe resolver still limits individual
rows for assigned and performed work. The catalog-wide transition test checks
the preserved cap separately from the effective set maximum. Reload regressions
cover 3 → 2 → 3 sets and stricter one- and two-set limits with practice omitted.

- `npm test -- src/test/hyrox-assignment.test.tsx src/state/hyrox/schedule.test.ts` passed 36/36.
- With V2 with-lock and synthetic process-only public config, `CI=true npm run e2e -- --grep @hx-assignment --grep-invert hosted --project=mobile --retries=0` passed 7/7 local phone cases in 25.8 seconds.
- `npm run typecheck`, `npm run lint:ds`, `git diff --check` and
  `node_modules/.bin/eslint src/app/hyrox/assignment.ts src/state/hyrox/schedule.ts src/state/hyrox/schedule.test.ts src/test/hyrox-assignment.test.tsx e2e/hyrox-assignment.spec.ts` passed.

No SQL, recipe or hosted changes. Next the controller verifies the repaired
tree, including the hosted case and independent review.
