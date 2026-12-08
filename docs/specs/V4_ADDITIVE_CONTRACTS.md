# V4 additive contracts (workout v4 TASK-002, REQ-002)

Status: shipped readers and storage. **Two producers so far**, both in `generate-workout` and both
only for a caller whose Accept names the 4.3.0 reader: since V4 TASK-009, Warm-up/Cooldown as saved
`preparation_guide` sections (`supabase/functions/_shared/preparation-guides.ts`); since V4 TASK-007,
the session's `request_meaning` (`supabase/functions/_shared/request-meaning.ts`), saved with the
session on Start. Since TASK-007 the client names the 4.3.0 reader (`GENERATION_V4_ACCEPT`), so both
are emitted once the functions are deployed. No other shape is emitted yet. Owner of shared
surface S1 (`supabase/migrations/`, generated `src/data/database.types.ts`, `src/state/schemas.ts`).
Migration: `supabase/migrations/20261203000031_v4_additive_contracts.sql`. Readers:
`src/state/v4-contracts.ts`. Tests: `src/state/v4-contracts.test.ts` (offline),
`src/data/v4-rls.integration.test.ts` (disposable backend). Progress record:
`docs/journal/workout-v4-20261203/TASK-002.md`.

## 1. Principles

- **Smallest compatible representation.** Each new fact is one optional, versioned JSON document
  under its own key, beside — never inside — an existing field. `load_type` / `load_value` stay one
  scalar load; `target_min` / `target_max` stay reps or time; a structured section stays a
  structured section; `goal_preset` / `requested_intensity` keep their original meaning.
- **Additive.** New nullable columns with no default, two new enum types, one new table. No
  existing column, enum value or row is changed, backfilled or deleted: old RPE, units, goals,
  absent effort and distance values stay as stored.
- **Readers first.** Every reader accepts absent/`null` (the legacy shape), a document of this
  version, and reports anything else as `unreadable` (`unsupported_version` or `malformed`) rather
  than guessing. Persisted rows carry the documents as opaque JSON (`storedV4Document` in
  `schemas.ts`), so a document a build cannot read never makes the row around it unreadable.
- **Each jsonb CHECK mirrors its zod schema** (same key set, types, enums, bounds). Cross-row rules
  (for example the anchor-rehearsal link) are the producer's, not the database's.

## 2. Saved preparation guide — `preparation_guide` (v1)

On a composed Warm-up or Cooldown section, and on `workout_sections.preparation_guide`.

| Key | Meaning |
| --- | --- |
| `version` | `1` |
| `title` | the section label (`Warm-up` / `Cooldown`, `sectionTypeLabel`), never generated |
| `approx_duration_mins` | approximate total, whole minutes, `> 0` |
| `movements` | ordered catalog references `{ exercise_id, equipment }`, at least one |
| `anchor_rehearsal` | `{ exercise_id, equipment }` of the workout's actual anchor, or `null` |

A guide section carries **no blocks** (never an empty exercise block); a section without a guide
still needs at least one block. No per-movement sets, target, load or rest. The rehearsal is linked
by identity: `anchorRehearsalLinks(workout)` reports `linked`, `stale` (the anchor was replaced and
the producer must update the guide before acceptance) or `none`. `preparation-guide.ts` reads a saved
guide (title, `~N minutes`, movement names, rehearsal last) and a structured section exactly as
before (`PREPARATION_GUIDE_CONTRACT.md` §2.1).

## 3. Optional conditioning load range — `load_range` (v1)

On a composed prescription and on `workout_exercises.load_range`.

| Key | Meaning |
| --- | --- |
| `version` | `1` |
| `lower`, `upper` | finite, `> 0`, `lower <= upper` |
| `unit` | `lb` or `kg` |
| `per_hand` | `true` per hand/implement, `false` total — always stated |
| `source_version` | the source/policy version the range was derived under |

A prescription with a range states **no scalar load**: `load_type: 'none'`, `load_value: null`
(zod refinement and `workout_exercises_load_range_states_no_scalar`). Two weights are never hidden in
`load_value`, and a reader that cannot read ranges shows no number rather than a midpoint. The range
is guidance; the logged actual stays the set's one optional `weight`. `prescribedLoadTarget` reads
`range` | `scalar` (the legacy single target, as stored) | `none` | `unreadable` and has no midpoint.
TASK-036's `prescribedLoad` read model is unchanged (`range: null`) until TASK-015 adopts this.

