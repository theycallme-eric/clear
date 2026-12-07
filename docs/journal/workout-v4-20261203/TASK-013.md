# TASK-013 — Bounded prepared-context lookup and compact generation input (#777)

Body `clear-workout-v4-20261203`, attempt 1, base `fcbfa36e`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-013 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-013, AC-V4-013-01 … 04 (foundation provider for JOURNEY-007 and JOURNEY-012). S2 chain: after
TASK-007. Generate reads TASK-012's stored prepared context once, bounded, as the caller, and puts
only relevant structured guidance and the compact summary in the request under a declared,
versioned maximum that the existing strict assembled-prompt check covers. Lookup latency, added
bytes and end-to-end time are measured separately. Pending, stale, failed or invalidated context
never yields a new increase, and a lookup error never blocks Generate.

RUNNING-SUMMARY carry-overs handled here:

- Prompt-size headroom (162 bytes with a 6-session context): met with a bounded block, see "Bound".
- `preparedMovementGuidance`'s 14-days-from-reference approximation: closed. Each movement record now
  carries TASK-011's own `increaseValidThrough` (`increase_valid_through`), and the fallback honours an
  increase only through that date.
- Recovery applies the engine's hold; pending/failed records never yield a new increase.

## Design

### The lookup (`supabase/functions/_shared/prepared-context.ts`)

- One `GET /rest/v1/training_contexts` with the caller's token and the anon key, so RLS is the
  authority. The query (`preparedContextQuery`, `src/state/v4-generation-context.ts`):
  - `user_id=eq.<caller>`;
  - `or=(context_key.eq.session_summary,and(kind.eq.movement,exercise_id.in.(…),equipment_used.in.(…)))`
    — the summary, plus the movement records of the request's candidates (ids and usable equipment)
    in the sections TASK-011's engine decides for (`NUMERIC_GUIDANCE_SECTIONS`: primary_lift,
    accessory, carries, core, stability_balance; held to `contextExclusions` by test);
  - `order=kind.desc,updated_at.desc,context_key.asc` (summary first, so the row bound never cuts it);
  - `limit=40`; a 3 s abort.
- It reads stored records only. It does not read history, evidence or reconstructions, run the
  engine, refresh, write, wait for or poll a rebuild, or make any model call.
- Rows are parsed one by one (`trainingContextRowSchema`). Unreadable rows and rows whose
  `user_id` is not the caller's are left out. More than 40 rows, a non-array, non-JSON, 4xx/5xx,
  transport error, timeout or a throw is an error. `readPreparedContext` logs it and composition
  uses the ordinary baseline (`PREPARED CONTEXT none`).
- Wiring:
  - `performGeneration` runs the lookup as soon as the candidates resolve, beside the other reads
    (`constraints`, history, anchors, conditioning, provenance). It is never run for a refused request.
  - `performSwap` and `performSectionRegeneration` run the same lookup, scoped to their one section.
  - Both `createGenerationDatabase` and `createSwapDatabase` mount it as `trainingContext(userId, scope)`.

### The compact input (`compactTrainingContextFor`)

- Summary: only a `ready` record under `v4-prepared-summary.1` with a readable payload; only its
  sessions and periods from the last 14 days before the request's day, the newest 3 sessions and 2
  periods. Nothing recent → no summary (ordinary baseline).
