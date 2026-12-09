# V4 compatible fallback set (workout v4 TASK-020, REQ-020)

Status: assembled and rehearsed offline (`v4-fallback-set.1`). Nothing here has been deployed or rolled
back; no hosted function version was observed (live version verification is a separately invoked
stage, §10). Identities and the client switch: `src/state/v4-fallback-set.ts`. Rehearsal:
`src/data/v4-fallback-set.test.ts`. Progress record: `docs/journal/workout-v4-20261203/TASK-020.md`.
Contracts it relies on: `docs/specs/V4_ADDITIVE_CONTRACTS.md` (§6 gate and rollback).

## 1. The set at a glance

What a V4 release falls back to if it has to. It is a **set**: the then-current prompt and policy, the
request/output contract and readers, the client, the derived policy and the schema, each chosen so the
others still work with it — not one component rolled back alone.

| Component | In the fallback | Identity |
| --- | --- | --- |
| Schema | Kept: migrations 1–30 plus V4's 31 and 32 | `20261203000031_v4_additive_contracts.sql`, `20261207000032_prepared_context_refresh.sql` |
| Prompt and composition policy | The then-current `generate-workout` and `generate-section`, redeployed | Commit `59defda54c707757dee345f6e47aaed582e13f7c`; prompt 5.4.0; `prompt.ts` SHA-256 `dd9dc0847a3b44868246171c76bcb922fb179845f25e91ca24e80103477dd3e0` |
| Request/output contract | The 4.2.0 acceptance; request body and model output contract shape unchanged | Contract 4.2.0; `OUTPUT_CONTRACT` the same keys in the same order, V4's offered values a subset of the then-current ones (byte-identical until prompt 5.10.0) |
| Readers and client | This build with every V4 reader, built with `V4_CLIENT_RELEASE = 'fallback'` | `src/state/v4-fallback-set.ts` |
| Derived policy | Off: no prepared-context refresh or lookup, no advisory target; ranges stay switched off | `LOAD_RANGE_RULE` null (owner decision 4) |

V1/V3 historical prompt files and the earlier prompt release's preserved copies are history, and they are
not the fallback set: an old prompt alone cannot read the guide contract a V4 workout was saved under,
and no historical copy carries V4's readers.

## 2. Schema

- Kept as it is. Migrations 31 and 32 are additive: five nullable columns with no default
  (`workout_sessions.request_meaning`, `workout_sections.preparation_guide`,
  `workout_exercises.load_range`, `workout_exercises.load_recommendation`,
  `profiles.program_defaults_version`), the `training_contexts` table and four new functions
  (`complete_setup`, `complete_session_with_context`, `mutate_set_observation_with_context`,
  `apply_training_context_refresh`). No earlier migration is edited.
- Every enum value, table column, view and function signature the then-current release reads or calls is
  unchanged, so its `persist_session`, `complete_session`, `mutate_set_observation` and
  `complete_onboarding` calls behave as before; a 4.2.0 payload stores NULL in the new columns.
- Never reverted. Saved actuals, optional V4 documents and prepared-context rows stay; nothing is
  backfilled, rewritten or deleted on the way back.

## 3. Prompt and composition policy

- The then-current functions are the V4 integration branch's own base commit (TASK-001's
  `scripts/v4/v4-baseline.json`): prompt 5.4.0, contract 4.2.0, the Goal-era composition, no
  `BALANCED COMPOSITION`, no `conditioning_directive`, no `PREPARED CONTEXT` block, no saved-guide or
  request-meaning producer, and no read of `training_contexts`.
- They read a V4 setup profile (no Experience) as an unknown Experience and compose from the stored
  Balanced goal and six default sections; they never refuse for it.
- Rolling back means redeploying `generate-section` and `generate-workout` from that commit through the
  existing official path (§8). The deployed bundle can be matched to the `prompt.ts` SHA-256 above.

## 4. Request/output contract

- The generation request (`generationRequestSchema`, nine keys, strict) is the same before and after V4,
  and the client always sends `goal: balanced` (or `active_recovery` for Recovery), which both sides
  read.