**Consumer, switched off (V4 TASK-015).** `src/state/v4-load-range.ts`. `LOAD_RANGE_RULE` (TASK-036's
`LOAD-RANGE-RULE`) is null — owner decision 4 (2026-12-02): ranges ship switched off until the owner
sets it — so no producer emits a range. `conditioningRangeFor` is the gate a range must pass once the
rule is set: loaded conditioning work (not bodyweight, no stated weight or percentage) on available
equipment with configured steps, in a known unit, with a ready readable prepared record for the same
movement, equipment, role and format that rests on confirmed observations and stores a range under the
rule's source version, in the athlete's unit and the implement's per-hand meaning. It returns that
stored range unchanged — no endpoint, formula, maximum or percentage is computed. `validate.ts`
refuses a `load_range` in any reply (full generation, single and unit swap, section regeneration;
`outputRangeViolations`, check 7) through the existing bounded correction; malformed bounds fail the
output schema first. Review's in-memory swap carries a range only for the movement and equipment it
was composed for (`swapInComposition`'s `original`; an undo restores it). Readers: the target row
(`review.ts` `targetRowLoad`: range → accepted target → `loadText`) on Review, the set and circuit
loggers and History, and `prescribedLoad` for the timed views, read `20–25 lb per hand` (never a
midpoint; nothing for an unreadable range). Actuals stay one optional `weight`; TASK-011's adaptation
excludes a ranged attempt (`conditioning_range`).

## 4. Accepted-recommendation provenance — `load_recommendation` (v1)

On a composed prescription and on `workout_exercises.load_recommendation`.

```text
{ version: 1,
  decision: { rule_version, kind, suggested: Load | null, evidence: { context_key, source_revision | null, digest | null } },
  accepted: { source: 'suggestion' | 'override', load: Load } | null }
Load = { value > 0, unit: 'lb' | 'kg', per_hand: boolean | null }
```

- `kind`: `increase`, `hold`, `decrease`, `recognized_higher_actual`, `none`. `none` suggests nothing;
  every other kind names its load.
- Evidence identity: the prepared context (`training_contexts.context_key`) and its
  `source_revision`, a SHA-256 `digest`, or both — never neither. `canonicalEvidence` /
  `evidenceDigest` define the digest over contributing observation ids and their migration 28
  `mutation_revision`s, order-free; a correction moves it, a replayed retry does not.
- The **accepted target is the prescription's own scalar**: when `accepted` is set, `load_type` is
  `absolute` and `load_value` equals `accepted.load.value` (zod and
  `workout_exercises_load_recommendation_matches_target`). Accepting the suggestion accepts exactly
  the suggested load. `acceptedTargetOf` reads `recommendation` or `legacy` (a pre-V4 absolute
  target with no recorded provenance).
- `advisoryDecisionSchema` is the decision type TASK-011 produces and TASK-012 stores.
- **Producer (V4 TASK-014):** the client composes it at acceptance in one place,
  `acceptTargets` (`src/state/v4-accepted-target.ts`), for a prescription whose Review row showed a
  supported prepared target: `decision` is the stored decision shown, or — when the shared fallback
  held the demonstrated reference — a `hold` of that load under `PREPARED_GUIDANCE_VERSION`
  (`v4-prepared-guidance.1`) identified by the record's `context_key`, `source_revision` and
  digest; `accepted` is the suggestion exactly, or the athlete's override (`source: 'override'`) in
  the suggestion's unit and per-hand meaning. It is persisted whether or not the athlete overrode
  anything. The existing `persist_session` stores it; no migration. A prescription with no supported
  target carries no document (no `accepted: null` record is written).

## 5. Request program / input / policy meaning — `request_meaning` (v1)

On the acceptance (and favorite snapshot) and on `workout_sessions.request_meaning`.

| Key | Meaning |
| --- | --- |
| `version` | `1` |
| `program` | `balanced` |
| `program_source` | `default` (setup defaults) or `profile` (a stored preference) |
| `recovery` | explicit Recovery, its own fact |
| `intensity_meaning` | `conditioning_demand` — Intensity is conditioning work/time demand only |
| `policy_version` | the composition policy version |

No Experience field exists. Absent is a legacy session: `requestMeaningOf` reads `goal_preset` as
stored, `recovery` as the legacy `active_recovery` goal and `requested_intensity` as the old global
meaning (`legacy_global`) — nothing is converted. The generation request is unchanged; the meaning is
resolved and recorded by the producer (TASK-005/007).

**Producer (TASK-007).** `generate-workout` adds the document to the acceptance for a 4.3.0 reader
only: `program_source` from the profile's stored `goal_preset` and `program_defaults_version` (read
for that reader only, as provenance; a failed read records `default`), `policy_version` =
`COMPOSITION_POLICY_VERSION`. v1 — and its CHECK — has no other `intensity_meaning`, so "no applied
conditioning effect" is read from the record as a whole: a V4 meaning whose saved composition holds
no conditioning section (or whose `recovery` is true) had the requested Intensity applied to nothing
(`intensityEffectOf` in `src/state/conditioning-intensity.ts`), and the workout then carries no
Intensity label. A future explicit marker would be a v2 document and a CHECK change.