- Movements: a record is relevant only when its exercise is a candidate in the section its
  `context_key` names, with usable equipment. Each record goes through `preparedMovementGuidance`
  (the request's day, its Recovery). Defaults are left out. A held reference is passed with
  `decision: null`. Several records for one movement, equipment and section (another format, unit or
  band) keep the one with the newest evidence. Section order, then id; at most 3.
- TASK-002's `compactTrainingContextSchema` gains an optional `context_key` on movement entries; the
  lookup always sets it.

### The one fallback (`preparedMovementGuidance`, moved to `src/state/v4-generation-context.ts`)

TASK-012's function, moved so the Edge Functions can import it, and re-exported unchanged in name from
`src/state/v4-prepared-context.ts`. Changes:

- an `increase` is honoured only through `payload.increase_valid_through` (TASK-011's
  `increaseValidThrough`). After it → hold the reference (`increase_expired`). A record without the
  date (written before this task) → hold (`increase_unverified`).
- `{ recovery: true }` → an increase becomes the hold at the reference (`recovery`), as the engine
  gives with `recovery: true`.
- Unchanged: failed → reference; older policy → reference; pending, invalidated, unreadable, `none` →
  defaults.

The producer (`movementRecord` in `src/state/v4-prepared-context.ts`) now writes
`increase_valid_through: outcome.increaseValidThrough` (null for other kinds). The payload schema
gains it as an optional key; migration 32 is shape-agnostic, so no SQL changed. A record is rewritten
with the key at its context's next refresh.

### The request (`prompt.ts`, prompt 5.9.0)

`PREPARED CONTEXT` keeps TASK-009's summary format unchanged, then (when there is guidance):

```text
movement | equipment | section | reps | load decision
back-squat | barbell | primary_lift | 5 | increase
```

- `reps` is the record's rep band (`5`, `8-12`); `load decision` is `increase` (ready, current, inside
  the engine's date, not Recovery), `hold` (hold, recognized higher actual, or a held reference) or
  `decrease`. Never a load, unit or per-hand. An entry that is not `ready` is `hold` at most.
- Guidance is stated only for entries whose context key parses and whose movement is a candidate of
  this prompt in that section (a swap prompt shows only its section).
- With no summary but guidance, the heading is plain `PREPARED CONTEXT`.
- The system prompt is byte-identical; request keys and the output contract are unchanged.

### Bound (`PREPARED_CONTEXT_BOUND`, `v4-prepared-context-bound.1`)

| Bound | Value |
| --- | --- |
| Whole `PREPARED CONTEXT` block | 600 bytes |
| Rows read per lookup | 40 |
| Lookup time | 3,000 ms |
| Summary recency | 14 days before the request's day |
| Summary sessions / periods | 3 / 2 |
| Movement rows | 3 |

The serializer never exceeds 600 bytes. If a block still would (long identifiers), it leaves out
movement rows from the last, then the oldest sessions, then the oldest periods.

### Measurement (AC-03)

- `performGeneration` logs `preparedContextCost: { bound, lookupMs, addedBytes, movements }` in
  "generation context resolved" and "generation complete", beside the existing end-to-end
  `elapsedMs` and `promptBytes`. `lookupMs` times only the lookup; `addedBytes` is the block's bytes
  over `PREPARED CONTEXT\nnone`. No key contains a logger denylist fragment (`session`, `token`).
- The backend case prints the hosted lookup latency with the source commit (see Verification).
- Nothing claims the lookup costs nothing or makes Generate quicker (a test scans the new module, the
  lookup, `PROMPT_v4.md` and this note for such a claim).

## Changes

- New: `src/state/v4-generation-context.ts`, `src/state/v4-prepared-versions.ts` (the advisory and
  summary policy versions, Deno-importable; `v4-advisory-policy.ts` and `v4-prepared-context.ts`
  re-export them), `supabase/functions/_shared/prepared-context.ts`.
- `src/state/schemas.ts`: optional `increase_valid_through` (movement payload), optional
  `context_key` (compact movement entry).
- `src/state/v4-prepared-context.ts`: producer writes the engine's date; guidance and the summary
  version re-exported.
- `src/state/v4-contracts.ts`: its two import specifiers are now `.ts` (Deno-importable); no
  behaviour change.
- `src/state/composition-policy.ts`: `readPreparedContext` also treats a lookup that throws as
  unavailable.
- `supabase/functions/_shared/generate.ts`, `swap.ts`, `prompt.ts` (5.9.0) as above.
- Test support: `src/test/v4-generation-context-fixtures.ts` (new);
  `src/test/generation-reliability/composition-lane.ts` answers `training_contexts` with `[]`.
- Docs: `docs/specs/generation/PROMPT_v4.md` (5.9.0 note, §1, §3),
  `docs/specs/generation/GENERATION_CONTRACT.md`, `docs/specs/V4_ADDITIVE_CONTRACTS.md`,
  `src/state/README.md`, `supabase/functions/README.md`, `PROJECT_MAP.md` (new data flow).
- No migration, no SQL, no UI, no gallery state (no visual change).

## Tests

- `src/data/v4-generation-context.test.ts` (new, 23 cases, the brief's first check): the shipped
  pipeline over an offline PostgREST stand-in that answers the lookup's own filters, with a recorded
  model reply.
  - AC-01: one GET, caller's bearer + anon key, `user_id`, `limit=40`, ids and equipment of the guided
    candidates only; the only request added to a generation without the lookup; nothing reads
    `session_as_performed`, set logs or writes context; one model call; read after the candidates;
    all-pending → one read then baseline; source scan (no engine, evidence, refresh, write or
    model import); swap/section read scoped to one section; `NUMERIC_GUIDANCE_SECTIONS` equals the
    engine's own.
  - AC-02: exact compact context and exact request block; irrelevant records (not offered, wrong
    section, unusable equipment, malformed key) left out; no load, unit, URL, table or
    "open/fetch/query/report" in the block or system prompt; declared versioned maximum never
    exceeded by an adversarial context; recency and caps; 41 rows refused; foreign rows ignored.
  - AC-03: with a test clock (candidates 120 ms, lookup 35 ms, model 2,000 ms) the log carries
    `lookupMs: 35`, `addedBytes` = block − `none`, and `elapsedMs` 155 / 2,155 separately; the logged
    bytes equal the bytes sent; empty and unwired cases; no-claim scan.
  - AC-04: guidance table (engine date, day after, missing date, Recovery, failed, pending,
    invalidated, older policy); TASK-012's gap closed through the real producer and engine (curls
    3 × upper target then a 10-rep success: `increase_valid_through` 2026-11-21, reference 2026-11-11;
    held on 11-22 and 11-25 where the old rule said increase); no variant ever states an increase in
    the compact input or the request, with or without Recovery; summary statuses and staleness →
    baseline; JOURNEY-012 failed → `hold`, pending → nothing; refusal, 500, transport, non-JSON,
    non-array, hang (timeout) and a throw all compose on the baseline with a warning.
- `src/data/v4-generation-context-size.test.ts` (new, 6 cases, the brief's second check): finds the
  strict check through TASK-001's record and proves it unweakened (anchors, 14,661, 256, ladder
  expression, assertion verbatim), then holds to its bound: the request with the representative
  context; the request with a block of the declared maximum; an adversarial context through the real
  serializer. Prints the byte numbers.
- `src/data/v4-generation-context.integration.test.ts` (new, 5 backend cases,
  `describe.skipIf(!env.hasBackend)`, users `clear-e2e-v4t013-…-a/b`, deleted afterwards): A's rows
  inserted by A; A's lookup returns the summary first, never the not-offered or trap-bar rows, and
  equals the offline result; B's token and anon read none of A's; B reads only B's; failed / pending /
  invalidated / lapsed / Recovery never an increase; swap read scoped; 5 timed lookups printed with
  the commit.

### Mutation checks (each restored and confirmed identical)

15 mutations, all killed by the two task checks plus TASK-012's state test: legacy increase honoured
(2 failed), expiry ignored (5), Recovery ignored (2), failed gives decision (4), no byte guard (2),
section ignored (8), recency ignored (9), `maxBytes` 700 (2), foreign rows read (1), failed record's
word from its decision (1), no timeout (1), producer omits the engine date (4), lookup timed as the
whole generation (1), lookup unscoped (1), no row bound (1).

### Older tests updated (for Eric's UAT)

None skipped or deleted.

- Prompt version 5.8.0 → 5.9.0 (version wording): `src/test/generation-prompt.test.ts` (also asserts
  the spec's 5.9.0 note), `src/data/v4-composition-policy.test.ts`,
  `src/data/v4-program-resolution.test.ts`, `src/data/v4-conditioning-modality.test.ts`,
  `src/data/v4-intensity-separation.test.ts`.
- `src/state/v4-prepared-context.test.ts` (TASK-012, saved record shape): the exact squat payload
  gains `increase_valid_through` equal to the engine's own value (asserted `2026-11-23`), and the
  payload key list gains the key. **Flag:** a saved-data test extended for the new key, not weakened.
- `src/test/generation-intent-contract.test.ts` "logs elapsed milliseconds…": the injected clock is
  read twice more around the lookup, so `elapsedMs` 7 → 21 and 14 → 28, and the case now also asserts
  `lookupMs: 7`. **Flag:** a behaviour test's numbers moved by the new measurement.

## Failures and corrections

- First run: 8 failures, all expected — 5 version assertions, the spec version line, and TASK-012's
  two exact-payload cases (new key). Updated as listed.
- Full unit run then failed one case (`generation-intent-contract`: clock readings); updated as listed.
- `insertAs` takes one row, so the backend seed inserts row by row (tsc caught it). `no-console` in
  tests → `process.stdout.write`. ESLint `no-fallthrough` on a comment between empty cases in the lane
  double → comment moved above the group.
- Design correction while sizing: TASK-009's summary format at 6 sessions (483 bytes) left no room
  for movement guidance under the strict bound. Rather than change TASK-009's format or the bound,
  the lookup caps the summary at the newest 3 sessions / 2 periods of the last 14 days and 3 movement
  rows, and the block at 600 bytes.
- A test helper used a default parameter for "absent date", which JavaScript applied to `undefined`;
  replaced with an explicit `'absent'` marker.

## Verification (exact)

Candidate commit `5317239a` (code and tests; this note is committed after it).

- `npm ci`: exit 0.
- `npx vitest run src/data/v4-generation-context.test.ts --passWithNoTests=false`: 23 passed.
- `npx vitest run src/data/v4-generation-context-size.test.ts --passWithNoTests=false`: 6 passed.
- `npx vitest run src/data/v4-generation-context.integration.test.ts`: 5 skipped (no backend
  credentials here; **not proof**).
- `npm test`: exit 0, 299 files (298 passed, 1 skipped), 6899 passed, 37 skipped (TASK-002's 10,
  TASK-008's 8, TASK-012's 14 and this task's 5 backend cases).
- `npx tsc --noEmit`: exit 0. `npm run build`: exit 0. `npm run lint:ds`: exit 0. `npm run lint`:
  exit 0, 0 errors, 175 warnings (none in a changed file). `npm run gen:types -- --check`: current.
- **Local real-stack rehearsal (not the hosted backend):** throwaway
  `supabase/postgres:17.6.1.167` with migrations 1–32 and the catalog seed, `auth.uid()` replaced by
  the hosted definition (container only), behind `postgrest:v14.1`, users in `auth.users`, tokens
  signed locally. A scratch copy of the backend file, changed only to mint tokens locally and route
  `/rest/v1/` to PostgREST: **5 passed** — the real server accepts the lookup's `or`/`and`/`in`
  filter, returns 9 rows (summary first; bench press and trap-bar deadlift not returned), RLS gives B
  and anon nothing of A's. Scratch file, containers and network removed.
- Edge import graph from both `index.ts` files: every specifier this task adds is explicit `.ts`.
  (Three older extensionless imports in that graph — `src/data/auth.ts`, `src/state/block-completion.ts`,
  `src/state/workout-progress.ts` — predate this task and are untouched.)

### Measurements (source commit `5317239a`)

| Measure | Value | Where |
| --- | --- | --- |
| Strict bound (unchanged) | 15,653 bytes | `generation-prompt.test.ts` |
| Fixture request, no context | 15,029 bytes | size test |
| Representative block (3 sessions, 2 periods, 3 movement rows) | 566 bytes; adds **545** | size test |
| Fixture request with it | 15,574 bytes (79 under the bound) | size test |
| Worst case: block at the 600-byte maximum | adds **579**; 15,608 bytes (45 under the bound) | size test |
| Lookup latency, local real stack (5 runs) | 2 ms median, 2–15 ms | rehearsal; not hosted |
| Lookup response, local real stack | 9 rows, 13,942 bytes | rehearsal |
| Offline pipeline, in-memory stand-in, recorded model reply (25 runs) | lookup 0.26 ms median; end to end 0.81 ms with lookup, 0.42 ms without | scratch run; no network, no inference |

The hosted lookup latency is printed by the backend case (`TASK-013 prepared-context lookup on the
disposable backend`, with `commit`) when the controller runs it. Real end-to-end Generate time
(with model inference) is logged by every real generation (`elapsedMs` beside
`preparedContextCost`) and was not measured here: no paid call is allowed in this task. Nothing here
says the lookup makes Generate quicker.

## Open assumptions (for review / Eric)

- **The bound's numbers are engineering choices [inferred]:** 600 bytes, 3 sessions, 2 periods, 14
  days, 3 movement rows, 40 rows, 3 s. Together they fit the unchanged strict bound with 45 bytes to
  spare at the worst case. Any later S2 task that grows the fixture prompt by more than 45 bytes must
  shrink this bound or ask Eric about the strict bound.
- **"Recent" = the 14 days before the request's day [inferred],** two of the summary's own periods.
  A summary with nothing that recent is the baseline. The prompt carries no request date, so without
  this the model could read a months-old context as recent.
- **Movement guidance is direction only** (increase / hold / decrease), with the section and rep
  band, never a load (consistent with "code fills every load" and TASK-009's test).
  `recognized_higher_actual` is stated as `hold` (both suggest the reference) [inferred]. The system
  prompt does not tell the model what to do with it; whether the model reuses the rep band is not
  checked (that needs model output — TASK-021's one live call).
- **A failed summary is not used** (baseline) [inferred]; a failed movement record holds its
  reference (TASK-012's rule).
- **Records written before this task** carry no `increase_valid_through`; their increase is held
  until that context's next refresh [inferred; only the test backend holds such records].
- **The lookup waits for the candidates** (it needs their ids), so it adds one round trip after the
  candidate read, overlapping the other reads. Measured and logged, not claimed free.
- The swap and section paths read the context too but log no cost line (AC-03 names Generate).
- TASK-014 should read records through `preparedMovementGuidance` / `compactTrainingContextFor`
  (one reading). Generation's acceptance does not carry the decision; that is TASK-014's.

## Repair round 1 (2026-12-07, test-only)

Verify `logs/TASK-013-a1-r0-8a3191d3-…-verify.log`: both task checks and this task's 5 backend cases
passed on the hosted backend. `npm test` failed one case in TASK-008's
`src/data/v4-observation-reader.integration.test.ts` ("isolates each user under RLS…", line 839). There, a raw
`admin.rpcAs('session_as_performed', …)` call got 500 instead of 200.

**Cause.** On the hosted backend, `session_as_performed` sometimes passes the `authenticated` role's
8 s statement timeout (57014, answered 500). The product's reads retry this (`src/data/read-retry.ts`,
TASK-012); the tests' own raw admin-client calls did not.

**Fix (test code only; no product code, no assertion changed).**

- New `src/test/retrying-admin-fetch.ts`: `retryingAdminFetch(readOnlyRpcs)`.
  - `GET`/`HEAD` and `session_as_performed` go through `read-retry.ts`'s own `retryingReads`.
  - Other read-only (`stable`) RPCs the caller names are retried the same way: up to 3 tries,
    500/502/503/504 or a dropped connection, 500 ms then 1 s pauses.
  - Writes, unnamed RPCs and any 4xx go out once.
  - It retries any of those statuses, as `read-retry.ts` does, not only bodies carrying 57014.
- `src/test/retrying-admin-fetch.test.ts`: 4 offline cases.
  - Covered: retried reads, the three-try limit, a named RPC, writes and 4xx never retried, and the
    real admin client using the transport.
  - Mutation checks: no named RPCs (2 failed), every RPC retried (1 failed), retrying on any non-4xx
    (1 failed).
- Wired as the admin client's `fetch` in three files:
  - `v4-observation-reader.integration.test.ts`: `selectAs`, both `rpcAs('session_as_performed')`
    calls and `rpcAs('anchor_evidence')`. Writes go once.
  - `v4-rls.integration.test.ts`: `selectAs`, `selectAsService` and `rpcAs('session_snapshot')`.
    `persist_session`, inserts, updates and deletes go once.
  - `v4-generation-context.integration.test.ts`: the admin client's `selectAsService`. The lookup's
    recording transport also retries beneath the record, so one recorded request is still one lookup
    request; the seed inserts go once.
- Follow-up on the coordinator's request: TASK-012's `v4-prepared-context.integration.test.ts` now
  uses the same transport for its admin client.
  - Retried: `selectAs` (the window read, history ids, and B's and anon's `training_contexts` reads)
    and the equivalence case's `rpcAs('session_as_performed')`.
  - Once: the saving calls (`complete_session_with_context`, `mutate_set_observation_with_context`),
    `apply_training_context_refresh`, and the `insertAs` / `updateAs` / `deleteAs` writes.
  - Unchanged: every assertion, including the `okBody` checks. The product clients' own transport is
    untouched; their reads already retry.
  - `npx vitest run src/data/v4-prepared-context.integration.test.ts --passWithNoTests=false`: 14 passed,
    14 skipped.
  - `npm test`: exit 0, 300 files (299 passed, 1 skipped), 6903 passed, 37 skipped.
  - `npx tsc --noEmit`: exit 0.
  - `npm run lint`: exit 0, 0 errors, 175 warnings (none in a changed file).

**Verification (exact; no backend credentials here, so backend cases skip and are not proof).**

- `npx vitest run src/data/v4-observation-reader.integration.test.ts --passWithNoTests=false`:
  5 passed, 8 skipped.
- `npx vitest run src/data/v4-generation-context.test.ts --passWithNoTests=false`: 23 passed.
- `npx vitest run src/data/v4-generation-context-size.test.ts --passWithNoTests=false`: 6 passed.
- `npx vitest run src/data/v4-rls.integration.test.ts src/data/v4-generation-context.integration.test.ts`:
  1 passed, 15 skipped.
- `npm test`: exit 0, 300 files (299 passed, 1 skipped), 6903 passed, 37 skipped.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 175 warnings (none in a changed file).

## Next action

Controller: run the brief's commands with the backend credentials. The 5 backend cases in
`src/data/v4-generation-context.integration.test.ts` (run inside `npm test`'s backend-integration
project) are the real-backend evidence, and their output line records the hosted lookup latency with
the commit. Then the independent review.
