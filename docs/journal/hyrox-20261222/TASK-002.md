# TASK-002 · #808 · Movement definitions

Deliver HXM-02 and HXM-03 for fresh and upgraded installations. Keep the 140-row
generation projection intact. The controller owns shared verification and delivery.
Read the V2 brief and movement bindings. npm ci --no-audit --no-fund succeeded.
Next, test the authenticated catalog boundary and rehearse the SQL offline.

Added the focused offline tests and mobile spec first. The two new unit checks
failed with ENOENT for the missing migration and rollback. Migration 033 now
supplies the shared movement block to the seed generator. The authenticated
exercise_definitions read resolves supported-calf-raise/bodyweight and
deadlift/dumbbells. The latter retains the barbell default, uses a dumbbell
label and explicitly scoped setup and dead-stop cue, and leaves rdl separate.
The security-invoker exercise_catalog view preserves generation choices.
No privilege changes, history writes or external project changes.

The first reseed guard skipped the whole deadlift row. Narrowed it to the
three extended fields and required the original barbell and conventional cues.
Added a rehearsal that proves reseeding repairs name and eligibility drift.
The rollback requires the pre-033 backup and original view revision. It
refuses unexpected definitions and checks references before deletion.

- npm run seed and npm run seed -- --check passed. All four artifacts match.
  The 140/488 preservation checks remain alongside 141/489 total checks.
- npm test -- src/test/hyrox-movements.test.ts src/test/catalog-seed.test.ts src/test/generation-reliability/catalog-repair-migration.test.ts src/test/e2e-harness.test.ts passed 115 tests in four files.
- npm run typecheck, targeted npx eslint on the five changed JS/TS files and git diff --check passed.
- Docker image discovery stalled and was stopped. Ran node scripts/catalog-seed/rehearse-hyrox.mjs
  with the controller's local PGlite 0.3.16 entry point instead. The real catalog
  migration and seed, synthetic reference tables, fresh install, seed replay
  including timestamps, drift repair, in-use rollback refusal, upgrade,
  generation parity excluding timestamps, migration replay, rollback and
  history checks passed. This rehearsal uses the rolled-back catalog as its
  upgrade fixture. It does not simulate the full hosted schema.
- V2 with-lock -- npm run e2e -- --grep @hx-movements --list discovered one mobile
  test. Only the controller runs the authenticated browser and axe checks.

Next, controller review of the scoped SQL and backup, approved test migration,
mobile verification and repository checks. No hosted access or delivery here.