## 6. Version gating, stamps and rollback

- `CONTRACT_VERSION` stays `4.2.0`. `V4_CONTRACT_VERSION = '4.3.0'` names a reader of the four keys.
  `v4ShapesIn(payload)` lists the non-null V4 keys; `contractVersionFor(payload)` is `4.3.0` only when
  there is one. Favorites are stamped with it, so a snapshot with no V4 shape stays `4.2.0`.
  `SNAPSHOT_SCHEMAS` reads `4.1.0`, `4.2.0` and `4.3.0`.
- **Client capability**: `GENERATION_V4_ACCEPT` (`…; generation-errors=2; workout-contract=4.3.0`)
  and `GENERATION_V4_SINGLE_ATTEMPT_ACCEPT`, exact values only (`generationAccept`). Every other
  Accept is a `4.2.0` reader.
- **Server gate** (`supabase/functions/_shared/envelope.ts`): handlers receive `readerContract`;
  producers compose V4 shapes only for `4.3.0`. If an acceptance still carries a shape the client
  cannot read (`shapesUnreadableBy`), the envelope refuses with `GENERATION_FAILED`
  (`details.reason: 'reader_contract'`) and sends nothing. Swap responses are rows, read non-strictly
  by every client, and are not gated.
- **Release order**: migration → functions (they understand the capability) → client. The client
  in this task still sends `GENERATION_ERROR_ACCEPT`, because an older deployed function matches
  Accept exactly and would drop the error subtype for a new value. The task that first emits a V4
  shape switches `src/data/generation.ts` to `GENERATION_V4_ACCEPT` once the functions are deployed.
  **Done in TASK-007**: the client names `GENERATION_V4_ACCEPT`, so a release must deploy the
  functions before this client. From then on the saved guides flow too, so Workout's handling of a
  block-less guide section (TASK-016) belongs in the same release.
- **Rollback** to the then-current compatible client/prompt/readers/policy/schema set: the schema
  stays (additive). Old row schemas are non-strict and drop the new columns; a ranged row reads as
  `load_type 'none'` (no number, never a midpoint); a guide section reads as a section with no blocks;
  favorites without V4 shapes are `4.2.0` and restore; `4.3.0` favorites answer the existing
  "saved before a change" message instead of failing. Producers are switched off by not sending the
  capability. **Assembled and rehearsed in TASK-020**: `docs/specs/V4_FALLBACK_SET.md` (the schema kept,
  the then-current functions redeployed, and this client with every reader kept, built with
  `V4_CLIENT_RELEASE = 'fallback'`, which names the 4.2.0 reader and derives nothing).

## 7. Onboarding commit without a fabricated Experience — `complete_setup`

`setupCommitSchema` (strict, no `experience_level` key) → `complete_setup(p_location_name,
p_location_tier, p_equipment, p_goal_preset, p_sections, p_defaults_version)`. One transaction:
the viability check (SQLSTATE `CLR11`, as `complete_onboarding`) against the equipment and every
persistent exclusion already in force, the place and its equipment, and for a **first** setup the
named defaults with `profiles.program_defaults_version` stamped. Experience is never written (a new
user's stays `NULL`). A completed profile keeps its goal, sections and stamp (a lost-response retry
rewrites nothing). Constraints are untouched. `V4_SETUP_DEFAULTS` = `balanced`, the six default
sections, `v4-setup-defaults.1`. `complete_onboarding` is unchanged for older clients.

## 8. Prepared training context — `training_contexts`

One row per comparable movement context (`kind: movement`, with `exercise_id` / `equipment_used`)
and one compact dated multi-session summary per user (`kind: session_summary`), unique per
`(user_id, context_key)`. Columns: `policy_version`, `status` (`pending` | `ready` | `failed` |
`invalidated`), monotonic `source_revision`, `evidence_digest` (SHA-256 hex), `payload` (versioned
JSON), `error_code`, `requested_at`, `processed_at`. `ready` requires a payload and `processed_at`;
`failed` requires an `error_code`. Only a `ready` record whose payload this build reads is usable
(`trainingContextReading(...).usable`); pending, failed, invalidated or unreadable records authorise
nothing new.

