# TASK-012 — Durable prepared training context and affected-context refresh (#776)

Body `clear-workout-v4-20261203`, attempt 1, base `eee3c07d`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-012 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-011, AC-V4-011-01 … 05 (foundation provider for JOURNEY-007 and JOURNEY-012): user-scoped
prepared context records and the compact dated multi-session summary on TASK-002's
`training_contexts`, populated from TASK-008's reader, computed with TASK-011's TypeScript engine,
and written in the same database call that saves the workout or confirms the observation (owner
decision 3, 2026-12-02: no new queue). One-time initialization and repair replay; pending, stale and
failed fallback; RLS.

## Design (what later tasks consume)

**Where the TypeScript runs: the app's save path.** `WorkoutClients.sessions.complete` (Finish) and
`WorkoutClients.setLogs.mutate` (a queued set reaching a completed session) call
`src/data/v4-prepared-context.ts` first, then send its result inside the one saving call. No
standalone refresh exists: nothing runs after the save, on a timer, or on a keystroke, round tap,
rest expiry or unsaved draft.

**The saving calls (migration 32, purely additive).**

- `complete_session_with_context(p_session_id, p_actual_duration_mins default null,
  p_training_context jsonb default null)` — runs the unchanged `complete_session`, then the refresh,
  in one transaction. Also applies the refresh to a retried completion of an already completed
  session (idempotently).
- `mutate_set_observation_with_context(… the eight …, p_training_context)` — runs the unchanged
  `mutate_set_observation`, then the refresh when the outcome is `applied`/`replayed` and the
  observation's session is completed (a supported late actual). Corrections/clears after completion
  stay refused by migration 28, unchanged.
- `apply_training_context_refresh(p_session_id, p_refresh)` — the shared body. It refuses (42501)
  unless one of the two saving calls set the transaction-local marker
  `clear.training_context_saving_call` for that session, so a refresh can never run on its own.
  Security invoker: every write goes through `training_contexts`' owner-only RLS, scoped to
  `auth.uid()`.

What the body does:

1. Only a completed saving session is refreshed (else `skipped`).
2. `status: 'failed'` document (the app could not compute) → the session's movement records and the
   summary are marked `failed` with the code; the save stands.
3. Identity check: `observations` (the saving session's set logs, id and migration 28 revision, as
   the app computed from) must equal the rows the transaction holds after its own write. Otherwise
   (a correction, clear or late set landed under the computation) nothing computed is stored: the
   named records and the session's other movement records become `invalidated` (new ones `pending`).
4. Per record: identical to the stored ready record (policy version, digest, payload minus the
   stamped revision) → unchanged (a replay moves nothing). Stored revision ≠ the record's
   `base_revision` (another save stored it meanwhile) → `invalidated`, never overwritten by the older
   reading. Else → `ready`, `source_revision` + 1, stamped into the decision's
   `evidence.source_revision`, `processed_at` now.
5. Any error inside → rolled back to the refresh's savepoint, affected records marked `failed`
   (`refresh_<sqlstate>`); the wrappers also catch, so the save always commits.

**The computation** (`src/state/v4-prepared-context.ts`, pure):

- Evidence: TASK-008's reader (`createObservationReader`, window `PREPARED_CONTEXT_WINDOW` = the
  reader's default 30 sessions) plus the saving session as the call will leave it (`asCompleted` /
  `withObservation`), so its own confirmed observations count once at their final revision.
  **One read, used consistently** (RUNNING-SUMMARY carry-over): the prepared context uses TASK-008's
  stricter read only; the legacy `load_anchors` recompute after completion is untouched.
- Movement records: `advisoryAttempts` (with the catalog's primary pattern as `movementPatternOf`, so
  Power is excluded wherever it sits) → `advisoryContexts` → `decideAdvisoryLoad` per context;
  `context_key` = `advisoryContextKey`; payload v1 = role (`SECTION_FUNCTION`, now exported from
  `swap.ts`), format, evidence (first/last date, session count, complete attempt count, observation
  count), demonstrated reference, decision, `conditioning_range: null` (owner decision 4: ranges ship
  off). Conditioning work never produces a movement record.
