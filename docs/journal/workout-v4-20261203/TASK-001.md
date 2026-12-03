# TASK-001 — Bind V4 baseline and route contract (#765)

Body `clear-workout-v4-20261203`, attempt 1, base `59defda5`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-001 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-001 (AC-V4-001-03, AC-V4-001-05, AC-V4-001-07): a read-only, committed V4 baseline record plus a
checker whose `--check` fails on a missing or incomplete record. No product behaviour, no incoming task
re-commissioned, no V1 Runner state touched, no backend connection.

## Changes

- `scripts/v4/v4-baseline.json` — the baseline record, bound to base `59defda5`:
  - signatures of the 11 required RPCs as the 31-file base migration chain leaves them (last
    definition, definition history, language, security, volatility, declared grants/revokes),
    their generated-types `Args`/`Returns`, and their callers;
  - the generate-workout request/response/error/acceptance/output fields, failure codes, Accept
    capabilities, prompt/contract versions, reads and persistence boundary;
  - the strict assembled-prompt size check location
    (`src/test/generation-prompt.test.ts`, describe "reviewed V3 budget and request isolation") and
    its bound, measurement (`measurePrompt`) and limits;
  - background-processing capabilities: available (transactional RPCs, triggers, idempotent
    mutation ledger, per-request edge functions, browser-bound set-log queue, keep-alive cron),
    absent (no extension, notify, job/queue/outbox table, webhook/schedule or prepared-context
    storage) and unverified (hosted extension availability, hosted parity, platform scheduling);
  - routes for Setup `/onboarding`, Settings `/settings` (+ `/settings/locations`,
    `/settings/formats`), Home `/`, Generate `/generate`, Review `/review`, Workout `/workout`,
    Summary `/summary`, History `/history` (+ `/history/:id`), with five reconciliations;
  - scope boundary (47 incoming tasks, none re-commissioned; V1 body untouched; no fixture controller
    in a product route; the 14 excluded items) and the controller-only credential boundary.
- `scripts/v4/verify-v4-baseline.mjs` — `--check` validates every required field, then re-derives the
  RPC signatures, generated types, router paths and contract fields from the base commit through
  `git show`/`ls-tree`/`grep` (reusing `statements()` from `scripts/gen-types/schema.mjs`) and
  re-reads all 95 anchors. It refuses to read any `.env*` path, opens no connection, and fails on
  UUIDs, emails, tokens, keys, hosted hosts or connection strings in the record. With no option it
  prints the derived base facts as JSON and writes nothing.
- `scripts/v4/verify-v4-baseline.test.mjs` — 94 node:test cases.

No existing test was changed or deleted. No product file changed.

## Failures and corrections

- First `--check` run: the fixture absence anchor `from '../dev/'` under `src/app/` matched two
  *test* files (`Generate.test.tsx`, `review-screen.test.tsx`). Tests are not product routes, so
  the anchor was narrowed to `src/app/router.tsx`, where product routes are declared.
- Wording corrections in the record before commit: the hosted-state sentence no longer implies the
  controller builds its backend from this chain (not verified), and the reload reconciliation now
  notes JOURNEY-001 reloads Home rather than /workout.
- Mutation cases each re-ran `git grep`; caching list/grep/ancestor results in the source object
  removed the repeated calls.

## Verification (exact)

- `node --test scripts/v4/verify-v4-baseline.test.mjs` — 94 pass, 0 fail, 0 skipped.
- `node scripts/v4/verify-v4-baseline.mjs --check` — exit 0: "V4 baseline: OK — 11 RPCs, 8 screens
  (5 reconciliations), the generate-workout contract, the prompt-size check location and 6
  background capabilities; 95 source anchors verified offline against base 59defda5."
- `npm run lint:ds` — exit 0.
- `npm run gen:types -- --check` — exit 0, types current.
- `npm run build` — exit 0.
- `npm test` — exit 0: 279 test files, 6516 tests passed.
- `npm ci` was run first in the worktree (exit 0).

## Open assumptions

- "Applied" means the base migration chain applied in order. Hosted application is evidenced in the
  repository only for migrations 29–30 (LIVE-PRE-1, `docs/journal/clear-refinement-20261103/TASK-015.md`);
  this worker did not verify hosted state.
- `save_favorite` declares no revoke from `public`/`anon`, unlike the other ten RPCs; its effective
  anon privilege depends on platform defaults and is recorded, not judged.
- Hosted availability of pg_cron/pg_net/Queues is unknown (the only capture is the stale
  2026-09-18 inventory); proving any background mechanism is controller work.
- The `--check` needs the base commit in the local git history (it fails closed otherwise).

## Next action

Controller verification and review. Later tasks (TASK-002, TASK-004 and others) read this record for
signatures, the prompt-size check and the actual routes; none of them re-runs this task's check.
