# TASK-004 · #810 · Authored schedules

Implement pure prepared-file validation and civil-date projections for AC-009 through AC-011.
Read the reference packet and added focused tests first. No external project changes.
`npm ci` succeeded with 22 audit findings in locked dependencies. Dependency changes are outside this issue.
Next, implement and verify against a synthetic contract.

Implemented the [v1 contract and migration notes](../../../src/state/hyrox/README.md),
synthetic file, parser and date projections. The caller supplies a trusted exact-revision
catalog. Shared anchors are explicit dated occurrences. Independent actuals stay outside
the schedule. Split suggestions use only authored available rest days in the same week.

First `npm test -- -t 'HYROX schedule'` passed 26 matching cases. `npm run typecheck` found
TS2322 on the heterogeneous fixture flatMap. A failed sed edit left the retry unchanged.
Comparing nested arrays by date fixed inference and checks each day's placement.
Added separate assertions isolating duplicate IDs and occupied slots. Typecheck passed.

Final worker checks passed. `npm run lint` returned 0 errors and 172 warnings.
`npm test -- -t 'HYROX schedule'` passed 26 matching tests in one file, with
7,108 unrelated tests filtered out. No existing tests changed. No external writes.
Next action is controller verification of the full suite and build. The pure boundary
does not perform UI rendering, activation, catalog loading or persistence.

## Repair round 1

Controller verification exposed a CORE-03 failure at schemas.test.ts:950. The schedule
module declared Zod schemas outside the canonical boundary. Under the amended scope,
moved the date and file schemas and inferred plan type to src/state/schemas.ts,
updated the migration link and kept projection and catalog checks in schedule.ts.
No gate or test changes. `npm test -- src/state/schemas.test.ts src/state/hyrox/schedule.test.ts`
passed all 138 tests across both files including the 26 schedule cases and CORE-03.
`npm run typecheck` exited 0. Next action is controller verification of the repaired tree.