- Summary (`v4-prepared-summary.1`): seven-day periods ending on `as_of` over the advisory policy's
  existing 56-day horizon (8 periods; a period the window did not fully read is left out, never shown
  as zero), attendance = started then completed or abandoned (never-started acceptances excluded),
  `completed_count` separately; per attended session: focus, primary patterns performed outside
  preparation/recovery, conditioning share = measured conditioning-section time / requested minutes
  (`null` when any conditioning block is unmeasured or schedule-assumed; 0 with no conditioning),
  purposeful core `true` when a core section was performed, else `null`.
- `as_of` = the newest confirmed session's training day (no clock: reproducible).
- Scope: summary + contexts the saving session touched; all contexts when the stored summary is
  missing/not ready/other version (initialization or repair); plus any context whose record is
  missing, not ready or from another policy version (repair, and "older records stay until the next
  save").
- Each record carries `base_revision` (the stored revision it was computed against).
- Never fails the save: read/parse failures and a timeout (`PREPARED_CONTEXT_TIMEOUT_MS` = 8 s)
  become `failedRefresh(sessionId, code)`.
- A database without migration 32 (PostgREST `PGRST202`/404) → the completion / set is sent the old
  way.

**The consumer fallback**: `preparedMovementGuidance(row, today)` — `decision` for a ready, current
decision (an `increase` only through `reference.date + 14` days); `reference` (hold the stored
demonstrated load) for a failed refresh, an older policy version or an expired increase; `defaults`
for no record, unreadable payload, `none`, `pending` or `invalidated`. TASK-013/014 should read
records through it.

## Changes

- `supabase/migrations/20261207000032_prepared_context_refresh.sql` (new) — the three functions,
  comments, `revoke … from public, anon` and `grant execute … to authenticated` (+ `service_role` for
  the two that `complete_session` pattern allows; `mutate_set_observation_with_context` to
  `authenticated` only, as `mutate_set_observation`). No table/type/policy/grant on an existing object
  changes; no DROP/RENAME/ALTER; no row written outside the functions' own `training_contexts` writes.
- `src/state/v4-prepared-context.ts` (new), `src/data/v4-prepared-context.ts` (new).
- `src/state/schemas.ts` — `TRAINING_CONTEXT_REFRESH_VERSION`, `SESSION_SUMMARY_CONTEXT_KEY`,
  `REFRESH_RECORDS_MAX`, `observationIdentitySchema`, `preparedContextRecordSchema`,
  `trainingContextRefreshSchema`, `trainingContextOutcomeSchema` and their types (CORE-03: every
  schema lives here). Payload schemas unchanged.
- `src/data/sessions.ts` — `complete(sessionId, mins?, trainingContext?)`; `SessionResult` gains the
  optional `trainingContext` outcome; `isMissingFunction`.
- `src/data/workout.ts` — optional `preparedContext` in `WorkoutClientsConfig`; `complete` computes
  and carries the refresh; `setLogs.mutate(mutation, late?)` routes a late actual through the new
  call. Without `preparedContext` both behave exactly as before.
- `src/state/set-logging-provider.tsx` — a queued request whose session is not the one on screen is
  sent with `{ sessionId }` (one line); nothing else changes.
- `src/app/auth-client.ts` — the app wires `createPreparedContextClient` into the workout clients.
- `src/state/swap.ts` — `SECTION_FUNCTION` exported (one vocabulary).
- `src/data/database.types.ts` — regenerated (`npm run gen:types`): three new functions.
- Docs: `src/data/README.md`, `src/state/README.md`, `PROJECT_MAP.md` (new data flow),
  `docs/specs/V4_ADDITIVE_CONTRACTS.md` §8 (the producer).
- Regenerated artifacts: `docs/process/generation-reliability/legal-state-matrix.json` and
  `configuration-dispositions.json` (`npm run gr:matrix`, `npm run gr:dispositions`; only the
  migration source list gained migration 32).

## Tests

- `src/state/v4-prepared-context.test.ts` (new, 24 offline cases, AC-01 … 05): records equal the
  engine's own decision; conditioning kept out; Power by catalog pattern; attendance periods for two
  frequencies; periods the window did not read left out; measured/unknown share and core; affected
  scope; repair/policy-change scope; determinism (no feedback from stored state); `base_revision`;
  `asCompleted`, `withObservation` (insert/replay/correct/stale correct/clear), `observationBasis`
  (warm-ups and superseded included); a late actual moves the digest and its replay does not; the
  document schema; a source scan (no timer/storage/listener, the engine called not restated, the only
  callers are `workout.ts` and the composition root, the provider names only a session); the
  guidance fallback table; new user, initialization, reproducibility; accepted prescriptions
  unchanged.
- `src/data/v4-prepared-context.integration.test.ts` (new, the task check): 10 offline cases
  (migration 32 additive and writes only `training_contexts`, no queue/cron/notify/http, the
  standalone-refusal marker, no decision rule in SQL, the generated types; through the app's own
  save path over a recording PostgREST stand-in: Finish sends one write carrying the refresh and
  nothing writes context after it, a failed or timed-out computation still completes with a failed
  document, a database without migration 32 completes the old way, no client = exactly the old
  request, a late actual carries its refresh and an on-screen set is sent as before) and 12 backend
  cases (`describe.skipIf(!env.hasBackend)`, users `clear-e2e-v4t012-…-a/b`, deleted afterwards):
  migration applied; new user → no record, defaults; legacy history then the next Finish initializes
  every context in one call (request log: one context-writing request); tab close (single raw
  request, read from a fresh client); duplicate completion / replayed refresh change nothing (no
  second increment); a late actual refreshes only its contexts in its own call (increase to 105,
  curls untouched) and its replay changes nothing; an older-based refresh never overwrites a newer
  record; a clear landing under the computation → `stale`, records `invalidated`, guidance
  suppressed, and the next save reads a corrected set at its final revision (hold 100, not 105); a
  client-failed and a database-refused refresh → completion commits, records `failed`, guidance holds
  the reference; an older-policy record stays until the next save, which rewrites it; an accepted
  upcoming workout and the finished one's prescriptions unchanged; RLS (B reads/updates/deletes/forges
  nothing of A's, the saving calls on A's session or prescription answer `not_found`, the shared body
  refuses alone for B and for A, anon refused, A's records unchanged).

### Older tests updated (for Eric's UAT)

Structural lists and stubs a new migration and a new saving call legitimately move; none skipped or
weakened:

- `src/test/generated-types.test.ts`, `src/test/generation-persistence.test.ts`,
  `src/test/goal-focus-journeys.test.tsx` — migration lists gain migration 32.
- `src/data/v4-program-resolution.test.ts` (TASK-005) — "adds no migration or second predicate" no
  longer asserts migration 31 is the last; it asserts the only later migration is TASK-012's and that
  it names no eligibility function, table or predicate. **Flag for UAT**: a scope guard rewritten.
- e2e hermetic stubs (`e2e/design-0143/workout-{emom,amrap,ladder,circuit}.spec.ts`,
  `e2e/refinement/task-047.spec.ts`): Finish's call is answered under its new name as well, and the
  two new reads (`training_contexts`, `exercise_pattern_weights`) answer `[]`.
- `e2e/design-0143/workout-lifecycle.spec.ts` — the held-failure boundary on Finish now targets
  `rpc/complete_session_with_context` (backend-only spec; not run here).

## Failures and corrections

- First offline SQL scan matched the header comments ("no queue …"); the scans now read the SQL with
  comments removed.
- `schemas.test.ts` (CORE-03) refused zod schemas outside `schemas.ts`; the refresh document schemas
  moved there.
- A first local rehearsal failed on the local image's legacy `auth.uid()` (reads only
  `request.jwt.claim.sub`; PostgREST v14 sets `request.jwt.claims`): replaced locally with the hosted
  definition (rehearsal container only). One of my array assertions was over-strict (8 periods).
