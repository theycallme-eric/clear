# TASK-012 — Durable prepared training context and affected-context refresh (#776)

Body `clear-workout-v4-20261203`, attempt 1 (base `eee3c07d`) and attempt 2 (base `b54691d8`, see
"Attempt 2" below), integration branch `build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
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
- **Finish latency.** The computation reads up to 30 reconstructions, two at a time, before Finish's
  call (bounded at 20 s since repair round 1, then it saves with a failed document). Not measured on
  the hosted backend for a full window; for Eric's UAT.
- Migration 32 must be applied to the disposable backend before the controller's run; without it
  the first backend case fails naming the migration, and the app falls back to the old completion.

## Repair round 1 (2026-12-07)

Verify `logs/TASK-012-a1-r0-81d36415-…-verify.log` (migration 32 applied to the hosted test backend):
18 of 22 passed. The clear/correction case found the squat record `failed` after Finish 11-14; the
failed-refresh case got a non-computed refresh for 11-18; the policy-change case could not start a
workout (11-18 left running); the RLS case read an undefined shared session.

**Cause.** The refresh's reads, not migration 32 and not my time limit (the test clients used 60 s).
The controller's hosted logs show every statement timeout is `POST /rpc/session_as_performed`
answering 500 / SQLSTATE 57014, arriving in bursts (five within 250 ms); the `authenticated` role
cancels a statement at 8 s; the tables are tiny and indexed. TASK-008's reader sent four
reconstructions at once and my computation sent the saving session's reconstruction and four small
reads beside them, so from the fifth session on (S5, S7) a burst on a small, shared instance had a
reconstruction cancelled. The reader fails closed on any failed read, so the computation became a
`failed` document: the completion committed and the database correctly marked the session's records
`failed`. The same 57014s are TASK-008's own intermittent backend failures. The two cascades were the
test's: S7 left running when the case threw, and later cases reading shared sessions.

**Fix (no migration change).**

- `src/data/read-retry.ts` (new): `retryingReads(fetch)` retries only reads — `GET`/`HEAD` and the
  read-only `session_as_performed` — through 500/502/503/504 or a dropped connection, 3 tries with
  500 ms / 1 s pauses. Writes and every other RPC go out once, as before; a 4xx is never retried.
- `src/data/v4-observation-reader.ts` (TASK-008's reader; contract unchanged): reconstructions **two at
  a time** (`RECONSTRUCTION_CONCURRENCY` = 2, was 4, exported), and its reads go through
  `retryingReads`. TASK-008's tests pass unchanged (5 offline, 23 evidence; 8 backend skipped here).
  This should also make TASK-008's own backend test reliable: smaller bursts, and a cancelled
  reconstruction is asked again instead of failing the case.
- `src/data/v4-prepared-context.ts`: its own reads retried the same way; the saving session's
  reconstruction and the three small reads first, the window after them (never more than four
  requests in flight, at most two reconstructions); a failure's code names its cause
  (`evidence_read_failed_57014`, `refresh_compute_failed_<ErrorName>`, …), so a stored `error_code`
  says why. **Time bound 20 s** (was 8 s): the computation must survive one statement cancelled at the
  role's 8 s timeout, its retry and the remaining reads; measured hosted refreshes of short histories
  took a few seconds. Past it the workout still completes and the affected records are `failed` until
  the next save.
- Not done, and why: a prefetch at Workout mount would take the window read off Finish, but ~50
  hermetic e2e specs render `/workout` and assert no unexpected request; a single batched
  reconstruction RPC would cut ~30 calls to one but needs a migration (owner decision). Both recorded
  as follow-ups.

**Test changes (no case weakened or skipped).** Offline: the "cannot be computed" case now expects
the cause-bearing code (`catalog_patterns_read_failed_57014`) and three tries; new cases — a
reconstruction cancelled once is retried and the completion still carries computed records (the
completion itself sent once); the window is read two reconstructions at a time after the saving
session. Backend: the clients use the production 20 s bound; every readiness check prints the
record's status, `error_code`, revision, timestamps and the recent refresh/save timings; a
non-computed refresh throws its document and timings; `afterEach` (and `perform`) abandon any workout
left running; cases needing an earlier session fail with a named precondition; the stale, failed,
policy-change and RLS cases create their own preconditions (`ensureRecord`, their own A and B
sessions) instead of reading shared ones.

**Verification (exact).**

- `npx vitest run src/data/v4-prepared-context.integration.test.ts --passWithNoTests=false` —
  12 passed, 12 skipped (no backend credentials here; not proof).
- `npx vitest run src/state/v4-prepared-context.test.ts` — 24 passed.
- `npx vitest run src/data/v4-observation-reader.integration.test.ts --passWithNoTests=false` —
  5 passed, 8 skipped.
- `npm test` — exit 0: 293 files, 6833 passed, 30 skipped.
- `npx tsc --noEmit` — exit 0. `npm run lint` — exit 0 (175 warnings, 0 errors, none in changed
  files). `npm run lint:ds` — exit 0. `npm run build` — exit 0.
  `npm run gen:types -- --check` — current.
- Local real-stack rehearsal again (throwaway `supabase/postgres:17.6.1.167`, migrations 1–32,
  `postgrest:v14.1`; not the hosted backend), the backend half with **every third
  `session_as_performed` answered 500/57014**: 24 passed. With retries switched off (1 try): 9 failed,
  with codes such as `saving_session_read_failed_57014` — the hosted symptom. Independence: a case
  throwing after starting 11-18 → only that case failed (23 passed); the initialization case failing
  first → its three dependants fail with the named precondition and the other 20 pass. Stack and
  scratch file removed.
- Hermetic e2e under the V2 host lock (`CI=1`, no backend): the four `design-0143` workout specs —
  11 passed.

## Repair round 2 (2026-12-07)

Verify `logs/TASK-012-a1-r1-2fe6ac37-…-verify.log`: 23 of 24 passed. The RLS case's own
precondition got `refresh_timeout` at the 20 s bound. The printed timings show why: one refresh
took 8.5 s, then 11.8 s, then 20 s as A's history grew. Every hosted RPC took around a second, and
the round-1 refresh read one `session_as_performed` per completed session in the window (two at a
time). So the cost of a save grew with history, and a 30-session window could not fit. That is a
product problem, not only a test one.

**Approach: read the window in one request.** The refresh no longer calls TASK-008's reader. It sends
the history page's own query (`workout_sessions`, user, `date desc, created_at desc`, 31 rows) with
each session's rows embedded: sections, blocks with their result, prescriptions with set logs and
movement results (`WINDOW_TREE`).

- `performedFromTree` shapes each row exactly as `session_reconstruction(…, 'performed')` does:
  - the same envelope; `as_of` is the completion, else the abandonment, else now
  - the same order: sections and blocks by `order_index`, prescriptions by `order_index` then
    `created_at`, set logs by `set_number`
  - the same "performed" rule: active, started, logged against, or carrying a movement result
  - one-to-one embeds read as an object or a one-row array
- Each shaped session is parsed with TASK-008's `performedEvidenceSchema`.
- TASK-008's derivation (`observationEvidence`) and TASK-011's engine then run unchanged.
- The same rows are the attendance rows, so the summary needs no extra read.

A save now sends three reads in parallel: the window, the stored states, and the catalog's primary
patterns. The catalog is read once per client, so later saves send two. The saving session is read
on its own with `session_as_performed` only when it is older than the window (a late set for an old
session). One statement covers the whole window. The tables are small and indexed, and locally the
read takes milliseconds.

**Alternatives weighed:**

- *Reconstruct only the sessions holding the touched contexts.* Rejected. The count still grows with
  how often the athlete repeats a lift: someone who squats every session would still need about 30
  reconstructions.
- *Reuse the stored records.* Rejected:
  - Movement decisions must replay the context's attempts. Starting from a stored decision would
    restate the policy outside TASK-011's engine.
  - Stored summary entries carry no session id, so they cannot be matched to rows reliably.
- *Prefetch at Workout mount.* Rejected in round 1, because about 50 hermetic specs assert no
  unexpected requests.

TASK-008's reader is unchanged (round 1's 2-at-a-time and retries stay) for its other consumers.
The 20 s bound stays as the safety net.

**Proof that the one-request read is the same evidence.** A new backend case compares, for every
completed session of A (including corrected, cleared, late and failed-refresh sessions),
`performedFromTree` of the window row with `session_as_performed` parsed by the same schema, using
`toEqual`. Offline, a new shape case covers:

- reversed children are re-ordered
- an AMRAP's one-to-one result read as an object or a one-row array
- a superseded, never-started, unlogged prescription dropped
- an active session read as of now
- a malformed row refused

**Test changes (no case weakened or skipped).**

- The offline stand-in now answers the window's embedded read as PostgREST does.
- Round 1's "two reconstructions at a time" case became: "reads the window in one request, so a save
  costs the same few reads whatever the history's length". 2 and 40 sessions give the same 3 requests.
- The retry case now cancels the window read once.
- New: a history longer than the window leaves out the periods the window did not read.
- Backend:
  - the equivalence case above
  - "a save reads the same few requests however long the history is", with no RPC at all
  - the RLS precondition is unchanged and is now obtainable within the bound

**Verification (exact).**

- `npx vitest run src/data/v4-prepared-context.integration.test.ts --passWithNoTests=false`: 14 passed,
  14 skipped (no credentials here; not proof).
- `npx vitest run src/state/v4-prepared-context.test.ts`: 24 passed.
- `npx vitest run src/data/v4-observation-reader.integration.test.ts --passWithNoTests=false`: 5 passed,
  8 skipped.
- `npm test`: exit 0, 293 files, 6835 passed, 32 skipped (TASK-002's 10, TASK-008's 8 and this
  task's 14 backend cases).
- `npx tsc --noEmit`: exit 0. `npm run lint`: exit 0 (175 warnings, 0 errors, none in changed
  files). `npm run lint:ds`: exit 0. `npm run build`: exit 0.
  `npm run gen:types -- --check`: "src/data/database.types.ts is current".
- Local real-stack rehearsal (`supabase/postgres:17.6.1.167` with migrations 1–32 behind
  `postgrest:v14.1`; not the hosted backend):
  - **Correctness:** 28 passed (14 offline, 14 backend, including the equivalence case). Also 28
    passed with every third window read answered 500/57014 (retried).
  - **Mutations:** 7 on the new read path, all caught: no performed rule, no set-log order, no section
    order, block result read only as an array, saving session not made final, `hasMore` lost, a
    per-session RPC brought back.
  - **Latency:** about 1 s added to every request; 40 completed sessions, 3 a week, plus an active
    one.

    | Read | Time | Requests |
    | --- | --- | --- |
    | Refresh, first (catalog read) | 1,043 ms | 3 |
    | Refresh, later (catalog cached) | 1,030 ms | 2 |
    | TASK-008 reader over the same 30-session window (round 1's main read) | 17,640 ms | 31 |
    | Whole Finish (refresh + saving call + the existing anchor and favorite calls after it) | 5,098 ms | 7 |

    Without added latency: refresh 29 ms (first) and 12 ms (cached); the reader window 305 ms.
  - Stack and scratch files removed.
- Hermetic e2e under the V2 host lock (`CI=1`): the four `design-0143` workout specs, 11 passed.

## Repair round 3 (2026-12-07)

Verify `logs/TASK-012-a1-r2-c48b0eda-…-verify.log`: the task check on its own passed 28/28 on the
hosted backend. Inside `npm test`, 8 cases failed:

- 4 in TASK-008's reader file: two 60 s timeouts and two `read A failed … 57014`.
- 3 of mine, on ordinary calls: `refresh_timeout`, `accept 2026-11-11 … 57014`, and
  `as intended at start … 57014`.
- 1 of mine, the equivalence case: a ZodError with every field undefined.

**Cause.** vitest ran the backend files (TASK-002's `v4-rls`, TASK-008's reader and this task's) in
parallel against one small hosted instance. That instance's `authenticated` role cancels a statement
at 8 s, and it is also the live project. The combined load timed out ordinary calls. The ZodError was
my equivalence case parsing a failed `session_as_performed` body without checking `ok` first.

**Change.**

1. `vite.config.ts`: the `test` block now defines two projects. Both extend the shared settings
   (jsdom, the setup file, plugins).
   - **`unit`** collects `src/**/*.test.{ts,tsx}` except `src/**/*.integration.test.{ts,tsx}`, with
     its parallelism unchanged.
   - **`backend-integration`** collects only `src/**/*.integration.test.{ts,tsx}`, with
     `fileParallelism: false` and `sequence: { groupOrder: 1 }`. It runs one file at a time, after
     the unit group.
   - **The rule:** `*.integration.test.ts` is exactly the set of files that reach the disposable
     backend when `scripts/e2e/env.mjs` finds it (`describe.skipIf(!env.hasBackend)`). The other
     env-aware files use doubles.
   - **`include`/`exclude` are set per project only.** With them at the root, `extends` concatenated
     the root list into the integration project, which then collected every file twice (found
     before committing).
   - `package.json` is unchanged (`npm test` = `vitest run`); coverage stays at the root.
2. `v4-prepared-context.integration.test.ts`: every backend answer the case relies on goes through
   `okBody`. It fails with the status, code, message and recent timings before any body is parsed
   or compared. This covers the equivalence case's `session_as_performed`, the window read, the
   history ids, B's own records, every `complete_session_with_context` answer, the B-as-A refusals,
   the migration probe and the policy-change update.

No product code changed. No case, precondition or per-test timeout changed.

**Proof (local, no backend credentials).**

- **Collection.** `npx vitest list --json` before and after: 6835 tests in 293 files both times, the
  same multiset of (file, test). After: `unit` 6815 and `backend-integration` 20; the integration
  project holds exactly the three `*.integration.test.ts` files, and none of them is in `unit`.
- **Serialization.** A run of the three integration files plus two temporary 2 s sleepers per
  project (removed afterwards) gave these per-file start and end times from the JSON reporter:

  | File | Start | End |
  | --- | --- | --- |
  | Both unit sleepers (parallel) | 0.00 s | 2.00 s |
  | `v4-prepared-context.integration.test.ts` | 2.59 s | 4.65 s |
  | `v4-observation-reader.integration.test.ts` | 5.14 s | 5.16 s |
  | `v4-rls.integration.test.ts` | 5.57 s | 5.59 s |
  | Integration sleeper a | 5.95 s | 7.96 s |
  | Integration sleeper b | 8.32 s | 10.33 s |

  The integration files run one after another, never overlapping, after the unit group.
- **Checks.**
  - `npx vitest run src/data/v4-prepared-context.integration.test.ts --passWithNoTests=false`:
    14 passed, 14 skipped.
  - `npx vitest run src/state/v4-prepared-context.test.ts`: 24 passed.
  - `npx vitest run src/data/v4-observation-reader.integration.test.ts --passWithNoTests=false`:
    5 passed, 8 skipped.
  - `npm test`: exit 0, 293 files, 6835 passed, 32 skipped, in 63.95 s. These are the same counts as
    round 2.
  - `npx tsc --noEmit`, `npm run lint` (175 warnings, 0 errors), `npm run lint:ds`, `npm run build`:
    all exit 0.
  - `npm run gen:types -- --check`: current.
- **Flake.** The first `npm test` of this round failed 3 UI cases in `src/ui/block-panel.test.tsx` and
  `src/ui/ladder-rungs.test.tsx` (elements not found in time). The host's load average was 117 from
  other worktrees' suites. Both files then passed alone (21/21), and the next full `npm test` passed
  unchanged.

## Attempt 2 (2026-12-07)

**Why.** Attempt 1 (branch `v2/clear-workout-v4-20261203/task-012-a1`, head `6a8c2d46`) passed
verification on the hosted backend (task check 28/28, `npm test` 6867/6867) and was accepted by the
independent review on all five criteria. Delivery's rebase onto the integration head `b54691d8`
(TASK-007 and TASK-016 merged) then conflicted in `src/state/README.md` only. The repair allowance
was used up, so V2 issued attempt 2. The work is not redone.

**Brought over.** Attempt 1's four commits, cherry-picked in order onto `b54691d8` (linear history,
so a later rebase onto the same base is a no-op):

| Attempt 1 | Attempt 2 | Commit |
| --- | --- | --- |
| `7c989895` | `d8efe622` | prepared training context refreshed in the saving call |
| `91e9861d` | `7ec2d9fe` | repair 1: bounded, retried evidence reads |
| `f2e89a0a` | `795bca90` | repair 2: one-request window read |
| `6a8c2d46` | `7c56ace0` | repair 3: backend integration files run one at a time |

Design, tests, `vite.config.ts` project split and migration 32 are unchanged. The migration is
byte-identical: `supabase/migrations/20261207000032_prepared_context_refresh.sql` sha256
`32fc8e7cb48cc17b41758c7905cb098043fdc405b606cde74fbbdf4156ac8543` (already applied to the hosted
backend; not re-applied).

**Resolved.** Only the first commit conflicted, only in `src/state/README.md`: TASK-016 and this task
each appended a section after TASK-008's "Confirmed observation evidence". Both are kept, TASK-016's
"Guides on Review and Workout, and section regeneration" first, then this task's "Prepared training
context". No text in either was changed.

**Auto-merged overlaps, checked by hand.**

- `src/state/swap.ts`: TASK-016 added `swapInComposition` and the rehearsal move; this task only
  exports `SECTION_FUNCTION`. Both present.
- `src/state/schemas.ts`: TASK-016's section-regeneration schemas and TASK-007's
  `historySessionRowSchema` sit beside this task's refresh schemas; no shared names.
- `docs/specs/V4_ADDITIVE_CONTRACTS.md`: this task's "Producer (TASK-012, migration 32)" paragraph
  sits beside TASK-007/016's edits.
- `src/data/v4-program-resolution.test.ts`: TASK-007's edits (no intensity on a recommendation,
  prompt 5.8.0) and this task's later-migration check are separate cases.

**Interactions without a conflict, checked.**

- TASK-007's history read now embeds `workout_sections(section_type)` and the reader's page rows
  are `HistorySessionRow`. The refresh does not read through that page (its own window-tree read,
  repair 2). TASK-008's reader still does, but it uses the page rows only to pick completed sessions
  and to date the window, so the embedded section types change nothing there.
- TASK-007 now saves `request_meaning` on V4 sessions, and TASK-016's block-less guide sections
  carry `preparation_guide`. The window tree reads `*`, and both columns parse as
  `storedV4Document` (`z.unknown().optional()`). A block-less section adds no blocks, so it adds no
  evidence, pattern or core to a record or the summary.
- TASK-007/016 changed nothing in `src/data/workout.ts`, `src/data/sessions.ts`,
  `src/state/set-logging-provider.tsx` or `src/app/auth-client.ts`, the files this task's saving
  path changes.
- TASK-007/016 added no `*.integration.test.ts` file and no backend-reaching test. The backend
  project in `vite.config.ts` still holds exactly the three files.

**Verification (local, no backend credentials).**

- `npm ci`: exit 0.
- `npx vitest run src/data/v4-prepared-context.integration.test.ts --passWithNoTests=false`: exit 0,
  14 passed, 14 skipped (28). The backend cases skip here; the controller runs them in verify.
- `npx vitest run src/state/v4-prepared-context.test.ts`: exit 0, 24 passed.
- `npm test`: exit 0, 296 files, 6869 passed, 32 skipped (6901), 80.74 s.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 175 warnings. None are in a file this task changes.
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0, `src/data/database.types.ts` is current.

No older test was updated or deleted in attempt 2. The UAT list above is unchanged.

**Attempt 2, repair round 1 (test support only).** The review found that TASK-016's synthetic e2e
harness `e2e/support/v4-offline-generation.ts` forwarded `complete_session` but not
`complete_session_with_context`. Finish got the harness's 503 PGRST000, which is not "no such
function", so the client did not fall back. ENTRY-015 in `e2e/v4/task-016-guides.spec.ts` then
stayed on `/workout` at line 342 whenever no backend was configured. CI's Preview E2E runs that way.
The harness now forwards `complete_session_with_context` to the store's `complete_session` with
`p_training_context` removed. That is how attempt 1's design-0143 stubs answer: like a database with
migration 32 that completes the session and says nothing about the refresh. Its `training_contexts`
and `exercise_pattern_weights` reads were already empty reads. No product code changed.

Other e2e stubs searched:

- The four design-0143 workout specs and `refinement/task-047` already accept the new call.
- `task-040-lifecycle`'s Finish fault uses the glob `rpc/complete_session*`, which also matches the
  new call.
- The TASK-007/010 v4 stubs never finish through the UI.
- Nine UI stubs answer `mutate_set_observation` but not `mutate_set_observation_with_context`. They
  are left as they are, as attempt 1 left `workout-circuit`. The client sends the with-context call
  only for a queued set from a session other than the open workout (`set-logging-provider.tsx`),
  and none of these single-session stubs queues one.

Results (synthetic mode, V2 host lock):

- `npx playwright test e2e/v4/task-016-guides.spec.ts --project=mobile`: 2 passed. With the fix
  stashed, ENTRY-015 failed at line 342 (Received `/workout`).
- `e2e/v4/task-009-composition.spec.ts`, the harness's only other user: 3 passed.
- `e2e/v4/task-017-sections.spec.ts` does not exist on this base.
- `npm test`: exit 0, 296 files, 6869 passed, 32 skipped.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 175 warnings.

## Next action

Controller: run the brief's commands with the backend credentials (the 14 backend cases are the
completion evidence), then the independent review and delivery onto `b54691d8`. Migration 32 is
already on the hosted backend and has not changed.
