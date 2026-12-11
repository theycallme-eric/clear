# TASK-008 — Confirmed observation evidence reader (#772)

Body `clear-workout-v4-20261203`, attempt 1, base `8817e49d`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-008 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-010, AC-V4-010-01 … 04 (foundation provider for JOURNEY-007 and JOURNEY-012): a bounded,
user-scoped, read-only reader of final confirmed observation revisions with their immutable
prescription context. It fills the recorded `anchor_evidence` gaps (no categorical Effort, no
correction identity, no range/structure context) without changing anchor semantics, consumes
TASK-030's field matrix and TASK-031/047 readback and TASK-032/048 recovery interfaces, and adds no
writer, no migration and no logging path.

## Changes

- `src/state/v4-observation-evidence.ts` (new, pure) — the derivation from `session_as_performed`:
  - `OBSERVATION_CONTEXTS` (TASK-030's 16 moment ids, kept equal to `LOGGING_MOMENT_IDS` by test;
    restated because the matrix module must stay out of the shipped graph) and
    `CONTEXT_TREATMENT` (per context: sources, measurement or not, working-capacity and
    comparable-load ceilings, round identity).
  - `EVIDENCE_SOURCES`: every column TASK-030's matrix names for the evidence tables, mapped to the
    evidence field that carries it, or refused with a reason (`rest_days.note`).
  - `observationEvidence` / `sessionEvidence`: completed sessions only, newest first. Per block: the
    format family (the shell's ladder override), the result (`BlockResultObservation`, with block
    Effort beside legacy `perceived_effort`), `performance` (`recorded` / `skipped` /
    `not_recorded`) and `time` (`scheduledSeconds` from the prescription; `performedSeconds` only
    when measured; EMOM `schedule_assumed`). Per prescription: exercise, equipment, role (section
    type), modality, target, prescribed load and accepted target through TASK-002's readers,
    lineage, execution status, the movement note verbatim, `SetCoverage` (working / warm-up /
    extra / unmeasured / absent set numbers) and its observations. Per set: id, `revision`
    (migration 28), `mutationId`, `corrected`, set number, round (superset only), context, reps,
    seconds, distance with unit, load with its stamped unit, `measured`, Effort, numeric RPE as
    stored, and `Eligibility` (`class`, `workingCapacity`, `comparableLoad`, `exclusions`). MIG-B
    movement results carry their recorded round and are never comparable load.
  - The anchor rule set is kept as named exclusions (`warmup_set`, `preparation_section`,
    `recovery_section`, `conditioning_format`, `conditioning_section`, `superseded_prescription`,
    `deload_session`, `recovery_session`) plus the ordinary single-load scope (`not_reps`,
    `unloaded` via TASK-030's `loadApplies`, `sequence_target`, `power_role`).
  - `setEvidence`, `evidenceIdentities` (feeds TASK-002's `canonicalEvidence` / `evidenceDigest`).
- `src/data/v4-observation-reader.ts` (new) — `createObservationReader({ auth, supabase }).read(userId,
  { limit, offset })`: HIST-01's history page (default 30, max 60 sessions), `session_as_performed`
  for each completed session (four at a time, fail closed), `readRestDays` kept to the window's
  dates. Refuses an out-of-range window and an anonymous caller before any request.
- `src/state/schemas.ts` — additive `performedEvidenceSchema` / `PerformedEvidence`: the
  reconstruction with the session's `is_deload` kept (the shared row schema strips it). Required,
  not defaulted.
- Docs: `src/data/README.md`, `src/state/README.md`, `PROJECT_MAP.md` (one paragraph: the new read
  path beside the anchor read).

No migration, no writer, no RPC, no change to `anchor_evidence`, `src/state/anchors.ts` or any
existing reader. No existing test was changed or deleted; nothing for UAT on look or wording.

## Tests

- `src/state/v4-observation-evidence.test.ts` (new) — 23 offline cases over fixtures parsed with
  `performedEvidenceSchema`, grouped by AC-V4-010-01 … 04 plus session context (deload, legacy and
  V4 recovery, completed-only, rest days, format families).
- `src/data/v4-observation-reader.integration.test.ts` (new, the task check):
  - offline (5): the probe sessions are valid acceptances; `EVIDENCE_SOURCES` equals TASK-030's
    delivered fields for the evidence tables; the reader and derivation contain no writer, draft,
    queue or timed-results import and call only `session_as_performed`; `anchor_evidence`'s last
    definition is still migration 14 with its 11 typed columns; out-of-range windows and an
    anonymous caller are refused with nothing sent; a rehearsal over the migration-transcribed
    logging double where the product's writers insert, replay, correct, clear and retry, and the
    reader sends only `GET /workout_sessions`, `POST /rpc/session_as_performed`, `GET /rest_days`
    (and no reconstruction for an active session).
  - disposable backend (8, `describe.skipIf(!env.hasBackend)`): users `clear-e2e-v4t008-…-a/b`,
    deleted afterwards. A's sessions are written through `createWorkoutClients` (`persist_session`,
    `start_session`, `mutate_set_observation` insert / replay / correct / replayed correct / clear,
    `block_results` with a refused retry, `block_movement_results` with a retried write, the swap,
    the movement note, `complete_session`), the debrief and `mark_rest_day`: one full-spread
    session, one deload, one abandoned; B has one session. The only direct write is marking the
    plank `skipped` as its owner (the data model's status; no shipped screen writes it). Cases:
    AC-01 final revisions and immutable context; AC-02 the 16 contexts; AC-03 null/zero/unmeasured/
    absent, Effort, RPE, counted-once revisions and a stable evidence identity; AC-04 measured
    time only; deload and abandoned handling; RLS — B reading A's id gets nothing, B's own read has
    no A row, `session_as_performed` answers null to B, B's direct reads of A's set, sessions and
    rest day are denied, anon is refused, A's evidence identity unchanged; anchor semantics —
    `anchor_evidence` rows still have exactly the 11 columns, and every comparable-load set is an
    anchor row with the same final values (the circuit set is an anchor row but not comparable
    load here).

### Mutation checks (each restored, confirmed with `cmp`)

Circuit removed from conditioning formats → 1 failed (after adding the accessory-circuit case);
reps filled from the target → 1 failed (after adding the load-only-set case); load filled from
`load_value` → 3 failed; deload ignored → 1; recovery ignored → 1; superseded counted → 1 (after
adding the offline superseded assertion); warm-up flag ignored → 1; scheduled time counted for an
unperformed block → 1; EMOM schedule read as measured → 2; a circuit ordinal read as a round → 1;
a category turned into RPE → 1; abandoned sessions read → 1; the reader fetching non-final
sessions → 1 (after asserting no reconstruction request for an active session).

## Failures and corrections

- First mutation pass: three mutations survived offline (circuit outside a conditioning section,
  a reps fill hidden by a range target, a superseded prescription counted — that one only had a
  backend assertion). Added the three offline cases above; all now fail as they should.
- The reader's completed-only filter was masked by the derivation's own filter; the double
  rehearsal now asserts that no reconstruction is requested for an active session.
- In the double rehearsal a mutation named `first` shadowed the `first(block)` helper; renamed.
- Anchor rows were first keyed by session/movement/equipment/set number, which collides when one
  movement appears in two blocks of a session (the superset squat and the circuit squat); the key
  now includes the logged instant.
- Local Docker/Supabase use to rehearse the backend half was refused by the permission system; the
  backend cases were not run here. Their payloads are checked offline (probe acceptances parse with
  `sessionAcceptanceSchema`), and every SQL path they use was read against migrations 3–31.

## Verification (exact)

- `npm ci` — exit 0.
- `npx vitest run src/data/v4-observation-reader.integration.test.ts --passWithNoTests=false` —
  5 passed, 8 skipped (no backend credentials in this worktree; **not proof** of the backend cases).
- `npx vitest run src/state/v4-observation-evidence.test.ts` — 23 passed.
- `npx tsc --noEmit` — exit 0.
- `npm run build` — exit 0.
- `npm run lint:ds` — exit 0. `npm run lint` — exit 0 (175 warnings, none in changed files).
- `npm run gen:types -- --check` — exit 0, "src/data/database.types.ts is current".
- `npm test` — exit 0: 284 files, 6610 passed, 18 skipped (TASK-002's 10 and this task's 8 backend
  cases).

## Open assumptions (for review)

- **Final means a completed session.** Active sessions can still be corrected and abandoned ones
  are not sessions anchor evidence knows the shape of, so neither is read (the
  `anchor_evidence` / `conditioning_history` precedent; BRIEF §5.1 refreshes after confirmed
  completion). A late original insert after completion is read like any other row.
- **V4 explicit Recovery is a recovery session** (`request_meaning.recovery`), excluded from capacity
  evidence like legacy `active_recovery` [inferred extension of the anchor rule].
- **Sets on a swapped-out prescription** are returned (the work is history) but excluded from
  capacity evidence, as EXE-06 excludes them from anchors.
- **Role is the section type.** No `session_function` is stored; `anchor` is a standard reps set in a
  `primary_lift` section. `skill_power`, pyramid/sequence targets, time/distance and unloaded work are
  working capacity but not ordinary comparable load. A circuit is conditioning by format wherever
  it sits; a standard block in a conditioning section is conditioning by role.
- **Cleared versus never logged.** Both are absent; the reader does not read
  `set_observation_mutations`. Clear/correction invalidation belongs to the refresh (TASK-012),
  driven by the write, not by this reader.
- **Movement, block and session notes are returned verbatim** and never parsed; a consumer must not
  turn them into values or send them to the model.
- The window is N+1 reads (one page, one reconstruction per completed session, one rest-day read),
  bounded at 60 sessions; lookup latency is measured by the generation-lookup task, not here.

## Repair round 1 — merge of TASK-005 (2026-12-07)

Review accepted the candidate (4/4; verify ran the backend cases, 13/13 passed). Delivery's rebase
conflicted because TASK-005 (PR #790) merged first, so `origin/build/workout-v4-2026-12-03`
(`4b5f25b7`) was merged in (a merge, not a rebase). The one conflict, `src/state/README.md`, keeps
both entries (TASK-005's program section, then this task's). Interaction check: the reader never
read a stored Goal or Experience. Its Recovery detection now calls TASK-005's `programOfSession`
(request meaning's `recovery`, else the legacy `active_recovery` snapshot) instead of a parallel
rule; the result is the same. Results on the merged tree:
- the integration test: 5 passed, 8 skipped (no credentials here);
- `src/state/v4-observation-evidence.test.ts`: 23 passed;
- `npx tsc --noEmit`, `npm run build`, `npm run lint:ds`, `npm run gen:types -- --check`: exit 0;
- `npm run lint`: exit 0, 175 warnings, none in changed files;
- `npm test`: exit 0, 285 files, 6617 passed, 18 skipped.

## Next action

Controller: run the brief's commands with the backend credentials; the eight backend cases are the
completion evidence for AC-V4-010-01 … 04 and the RLS denial. Then the independent review.
