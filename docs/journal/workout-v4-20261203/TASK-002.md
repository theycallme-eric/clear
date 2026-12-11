# TASK-002 — Additive versioned contracts, migrations and legacy-compatible readers (#766)

Body `clear-workout-v4-20261203`, attempt 1, base `a6b5c7e0`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-002 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-002, AC-V4-002-01 … 04, as owner of shared surface S1: land every V4 additive schema/type change
first, with readers for legacy and new shapes, before any producer emits a new shape. Contract
document: `docs/specs/V4_ADDITIVE_CONTRACTS.md`.

## Representations chosen (what later tasks consume)

Four optional, versioned JSON documents, each under its own key beside the existing fields. A
payload with none of them is exactly a 4.2.0 payload.

| Contract | Composed key / column | Shape (v1) |
| --- | --- | --- |
| Saved preparation guide | section `preparation_guide` / `workout_sections.preparation_guide` | `{ version, title ('Warm-up'/'Cooldown' = section label), approx_duration_mins, movements: [{ exercise_id, equipment }]≥1, anchor_rehearsal: ref \| null }`; a guide section has no blocks |
| Conditioning load range | prescription `load_range` / `workout_exercises.load_range` | `{ version, lower, upper (finite, >0, lower≤upper), unit, per_hand: boolean, source_version }`; requires `load_type 'none'`, `load_value null` |
| Accepted-recommendation provenance | prescription `load_recommendation` / `workout_exercises.load_recommendation` | `{ version, decision: { rule_version, kind, suggested: Load\|null, evidence: { context_key, source_revision\|null, digest\|null } }, accepted: { source: 'suggestion'\|'override', load: Load } \| null }`; accepted ⇒ `load_type 'absolute'` and `load_value = accepted.load.value` |
| Request program/input/policy meaning | acceptance `request_meaning` / `workout_sessions.request_meaning` | `{ version, program: 'balanced', program_source: 'default'\|'profile', recovery, intensity_meaning: 'conditioning_demand', policy_version }`; no Experience field |

`Load = { value > 0, unit, per_hand: boolean | null }`. Decision kinds: `increase`, `hold`,
`decrease`, `recognized_higher_actual`, `none`.

Also:

- **Contract version** `V4_CONTRACT_VERSION = '4.3.0'`; `CONTRACT_VERSION` stays `4.2.0`.
  `contractVersionFor(payload)` stamps favorites `4.3.0` only when a V4 shape is present.
- **Client gate**: exact Accept capabilities `GENERATION_V4_ACCEPT` /
  `GENERATION_V4_SINGLE_ATTEMPT_ACCEPT` (`…; workout-contract=4.3.0`), parsed by
  `generationAccept`; the envelope passes `readerContract` to handlers and refuses
  (`GENERATION_FAILED`, `reason: 'reader_contract'`) an acceptance carrying a shape the client did
  not name. The client still sends `GENERATION_ERROR_ACCEPT` (release order: server first; an older
  deployed function matches Accept exactly).
- **Onboarding without Experience**: `setupCommitSchema` (strict, no `experience_level`) →
  new RPC `complete_setup(p_location_name, p_location_tier, p_equipment, p_goal_preset, p_sections,
  p_defaults_version)`; `profiles.program_defaults_version` stamps default provenance;
  `V4_SETUP_DEFAULTS` = `balanced`, the six default sections, `v4-setup-defaults.1`.
  `complete_onboarding` unchanged.
- **Prepared training context**: table `training_contexts` (kind `movement`/`session_summary`,
  `context_key`, `exercise_id`, `equipment_used`, `policy_version`, status
  `pending|ready|failed|invalidated`, `source_revision`, `evidence_digest`, versioned `payload`,
  `error_code`, timestamps), owner-only RLS for all four operations (the `load_anchors` precedent).
  Payload schemas `movementContextPayloadSchema`, `sessionSummaryPayloadSchema`; generation input
  `compactTrainingContextSchema`; evidence identity `canonicalEvidence` / `evidenceDigest` over
  observation ids and migration 28 `mutation_revision`s. No raw-observation writer added.
- **Readers** (`src/state/v4-contracts.ts`): `readPreparationGuide`, `readLoadRange`,
  `readLoadRecommendation`, `readRequestMeaning` (absent | ready | unreadable),
  `sectionPreparation`, `guideMovements`, `composedAnchor`, `anchorRehearsalLinks`,
  `prescribedLoadTarget` (range | scalar | none | unreadable, no midpoint), `acceptedTargetOf`,
  `requestMeaningOf` (v4 | legacy with `legacy_global` intensity | unreadable),
  `trainingContextReading` (usable only when `ready` and readable).

