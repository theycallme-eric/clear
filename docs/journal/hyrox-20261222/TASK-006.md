# TASK-006 · #812 · Actual activity persistence

AC-014 through AC-016. Add owner-scoped actuals, revision history, safe replay,
credit protection and atomic schedule edits with staged voids. Read the V2 brief,
lane, schedule and track contracts and TASK-003/004/005 journals. No hosted access.
npm ci --no-audit --no-fund passed. Next, mobile policy and offline adapter tests,
then migration 035, rollback, typed client and standing harness integration.

Added the mobile @hx-record-policy spec and offline adapter tests first.
npm test -- src/test/hyrox-activity.test.ts failed before collection because
the new import did not exist. Added migration 035 and an empty-only rollback,
the typed hyroxActivities adapter, canonical schemas, both private table
dispositions and scoped synthetic fixtures. Extended the five migration lists,
the additive expectations and the matrix. Prior migration hashes unchanged.
The controller identified the explicit manual pace requirement for TASK-015.
Added run-only optional pace with its own unit and mirrored negative tests.
No hosted access, UI changes, skipped proof or changes to existing look tests.

## Consumer contract

Use hyroxActivities(client, catalog).load(userId) for all records including
voids. Count only nonvoided rows, once by activity id. For planned credit
join by track_id and component_id, never actual date or label. The immutable
planned snapshot carries source, scheduled date, component, contentRevision
and applicable contentId and doseOverrides. Render the actual modality and
date, including unmatched records. An outside strength match does not mean
the athlete performed that recipe. Never infer actuals from the plan.

Pass a HyroxActivityMutation to save. Generate an id for each record and a
mutationId per intent. Keep that exact request through retries. On success
including replay, reload current heads. On conflict reconcile the draft with
fresh data. record links are optional. For a planned checkoff use source
planned, the occurrence's modality and empty observations. An explicit
outside match accepts strength, external or other against a strength slot.
For corrections send the complete actual with the same modality and the
current activity revision. void preserves observations. restore rechecks
the saved component and date and requires free credit. These historical
operations remain available while paused or ended. edit takes trackId,
trackRevision, plan and voids of {id, revision}, and commits once. Both
direct track PATCH and edit protect components with active credit.

Observations may contain elapsedSeconds, note, exercise loads with lb or kg,
and for runs purpose, whole average hr, distance with distanceUnit, and/or
paceSeconds with paceUnit. Units for both distance and pace are km or mi.
Store entered seconds per named unit independently of elapsed time and
distance. Derive pace only for display if absent and both inputs exist.

## Worker checks

- npm run gen:types, npm run gr:matrix and npm run gr:dispositions passed.
  25 tables, 43 callable functions. Both reports add only the migration path.
- npm test -- src/test/{hyrox-activity,generated-types,generation-persistence,e2e-lifecycle,rls-standing-matrix,e2e-harness}.test.ts src/test/goal-focus-journeys.test.tsx src/data/{v4-program-resolution,v4-fallback-set}.test.ts src/state/schemas.test.ts passed 345 tests in 10 files.
- npm run typecheck and git diff --check passed. The first targeted ESLint
  command omitted .test in three paths. Corrected npx eslint on the adapter,
  focused tests, three scripts/e2e modules, schemas, lifecycle, generated-types,
  standing-matrix and Supabase double exited 0.
- V2 with-lock -- npm run e2e -- --grep @hx-record-policy --project=mobile --list
  discovered one mobile case. No hosted execution by this worker.
- Inline Node in-memory PGlite with simulated roles, a minimal profiles table,
  034 and 035 passed fresh, empty rollback, populated track upgrade, owner
  isolation, replay, credit, invalid observations, standalone pace, direct
  edit protection, failed staged edit rollback, paused denial and cleanup.
  Populated rollback refused. Staged a past race under temporarily disabled
  local track triggers, re-enabled them and verified scheduling denial and
  linked void, restore and correction. No project dependency added.

Next, controller verification including the dedicated backend, real races
between authenticated requests, standing RLS, full checks and delivery.
Keep 035 in place if any records or receipts exist.
