# TASK-003 · #809 · Strength prescriptions

Resolve current bench recipes and exact performed versions for AC-006 through AC-008.
Read the V2 brief, schedule contract and movement handoff. npm ci --no-audit --no-fund
passed. Keep name and authoredName distinct. Next, test each ordered position and
check historical fidelity before implementing the pure lookups. No service changes.

Added src/test/hyrox-recipes.test.ts first. npm test -- src/test/hyrox-recipes.test.ts
initially stopped before collection because recipes.ts was missing. Implemented
src/state/hyrox/recipes.ts and the three recipes-*.json snapshots in the same folder.
The targeted rerun passed 34 tests. npm run typecheck then caught TS2322 because
ScheduleCatalog widens minutes to number. Retained the schedule's 30/45/60 union
on the exported entries. Added a current-dose isolation test and missing ID check.

Use strengthRevision and strengthCatalog for the revision and strength portion
of ScheduleCatalog. assignedWorkout takes a validated strength component, matching
ID, focus, variant and chosenMinutes. performedWorkout takes contentId, contentRevision
and optional doseOverrides from the record. Missing versions return undefined.
Both return a copy with overrides applied. The original gallery archives retain
historical gaps. Only the bench snapshot resolves the 18 calf and six dumbbell
deadlift positions to migration 033. The import checked required rows against
movement-bindings.json by authoredName. The tests independently check the ordered
prescriptions and seed equipment and fingerprint the two original JSON archives.

- npm test -- -t "HYROX recipes" passed 35 tests, with 7,144 unrelated tests filtered.
- npm run typecheck and npx eslint src/state/hyrox/recipes.ts src/test/hyrox-recipes.test.ts passed.
- git diff --check passed for tracked changes. All six candidate files are new.

No external writes, UI changes or existing test changes. Assumes callers supply
validated doses. UAT should compare the displayed strict press and RDL labels and
a performed floor press against the current bench version once connected.
Next, controller verification of the full candidate and delivery.