## Changes

- `supabase/migrations/20261203000031_v4_additive_contracts.sql` — two enum types, five nullable
  columns (no default), shape CHECKs mirroring zod, `training_contexts` + RLS + grants,
  `insert_prescription` and `persist_session` restated with the new columns, new `complete_setup`.
  No top-level UPDATE/DELETE/DROP/ALTER COLUMN/ADD VALUE.
- `src/data/database.types.ts` — regenerated with `npm run gen:types`.
- `src/state/schemas.ts` — the V4 contracts, composed-schema refinements, opaque row columns
  (`storedV4Document`, optional so legacy rows parse unchanged), setup commit, training context
  schemas, Accept capabilities and gate helpers, `SNAPSHOT_SCHEMAS['4.3.0']`.
- `src/state/v4-contracts.ts` (new) — the readers.
- `src/state/favorites.ts` — keeps guide sections and request meaning in a favorite; stamps
  `contractVersionFor(snapshot)`.
- `src/state/swap.ts` — `prescriptionFor` carries range/provenance only for the same movement and
  equipment; refuses an unreadable document.
- `src/state/preparation-guide.ts` — reads a saved guide; structured sections unchanged; source
  registry entries added (`docs/specs/PREPARATION_GUIDE_CONTRACT.md` §2.1).
- `supabase/functions/_shared/envelope.ts` — `generationAccept`, `readerContract`, the V4 gate.
- `scripts/e2e/dispositions.mjs`, `scripts/e2e/namespace.mjs` — `training_contexts` cross-user,
  `seeded: false` (MIG-B precedent), selector and forged row.
- Docs: `docs/specs/V4_ADDITIVE_CONTRACTS.md` (new), `docs/specs/PREPARATION_GUIDE_CONTRACT.md`,
  `supabase/functions/README.md`, `src/state/README.md`.
- Regenerated artifacts: `docs/process/generation-reliability/legal-state-matrix.json` and
  `configuration-dispositions.json` (`npm run gr:matrix`, `npm run gr:dispositions`; only their
  migration source lists changed).

## Tests

- `src/state/v4-contracts.test.ts` (new) — 47 offline cases across AC-V4-002-01 … 04, including the
  envelope gate driven through `createEdgeFunction`, favorites save/restore for legacy and V4
  sessions, pre-V4 row schemas (`.omit` of the V4 keys) reading V4 rows, and the migration's
  additivity, key-set mirrors and RLS policies.
- `src/data/v4-rls.integration.test.ts` (new) — 1 offline case (the matrix covers the tables the
  migration creates) plus 10 backend cases, run when `scripts/e2e/env.mjs` finds a backend: migration
  applied, `training_contexts` owner positive control, cross-user read/update/delete/forge denial
  checked at the row, anon denial, `persist_session` round trip of all four V4 documents and of a
  legacy payload (NULLs), cross-user denial of the V4 session, and `complete_setup` leaving
  `experience_level` NULL. Own namespace `clear-e2e-v4t002-…@example.com`; users deleted afterwards.

### Older tests updated (for Eric's UAT)

Structural/scope assertions an approved V4 change legitimately moves; none was skipped or deleted,
and each still asserts its original behaviour:

- `src/test/generated-types.test.ts` — migration list and typed-table list gain migration 31 and
  `training_contexts`.
- `src/test/generation-persistence.test.ts` — the appended-migrations list gains migration 31; "the
  newest persist_session" now asserts the ladder-timing write in the ladder migration **and** in every
  later definition (migration 31).
- `src/test/goal-focus-journeys.test.tsx` — the accounted-migrations list gains migration 31.
- `src/test/e2e-lifecycle.test.ts` — `USER_TABLES` gains `training_contexts`.
- `src/test/generation-prompt.test.ts` — `SNAPSHOT_SCHEMAS` keys gain `4.3.0` (prompt `5.4.0` and
  contract `4.2.0` assertions unchanged; `4.3.0` reads with the same schema).
- `src/state/refinement-load-guidance.test.ts` (TASK-036) — "no range column exists" became: still
  one scalar `load_value`, still no `load_min/max/low/high` or `weight_suggested` column, the range
  exists only as the versioned `load_range: Json | null` document, and `prescribedLoad` still states
  `range: null`. **Flag for UAT**: this was a data-shape scope guard; AC-V4-002-01 requires the range
  representation, so it could not stay as written.