- Design gap found while reviewing: a refresh computed before another save stored the same record
  could overwrite it. Added `base_revision` and the SQL conflict rule (→ `invalidated`), with an
  offline and a backend case.

## Verification (exact)

- `npm ci` — exit 0.
- `npx vitest run src/data/v4-prepared-context.integration.test.ts --passWithNoTests=false` —
  10 passed, 12 skipped (no backend credentials in this worktree; **not proof** of the backend cases).
- `npx vitest run src/state/v4-prepared-context.test.ts` — 24 passed.
- `npx tsc --noEmit` — exit 0. `npm run build` — exit 0. `npm run lint:ds` — exit 0.
  `npm run lint` — exit 0 (175 warnings, 0 errors; none in changed files).
- `npm run gen:types -- --check` — exit 0, "src/data/database.types.ts is current".
- `npm test` — exit 0: 293 files, 6831 passed, 30 skipped (TASK-002's 10, TASK-008's 8 and this
  task's 12 backend cases).
- **Local real-stack rehearsal (not the disposable backend):** a throwaway
  `supabase/postgres:17.6.1.167` container with migrations 1–32 and the catalog seed (migration 32
  applied twice, idempotent) behind a local `postgrest:v14.1`, users inserted into `auth.users` and
  tokens signed locally (no GoTrue). A scratch copy of the integration test's backend half, changed
  only to mint users/tokens locally and route `/rest/v1/` to PostgREST: **22 passed** (all 12
  backend cases). SQL mutation checks on that stack, each restored: stale check off → 1 failed;
  idempotency off → 3; standalone guard off → 1; retry refresh off → 2; late-actual refresh off → 2;
  failed marking off → 1; base-revision check off → 1. TypeScript mutations (state test + rehearsal):
  always replay → 3 failed; affected never → 5; share ignores unmeasured → 1; basis without warm-ups
  → 1; late actual not routed → 2; saving session left out → 6; increase never expires → 1; failed
  record gives a decision → 2. Scratch file, containers and network removed afterwards.
- Hermetic e2e (local dev server under the V2 host lock, `CI=1`, no backend):
  `e2e/design-0143/workout-emom.spec.ts`, `workout-amrap`, `workout-ladder`, `workout-circuit` —
  11 passed (Finish lands on Summary through `complete_session_with_context`). With the emom stub
  reverted the spec fails on the unexpected `POST /rpc/complete_session_with_context` (stub restored).

## Open assumptions (for review / Eric)

- **Corrections and clears.** Migration 28 accepts corrections/clears only while the workout is
  active, and TASK-008 reads only completed sessions, so a correction or clear reaches the prepared
  context through the completion's refresh (final revisions) — or, if it lands under the
  computation, invalidates the records until the next save. The mutation wrapper would also refresh
  a post-completion correction, but none is accepted today; no new late-edit privilege was added.
- **Late actuals** are queued inserts that reach a completed session; the provider names the
  request's session when it is not the one on screen. A queued set for the *same* session completed
  in another tab is sent the old way (no refresh) [inferred: rare].
- **Window.** The refresh reads TASK-008's default 30-session window; initialization and repair read
  the same window, so a record is the same whichever path wrote it. A reference demonstrated only
  before the newest 30 sessions is not read [inferred; flag for review].
- **Increase validity.** Payload v1 has no `valid_through`; `preparedMovementGuidance` honours an
  increase through `reference.date + 14` days, which can exceed TASK-011's `increaseValidThrough` by
  the gap between the newest upper-target date and a later same-load success (rare) [inferred]. A
  payload v2 field would make it exact (TASK-013's call).
- **Failed refresh → reference.** A `failed` record's stored reference is treated as still valid
  (the record was not invalidated by a correction); `pending`/`invalidated` give defaults [inferred].
- **Summary facts:** attendance = started and then completed or abandoned; conditioning share is
  the conditioning section's measured time over requested minutes; purposeful core is only ever
  `true` or `null` (integrated core is not detectable) [inferred].
- **Finish latency.** The computation reads ~30 reconstructions before Finish's call (bounded at 8 s,
  then it saves with a failed document). Not measured against the hosted backend.
- Migration 32 must be applied to the disposable backend before the controller's run; without it
  the first backend case fails naming the migration, and the app falls back to the old completion.

## Next action

Controller: review migration 32, apply it to the disposable backend, then run the brief's commands
(the 12 backend cases are the completion evidence) and the independent review.
