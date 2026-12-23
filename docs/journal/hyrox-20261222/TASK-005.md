# TASK-005 · #811 · Track and schedule persistence

Implement AC-012 and AC-013 in the isolated V2 worker tree. Read the schedule,
recipes and migration handoffs. npm ci --no-audit --no-fund passed. Requested
ENV-07 matrix paths for the new owner table. No external project writes.
Next, add policy and operation tests before the migration and data adapter.

Paused on controller instruction pending Standing RLS target isolation.
Added mobile policy and offline adapter tests first. npm test -- src/test/hyrox-track.test.ts
failed before collection on the missing adapter. The locked mobile --list attempt
was pending at pause and gives no proof. Drafted 034 and an empty-only rollback,
extended the five explicit chains and generated table expectation. npm run gen:types,
npm run gr:matrix and npm run gr:dispositions succeeded. No hosted access.

Resume in this tree after controller authorization. Implement src/data/hyrox-track.ts,
finish SQL validation and offline fresh/upgrade/rollback rehearsals, add standing
fixtures once scoped, then verify types, lint, tests and mobile discovery.
Draft SQL is unverified. No service migration or delivery is ready.

## Resumed attempt 1

Controller cleared local work with track-standing-matrix.json. Added the
authenticated adapter, canonical schema and ENV-07 cross-user disposition,
fixture and assertions. Existing identity cleanup cascades through profiles.
The service fixture uses select and column-specific insert only. No new
cleanup authority. No hosted commands, secrets, external changes or delivery.

Use previewTrack(json, catalog, timeZone) for review and hyroxTracks(client,
catalog) for load, activate and save. Supply the exact trusted content catalog.
The adapter rechecks the reviewed date and parser. The database checks the
local activation date, schedule structure, revision and lifecycle at write.
Full recipe resolution remains in the trusted-catalog parser. trackStatus
derives ended after race day in the saved zone, including paused tracks.
For activities lock hyrox_tracks by (user_id, id) and resolve occurrence id
under plan.days[].components in that row. IDs can repeat across owners.
Use the enclosing day as scheduled date and as original when the optional
originalScheduledDate is absent. A schedule edit preserves prior occurrence
IDs and original dates. The race follows an explicit corrected event date.
Pause/resume is a separate save. A conflict requires reload and reconciliation.

Two new tests used daylight time before New York's spring transition.
Changed the test instants to bracket 05:00 UTC. The next run passed 301/302
and identified V4's explicit additive schema list. Appended the table and
trigger function, preserving every previous entry and release fingerprint.

- npm run gen:types, npm run gr:matrix and npm run gr:dispositions passed.
  The two generation reports add only the migration source.
- npm test -- with hyrox-track, e2e-lifecycle, rls-standing-matrix, generated-types,
  generation-persistence, goal-focus-journeys, v4-fallback-set, v4-program-resolution
  and schemas passed 302 tests in 9 files. A second run with e2e-harness,
  configuration-dispositions and legal-state-matrix passed 109 tests in 3 files.
- git diff --check, npm run typecheck and npx eslint on the adapter, focused test,
  both changed specs and three scripts/e2e modules exited 0.
- V2 with-lock -- npm run e2e -- --grep @hx-track-policy --project=mobile --list
  discovered one mobile test. No hosted proof claimed.
- Inline Node rehearsal on disposable PGlite 0.3.16 with simulated auth and
  roles, all 34 prior migrations and three seeds passed. Applied 034, empty
  rollback, upgraded with two existing profiles and compared them unchanged.
  Verified synthetic service fixture, two owners, anonymous denial, duplicate,
  changed occurrence, stale and paused edits, goal edit, populated rollback
  refusal and user cleanup. Repeated with a synthetic past-race row staged
  under a temporarily disabled local trigger and re-enabled it before testing
  owner resume denial and history access. No product dependency added.

Next, controller review, dedicated project backup and migration, actual mobile
policy run, full repository verification and standing RLS proof. Retain the
schema if any tracks exist. The rollback is intentionally empty-only.