- `src/data/user-data.test.ts`, `src/test/user-data-double.ts` — profile fixtures gain
  `program_defaults_version: null` (the column the migrated table returns).

## Failures and corrections

- First full `npm test`: 8 failures, all in the lists/fixtures above plus the two generated
  generation-reliability artifacts (stale source lists) and the preparation-guide source registry
  (needed the contract doc rows). Corrected as listed.
- Making the opaque row columns `.default(null)` broke ~10 fixtures and would have changed parsed
  legacy rows; switched to `.optional()` so a legacy row parses to exactly what it did before.
  `profiles.program_defaults_version` keeps `.default(null)` because the row type must stay
  assignable to `Tables<'profiles'>`.
- `// @vitest-environment node` in the integration test broke the shared jsdom setup file; removed.
- Renamed my load reader to `prescribedLoadTarget` to avoid confusion with the existing
  `prescribedLoadReading` in `src/ui/refinements/movement-readings.ts`.
- Did not switch the client to `GENERATION_V4_ACCEPT`: the deployed function matches Accept exactly,
  so a new value would silently downgrade error bodies until the functions are redeployed.

## Verification (exact)

- `npm ci` — exit 0 (run first in the worktree).
- `npm run gen:types -- --check` — exit 0, "src/data/database.types.ts is current".
- `npx vitest run src/state/v4-contracts.test.ts --passWithNoTests=false` — 47 passed.
- `npx vitest run src/data/v4-rls.integration.test.ts --passWithNoTests=false` — 1 passed, 10
  skipped (no backend credentials in this worktree; **not proof** of the backend cases).
- `npm run build` — exit 0. `npm run lint:ds` — exit 0. `npm run lint` — exit 0 (warnings only,
  none in changed files). `npx tsc --noEmit` — exit 0.
- `npm test` — exit 0: 281 files, 6564 passed, 10 skipped (the backend cases above).
- Mutation checks on the new test (each restored and confirmed with `cmp`): envelope gate disabled
  → 1 failed; favorites stamped `4.3.0` always → 2 failed; range/provenance carried onto a
  replacement movement → 1 failed; range allowed beside a scalar → 1 failed.
- Local SQL proof (not the disposable backend): a throwaway `supabase/postgres:17.6.1.167`
  container with the 31 base migrations and the catalog seed; migration 31 applied twice
  (idempotent) inside rolled-back transactions; 51 expectations held (RLS for owner/other/anon, every
  shape CHECK accepting and refusing as the zod schema does, `persist_session` storing and
  `session_reconstruction` returning all four documents, a legacy payload storing NULLs, a swap still
  writing through `insert_prescription`, `complete_setup` leaving `experience_level` NULL, keeping a
  completed profile's goal/stamp, refusing a non-viable setup and anon). Container removed afterwards.

## Open assumptions and items for the controller/owner

- **Migration 31 must be applied to the disposable backend before the controller's
  `v4-rls.integration.test.ts` run**; without it the first backend case fails naming the migration.
  Applying it (and later to the live project) is a separate, explicit step; this task ran no
  `db push`, `link` or hosted call and read no `.env` file. Until the hosted project has it, the
  hosted Standing RLS matrix (if `E2E_LIVE_SCHEMA_READY` is set) reports `training_contexts`
  missing, as MIG-B did; flip its disposition to `seeded: true` with a seed row when it is applied.
- `training_contexts` grants the owner direct writes (as `load_anchors`) so TASK-012 can write in
  the saving call under RLS; if a read-only table with a definer RPC is preferred, TASK-012's one
  allowed migration can narrow the grants.
- The client advertises the V4 capability only once the functions are deployed; the task that first
  emits a V4 shape switches `src/data/generation.ts` to `GENERATION_V4_ACCEPT`.
- `per_hand` may be `null` on a decision's load while TASK-036's LOAD-PER-HAND is open; a range must
  state it.
- `save_favorite` still has no revoke from public/anon (TASK-001's note); untouched here.
- The backend HTTP layer of the integration test was not exercised locally (no PostgREST/GoTrue
  stack available to this worker); its harness is the existing `scripts/e2e/client.mjs`.

## Next action

Controller: apply migration 31 to the disposable backend, then run the brief's commands and the
independent review. Later tasks consume the representations above without a migration of their own
(TASK-012 may add its one saving-call migration).