- The model's output contract is one shape on both sides: the same keys in the same order, parsed by the
  same 4.2.0 schema. It was byte-identical until prompt 5.10.0 narrowed V4's wording (modality
  `reps|time`; `distance_unit`, `overview` and `section_notes` null); every value V4's contract offers is
  one the then-current contract offers, so a workout composed by either prompt is one shape.
- In the fallback the two sides exchange the 4.2.0 acceptance: no V4 key, stamped 4.2.0, parsed by the
  then-current client's strict schema as well as by V4's.

## 5. Readers and client

- The fallback client is this build with `V4_CLIENT_RELEASE = 'fallback'` (one line in
  `src/state/v4-fallback-set.ts`; `releaseClients` in `src/app/auth-client.ts` wires it). It:
  - names the 4.2.0 reader (`GENERATION_ERROR_ACCEPT`, the then-current client's own capability), so
    the then-current functions keep stating their terminal retry restriction and any V4 function sends
    it nothing new;
  - computes no prepared context at Finish or on a late actual (plain `complete_session` and
    `mutate_set_observation`);
  - reads no prepared movement records on Review, so every prescription keeps its composed guidance and
    Start records no accepted-target provenance.
- It keeps every V4 reader, so workouts accepted under V4 stay readable (§9): saved Warm-up/Cooldown
  guides with the anchor rehearsal, accepted targets (`25 lb per hand`), conditioning ranges
  (`20–25 lb per hand`), request meaning and the Intensity reading, and 4.3.0 favorites, which it
  restores.
- Everything else V4 changed on screen stays as shipped: equipment-only Setup (`complete_setup`),
  Settings without the Training card, the V4 Generate screen, History's Effort column.
- Known differences from the then-current release, accepted as compatible rather than identical:
  - Review shows no suggested weight. V4 replaced the anchor-based suggestion with prepared targets
    (TASK-014); the fallback reads neither.
  - "Regenerate <Section>" on Review is refused with a typed error, before any model call, once the
    then-current `generate-section` is deployed (it has no `mode: 'section'`); the workout is unchanged.
- Why not the then-current client: it parses every V4 row (its row schemas are non-strict), but it reads
  a saved guide section as a section with nothing in it, shows a range as no number, shows an accepted
  target as a bare single weight, and refuses a 4.3.0 favorite with "saved before a change". That is
  safe, but the guide content is no longer readable, so it is not this set's client.

## 6. Derived policy

- Prepared-context refresh (TASK-012), prepared-context lookup in generation (TASK-013) and prepared
  targets on Review (TASK-014): off. Rows already in `training_contexts` stay and are read by nobody.
- Conditioning load ranges (TASK-015): switched off in every release; `LOAD_RANGE_RULE` is null until the
  owner sets it.
- Composition policy: the then-current prompt's (§3).

## 7. Release order

- Forward: migrations 31 and 32 → functions → client. Readers ship in the schema and the client before
  any producer can reach them: producers emit a V4 shape only to a client naming the 4.3.0 reader, and
  the envelope refuses (`GENERATION_FAILED`, reason `reader_contract`) any shape that slips through to
  another reader.
- Same release: TASK-007 with TASK-016 (the client names 4.3.0, so guides flow, and `/workout` must
  render them; `generate-section` redeployed with this client); TASK-012 with TASK-013.
- Transitional states, both compatible and both rehearsed:
  - V4 functions with the fallback (or then-current) client: only the 4.2.0 acceptance is sent; V4's
    composition and prepared-context lookup still run until the functions are rolled back.
  - Then-current functions with the V4 client: the V4 capability is unknown to them, so the client gets
    4.2.0 workouts and typed errors without the terminal retry restriction (a terminal upstream failure
    reads as exhausted); section regeneration is refused with a typed error.

## 8. Rollback procedure

Owner-gated release steps; none is run by this task.

1. Keep the schema. Run no down-migration and delete no row.
2. Client: a commit that sets `V4_CLIENT_RELEASE = 'fallback'` (nothing else), built and deployed through
   the normal client path.
3. Functions: deploy `generate-section`, then `generate-workout`, from commit
   `59defda54c707757dee345f6e47aaed582e13f7c` through the existing official CLI path; record the deployed
   versions and match `prompt.ts` to the SHA-256 above.
4. Client first, then functions, so the client never loses the terminal retry restriction; either order
   is compatible (§7).
5. Record the versions, the actions and any observation in the implementation log. Live version
   verification of the result is a separately invoked stage.

## 9. Offline rehearsal

`src/data/v4-fallback-set.test.ts` runs the then-current release, not a description of it:
`src/test/v4-then-current-release.ts` reads the base commit out of git (`git archive`) and the test
imports its own functions, schemas, readers, schema reader and composition lane. The V4 side is the
shipped pipeline with recorded model replies, the real clients from `releaseClients`, and migration 31's
transcribed `persist_session`. A global `fetch` guard fails the file on any network use.

| Property | What the rehearsal shows |
| --- | --- |
| Set identity | The commit, prompt 5.4.0, contract 4.2.0 and `prompt.ts` hash match TASK-001's baseline and git |
| Schema compatibility | Base migrations unchanged; every base enum value, column, view and function preserved; only the five nullable columns, one table and four functions added |
| Readers before shapes | Guides and request meaning go only to the 4.3.0 reader, which reads each; every other reader gets the exact 4.2.0 acceptance the then-current client parses strictly |
| Unsupported clients gated | A slipped V4 shape is refused with a typed error the then-current client parses; the then-current functions treat the V4 client as a 4.2.0 reader; their `generate-section` refuses section regeneration before any model call |
| Baseline restored | The fallback client against the then-current functions: prompt 5.4.0, no V4 prompt section, no `training_contexts` read, a 4.2.0 acceptance; no prepared target, no refresh, plain `complete_session`, NULL V4 columns |
| Readable on rollback | The fallback client reads a then-current workout and a V4 workout (guides, targets, range, meaning, 4.3.0 favorite); the then-current readers parse both but cannot read the guide |

Not covered here: the deployed identity of any function or client, hosted schema state, and real model
output. Those belong to the separately invoked stages below.

## 10. Evidence stages

| Stage | Owner | What it is | Status in this body |
| --- | --- | --- | --- |
| Offline contract evidence | TASK-020 | `src/data/v4-generation-contract.offline.test.ts`: the changed generate-workout request and response validation over recorded fixtures, no provider call | Run offline; never reported as capability or behavioural proof |
| Metered product-behaviour proof V4-LIVE-GEN-001 | TASK-021 | One 45-minute Balanced Generate on the disposable test backend through the integration branch's preview, under the owner's scoped authorization (PRE-007) | The only paid call in this body; not run by TASK-020 |
| Paid workout-quality corpus and reviewer work | Separately invoked stage | Whole-session quality assessment under its own procedure | Not run by this body |
| Live version verification | Separately invoked stage | The deployed function and client versions observed | Not run by this body |

This body runs no old-prompt control, no pilot reuse, no paid canary (including the release lane
`e2e/core-loop.spec.ts`) and no new corpus.

## 11. Release items for the owner

- Deploy the functions before the client (§7), and keep TASK-007 with TASK-016 and TASK-012 with TASK-013.
- `e2e/core-loop.spec.ts`, the paid release lane, still forces the then-current single-attempt reader
  (`GENERATION_SINGLE_ATTEMPT_ACCEPT`), so it exercises the 4.2.0 gate rather than V4's shapes. It should
  name `GENERATION_V4_SINGLE_ATTEMPT_ACCEPT` before it is used as V4 release evidence. Left unchanged
  here: it is a metered lane this task may not run (TASK-021 / owner).
- Favorites saved from a V4 workout are stamped 4.3.0. The fallback client restores them; only a client
  rolled all the way back to the then-current build answers "saved before a change".