Payload v1 (`schemas.ts`): `movementContextPayloadSchema` (role, format, evidence dates and counts,
demonstrated reference load/reps/date, advisory decision, optional conditioning range — resistance
and conditioning kept apart) and `sessionSummaryPayloadSchema` (dated periods with session and
completed counts, recent sessions' focus, patterns, conditioning share of allotted time and
purposeful core; unknown stays `null`). `compactTrainingContextSchema` (v1) is the shape generation
receives; its size bound is TASK-013's.

V4 TASK-013 adds two optional keys, read as absent by every earlier record and reader:
`movementContextPayloadSchema.increase_valid_through` (TASK-011's own last day for an `increase`,
written by the producer; null for other kinds; a stored increase without it is not honoured) and the
compact movement entry's `context_key` (the record's key, naming its section, format, unit and rep
band; the request states guidance only for an entry that has one).

RLS: owner-only `select`, `insert`, `update`, `delete` (`user_id = auth.uid()`), nothing for anon,
as `load_anchors`. Raw observations stay authoritative (migrations 27/28); no raw-observation writer
is added. Disposition `cross-user` in `scripts/e2e/dispositions.mjs` (unseeded until the hosted
project has the table).

**Producer (TASK-012, migration 32).** The records are written only inside the call that saves the
workout or confirms the observation: `complete_session_with_context(p_session_id,
p_actual_duration_mins, p_training_context)` and `mutate_set_observation_with_context(… eight …,
p_training_context)`, which wrap the unchanged `complete_session` / `mutate_set_observation`. The
app computes the refresh (`trainingContextRefreshSchema`) with TASK-011's engine before saving
(`src/data/v4-prepared-context.ts`). The database stores it in the same transaction after checking
the saving session's confirmed observations still match (`observations`), never overwrites a record
another save stored meanwhile (`base_revision`), leaves an identical record untouched (a replay
moves nothing) and otherwise bumps `source_revision` and stamps it into the decision's evidence.
A stale computation invalidates the affected records; a failed one marks them `failed`; neither
fails the save. Consumers read a record with `preparedMovementGuidance`
(`src/state/v4-generation-context.ts`, re-exported by `src/state/v4-prepared-context.ts`).

**Generation consumer (TASK-013).** `generate-workout` and `generate-section` read the stored
records once per composition, as the caller (`supabase/functions/_shared/prepared-context.ts`): one
`GET training_contexts` for the summary and the movement records of the request's candidates, bounded
by `PREPARED_CONTEXT_BOUND` (`v4-prepared-context-bound.1`: 40 rows, 3 s, the summary's three newest
sessions and two periods of the last 14 days, three movement rows, a 600-byte request block). The
result is the compact context above (`compactTrainingContextFor`), stated in the request's `PREPARED
CONTEXT` block without any load. A failure is the ordinary baseline, never a refusal.

## 9. Who consumes what

| Task | Consumes |
| --- | --- |
| TASK-003 | `setupCommitSchema`, `V4_SETUP_DEFAULTS`, `complete_setup` |
| TASK-005, TASK-007 | `requestMeaningSchema`, `requestMeaningOf`, `program_defaults_version` |
| TASK-008 | evidence identity (`canonicalEvidence`, `evidenceDigest`) |
| TASK-009, TASK-016 | `preparationGuideSchema`, `anchorRehearsalLinks`, `readerContract`, saved-guide reading |
| TASK-011 | `advisoryDecisionSchema`, `loadAmountSchema`, `evidenceIdentitySchema` |
| TASK-012, TASK-013 | `training_contexts`, payload schemas, `compactTrainingContextSchema`, `trainingContextReading` |
| TASK-014 | `loadRecommendationSchema`, `acceptedTargetOf`, `preparedMovementGuidance` (produces `load_recommendation`) |
| TASK-015 | `loadRangeSchema`, `prescribedLoadTarget` |
| TASK-018 | readers above, `contractVersionFor`, `SNAPSHOT_SCHEMAS` |
| TASK-020 | §6 gate and rollback |

## 10. Limits

- Hosted application of the migration (disposable backend and live project) is a separate explicit
  step; until then the hosted standing RLS matrix reports `training_contexts` missing, as MIG-B did.
- `per_hand` on a suggested/accepted load may be `null` while TASK-036's LOAD-PER-HAND is open; a
  range must state it.
