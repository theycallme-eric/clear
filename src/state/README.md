# State boundary

Client state machines, query hooks, and cross-screen state coordination belong here.

## What is here now

- `errors.ts` (CORE-01) — the `AppError` union, the `Result` helpers, and the request-ID generator.
- `logger.ts` (CORE-02) — the one sanctioned logging sink, redacting by construction.
- `schemas.ts` (CORE-03) — the runtime-neutral boundary contract for generation envelopes,
  contract 4.1.0 output, and the row shapes `src/data/` reads. A future edge function must import
  this same source rather than restating the schemas in Deno.
- `session-machine.ts` (SES-01a) — the session lifecycle as four states and three events,
  pure. State is derived from the row's three timestamps, exactly as `session_state(...)` does in
  SQL, so there is no status column and no client-side copy to fall out of step with it. Abandoning
  is a state here for the same reason it is a column there: it is reachable from both non-terminal
  states and it is terminal, which is what a delete would not have been. `resumePoint` is the other
  half of a hard refresh — the first unfinished prescription and the set number the next log
  carries, recomputed from what is written rather than remembered.
- `streak.ts` (SES-01c) — consecutive training days, derived. A pure function of session rows and
  an IANA zone: no column stores a streak, so a deleted or abandoned session changes the answer on
  the next read with no repair step. The zone is resolved once into one formatter, and days are
  walked as calendar dates rather than as 24-hour blocks, which is the same distinction one DST
  boundary later. `StreakPolicy` is the named extension point — HOME-02's pause states and rest-day
  allowances arrive as a different policy passed to this same function, never as a second
  derivation beside it.
- `generation.ts` (GEN-03) — generation as a screen sees it: idle → pending → success | error over
  `src/data/generation.ts`, plus the client's context. A mutation rather than a query, because
  generating twice produces two different workouts and nothing here is keyed or cached. Double
  submit is guarded by a ref, cancel and unmount invalidate the run in flight, and the only path to
  `success` is a `Result` that said so.
- `toasts.ts` (DS-05) — the root toast queue; `src/ui/toast-host.tsx` renders it.
- `view-state.ts` (CORE-04) — the four-state contract every data-driven view implements.
- `auth-context.ts` / `auth-provider.tsx` (AUTH-01) — the session context. The context file holds
  the vocabulary (`status`, `user`, `error`, `signOut`) and the pure reducer over `src/data/auth.ts`
  events; the provider subscribes, reduces, and renders. Together they are under 80 lines of code,
  with no ref, no timer, no lock, and no fetch of any kind — a token refresh is one `setState` and
  cannot start a request. `status: 'error'` is the state D1 lacked: a session that could not be
  revalidated is not an anonymous user, and nothing may route it to onboarding.

## Ladder attempt recovery (TASK-032)

`src/state/ladder-recovery.ts` is one live ladder attempt as pure state, and
`src/state/workout-persistence.ts` keeps it under `clear.workout-ladders`, one versioned record per
block id. The record holds the attempt's ordered progress, its result draft, the accidental-Finish
checkpoint Undo returns to and the original cap. Its clock is the For Time race clock, moved and
read only by `for-time.ts`, `timed-lifecycle.ts` and `workout-clock.ts`.

This is a foundation (REQ-032, foundation-provider), so **JOURNEY-032 is not complete** here. TASK-013
adopted it in the route's ladder renderer (`src/ui/ladder-block.tsx`) for the clock, live check-off
and the answer and rounds of its log; quiet Undo, the shared timed log and visible
reload/reconnect/save recovery are adopted by the other tasks in the table below. TASK-048 owns the
complete visible recovery.

The rules every consumer inherits:

- **Identity.** A record restores only for its own session and block (`readLadderAttempt`,
  `restoreLadderAttempt`). Another attempt's record for the same block is never replaced
  (`writeLadderAttempt` answers `refused` and the hook adopts the stored one). An unreadable,
  foreign or other-version record restores nothing (`discarded`).
- **Clock.** A reload counts the time closed while running and none while paused. The cap is
  stamped once (`originalCapSeconds`) and never re-read from the block. Expiry is derived, never
  written. After the cap there is no Pause, Resume, check-off, Finish or Undo.
- **Finish and Undo.** Finish stops the clock (at the pause, for a paused clock) and carries tracked
  progress into the draft. Undo restores the clock as though Finish never happened: a running clock
  keeps the time spent finished, and a paused one is paused again. It restores progress from the
  draft's rung, keeps the draft's entries and puts back the pre-Finish answer. Undo is not offered
  after the original cap or after a save.
- **Saved results.** A successful save, or the server's word that the row exists, closes the attempt
  as a one-way latch. A failed save keeps everything for the retry. The block writer is insert-once,
  so a retry never duplicates the row. `ladderDraftOutcome` gives only `highest_rung`. Effort, notes
  and movement entries are kept durably but are never written from here.
- **Older browsers.** A ladder clock already stored under the For Time key
  (`clear.workout-for-time`) is adopted once by `restoreLadderAttempt` / `usePersistedLadder`
  (`source: 'legacy-clock'`). The For Time record is left as it was. A finished legacy clock has no
  checkpoint, so it cannot be undone.

Interfaces:

- `src/state/ladder-recovery.ts`
  - Record: `LADDER_ATTEMPT_VERSION`, `EMPTY_LADDER_DRAFT`, `createLadderAttempt`,
    `adoptLegacyLadderClock`, `clampLadderAttempt`.
  - Cap: `normalizedCapSeconds`, `ladderRaceCapSeconds`.
  - TASK-030's ladder rules, restated so the workout bundle does not carry the contract's tables
    and pinned equal to `partialRoundFor` / `draftsAfterProgressChange` by the check:
    `ladderPartialRound`, `movementsAfterRoundChange`.
  - Read model: `ladderClockView`, `ladderAttemptView`, `ladderUndoAvailability`,
    `ladderDraftOutcome`.
  - Actions: `startLadderAttempt`, `pauseLadderAttempt`, `resumeLadderAttempt`,
    `trackLadderProgress`, `finishLadderAttempt`, `undoLadderFinish`, `editLadderDraft`,
    `ladderSaveSucceeded`, `ladderSaveFailed`, `ladderRecorded`.
- `src/state/workout-persistence.ts`: `WORKOUT_LADDER_STORAGE_KEY`, `isLadderAttempt`,
  `readLadderAttempt`, `writeLadderAttempt`, `restoreLadderAttempt`, `usePersistedLadder`.

| Task | Consumes | What it must do |
| --- | --- | --- |
| TASK-013 (ladder result entry and live check-off) | `usePersistedLadder` (`track`, `editDraft`, `start`, `pause`, `resume`, `finish`), `ladderAttemptView` (`canTrack`, `progress`, `draft`, `outcome`, `lifecycle`), `ladderRaceCapSeconds` | Replace `usePersistedForTime` in the ladder's race with `usePersistedLadder`, for the clock and the progress together; never run both clocks. Move the answer, rung and effort from the renderer's memory into `editDraft`, and report `outcome` through `BlockCompletionControl`. Decide how a scheduled ladder (no cap here; its end is its schedule) uses the record. Re-run the TASK-010 and TASK-012 checks whose assertions this changes (for example "the ladder's draft starts again at Incomplete" and "no category in storage"). **Done (TASK-013):** one attempt per ladder, its session from `BlockCompletionApi.sessionId`; the answer and rounds through `editDraft` (Incomplete passes `highestRung: null`, so it never keeps the top rung); effort kept in the renderer's memory, unstored, until TASK-046/047's writer; a schedule keeps its start stamp, answer and rounds in the record with no cap and no check-off. |
| TASK-014 (Undo Finish) | `ladderAttemptView` (`undo`), `usePersistedLadder` (`undoFinish`, `markRecorded`) | Offer the quiet Undo only while `undo.available`, and call `undoFinish`. It already clears the ending answer and restores the pause and progress. Never resume past the cap or grant time. **Done (TASK-014):** the route's ladder log offers `Undo finish · Resume ladder` only while `undo.available`, re-deriving the read model each second while a running Finish's Undo can still run out at the original cap, and returns the focus to the race's lead control. A successful save ends it durably: the shell's `onBlockRecorded` (`BlockCompletionApi`) calls the hook's `markRecorded` (`ladderRecorded`) in the same act as the row is known, before the section can be left, so a reload never finds a saved attempt open. `saveSucceeded` / `saveFailed` stay TASK-048's. |
| TASK-015 (per-movement partial and load entry) | `ladderAttemptView` (`draft.movements`), `usePersistedLadder` (`editDraft({ movements })`), `ladderPartialRound` | **Done (TASK-015):** the ladder log's per-movement amount for the round after the stated prefix, and its load, are the durable draft's `movements` (`editLadderDraft` merges one movement's entry and clears the amounts when the rung changes); reported to the shell beside the outcome (`BlockCompletionApi.reportTimedResult`, with the rung count) and saved by the section's forward action through `BlockCompletionProvider` → `src/state/timed-results.ts`. Effort stays the renderer's memory, reported the same way. A saved ladder still claims no draft (TASK-048 reads the row back). |
| TASK-046 (shared timed logging) | `ladderAttemptView` (`draft`, `editable`), `usePersistedLadder` (`editDraft`), `EMPTY_LADDER_DRAFT` | Read and write the ladder's log through the durable draft, never a second draft. Write effort, notes and movement entries only through TASK-015 / TASK-031's writers. `ladderDraftOutcome` stays `highest_rung` only. |
| TASK-048 (visible reload, reconnect, Undo and save recovery) | `usePersistedLadder` (`source`, `discarded`, `durable`, `saveSucceeded`, `saveFailed`), `ladderAttemptView` (`authority`, `saveFailed`, `undo`), `restoreLadderAttempt`, `readLadderAttempt` | Call `saveSucceeded(attemptId)` or `saveFailed(attemptId)` with the attempt id captured when the forward action began, and pass `isBlockRecorded` as `recorded`. Make `discarded`, `durable: false` and `saveFailed` explicit on screen. Read the saved row back when `authority` is `saved-elsewhere`, and prefer it over the local echo. Prove it on the real lane. **Done (TASK-048, completes JOURNEY-032 on `/workout`):** the ladder's effort and notes moved from the renderer's memory into the durable draft (`editDraft({ effort })`, `editDraft({ notes })`), so the whole current draft survives a reload, a closed tab and an Undo. `BlockCompletionApi.onBlockRecorded` now tells how the row is known (`'saved'`: this device's answered save → `saveSucceeded(attemptId)`, shown as saved here; `'known'`: a bare 23505 or the performed read → `markRecorded`); `onBlockSaveFailed` → `saveFailed(attemptId)`, shown in the log as the accepted `Your log didn’t save. Try again.` until a save succeeds; `recordedResult` keeps the row the shell wrote or read, read back through `ladderDraftFromRow` ahead of the local echo; and a `'known'` row for an attempt whose own richer save failed reopens the block (`reopenBlock`) so the retry restates it once. `discarded` and `durable: false` are not yet drawn (no accepted copy; an open owner item in the TASK-048 note). Proof: `e2e/refinement/task-048.spec.ts` (backend lane and synthetic twins). |

## Preparation guide content and approximate duration (TASK-034)

`src/state/preparation-guide.ts` is the authoritative reading of a Warm-up or Cooldown guide (REQ-034).
It is pure and writes nothing. The contract is `docs/specs/PREPARATION_GUIDE_CONTRACT.md`, and its
typed source record is `PREPARATION_GUIDE_SOURCES`. Each field reads one owner:

- the title from `sectionTypeLabel`, never `section_title` or `section_notes`;
- every prescribed movement in composed order (the active rows after a swap), named by `exerciseName`;
- the count of those movements;
- the approximate time, which is GEN-06's `estimateDuration` of the section alone, read as `~N minutes`.

`preparationGuideReading` follows the consumer's source through `loading`, `error`, `missing`
(`no-workout`, `not-composed`, `no-movements`) and `ready`.

| Task | Consumes | What it must do |
| --- | --- | --- |
| TASK-022 (concise Warm-up and Cooldown) | `composedPreparationGuide` (Review), `persistedPreparationGuide` / `preparationGuideReading` (Workout), `PreparationGuide` (`title`, `durationText`, `movements[].name`, `approximateMinutes`) | Done: `src/ui/preparation-guide.tsx` draws these readings on `/review`, `/workout` and the gallery `preparation` state, with no fixed duration, count or sample list. The live guide's separate clock (`preparation-clock.ts`) counts `approximateMinutes` down. |
| TASK-023 (Regenerate after the workout) | — | Keep the guide's section in Review's section order. Regenerate comes after the Cooldown. |

## Load guidance: prescribed target versus performed weight (TASK-036)

`src/state/refinement-load-guidance.ts` is the load-guidance read model (REQ-036, G24). It is pure and
writes nothing. The contract is `docs/specs/LOAD_GUIDANCE_CONTRACT.md`, and its typed source record
is `LOAD_GUIDANCE_SOURCES`.

- `prescribedLoad(columns, weightUnit)` is the prescribed target. It reads only `load_type`,
  `load_value` and `equipment_used`, through `loadText` and `equipmentName`. A unit is given for an
  `absolute` load only, and only the profile's. `range` is always `null` (`LOAD-RANGE-RULE`) and
  `perHand` is never stated (`LOAD-PER-HAND`).
- `performedLoad(row)` is a logged row's actual `weight` in its own `weight_unit`, or `null` when none
  was recorded.
- `LOAD_MEANINGS` gives each `load_guidance` kind's value and unit. `LOAD_DEFINITION_DEPENDENCIES`
  records the two open definitions (owner Eric).

`liveMovementReadings` (`src/ui/refinements/movement-readings.ts`) reads its load through
`prescribedLoad`. Review keeps `loadText`, so both contexts read the same words.

## V4 additive contracts (workout v4 TASK-002)

`schemas.ts` declares four optional, versioned documents — the saved preparation guide, the
optional conditioning load range, accepted-recommendation provenance and the request meaning —
plus the setup commit, the prepared training-context row and payloads, and the client capability
(`GENERATION_V4_ACCEPT`, `generationAccept`, `shapesUnreadableBy`). `v4-contracts.ts` is how
anything reads them: absent is the legacy shape, a known version is read, anything else is
`unreadable` and never guessed. Two producers so far, both emitted by generation only to a 4.3.0
reader: the Warm-up/Cooldown guide (TASK-009) and the request meaning (TASK-007); the client names
that reader since TASK-007. Contract: `docs/specs/V4_ADDITIVE_CONTRACTS.md`.

## The V4 program (workout v4 TASK-005)

`program.ts` resolves the one effective program full, section and swap generation compose: always
Balanced, and Recovery only for an explicit one-workout Recovery session (on the wire still the
`active_recovery` goal). A stored Goal, section toggle or Experience level decides nothing — the
candidate pools are `PROGRAM_SECTIONS` (V4's setup defaults) or Recovery's three, and Experience is
never read or sent. `programGoalOf` is the program in the legacy `goal_preset` vocabulary that the
request, the session snapshot, the intensity range and the advisory load rules still read;
`programOfSession` resolves a stored or reviewed session; `requestMeaningFor` maps the program onto
the TASK-002 `request_meaning` document, which generation emits to a 4.3.0 reader since TASK-007.

## The Balanced composition policy (workout v4 TASK-009)

One compact policy composes full, section and swap workouts. Its text is the system prompt's
`BALANCED COMPOSITION` section (`supabase/functions/_shared/prompt.ts`, since prompt `5.6.0`); its code
half is `composition-policy.ts`, pure and Deno-importable. `resolvePools` decides which empty
candidate pool refuses a request: preparation, the anchor, the first accessory grouping and the
cooldown are protected (`PROTECTED_POOLS`), while an empty conditioning or standalone-core pool is
left out (`OPTIONAL_POOLS`); an explicit Recovery session keeps its three required pools.
`compositionContextOf` reads TASK-002's compact multi-session context for composition — absent or
unreadable is the ordinary baseline — and marks a session as substantial conditioning only when it
was completed, measured and strictly over half its allotted time (`isSubstantialConditioning`).
`readPreparedContext` is the one reader full and swap generation use for the optional lookup
TASK-013 supplies; it never refuses a workout (a lookup that throws included). No score, weighting
window or quota exists here.

## The bounded generation read of the prepared context (workout v4 TASK-013)

`v4-generation-context.ts` (pure, Deno-importable) is what generation reads of TASK-012's stored
records. `preparedContextQuery` is the one bounded, user-scoped `training_contexts` read the edge
lookup sends (the summary and the movement records of the request's candidates, in the sections the
engine decides for, `NUMERIC_GUIDANCE_SECTIONS`); `compactTrainingContextFor` turns the rows into
TASK-002's compact input — the summary's recent sessions and periods, and per movement this request
can prescribe the guidance its record supports today. `preparedMovementGuidance` (moved here from
`v4-prepared-context.ts`, which re-exports it) is the one fallback: an increase only through the
engine's own `increase_valid_through` and never under Recovery; the held reference for a failed
refresh, another policy version or a lapsed increase; defaults for pending, invalidated or
number-less records. `movementGuidanceLines` is what the request states per movement: section, rep
band and the decision's direction, never a load. `PREPARED_CONTEXT_BOUND` declares every bound,
versioned. `v4-prepared-versions.ts` holds the two policy versions a record is read against, so the
Edge Functions need not import the engine.

## The prepared target on Review, accepted with its provenance (workout v4 TASK-014)

`v4-accepted-target.ts` (pure) is Review's reading of TASK-012's stored records and the accepted
target it becomes. `preparedTargets` finds each composed prescription's record by TASK-011's own
context key (`targetContext` → `advisoryContextKey`: movement, equipment, section, format, the
profile's unit, rep band; nothing outside the engine's scope) and reads it through
`preparedMovementGuidance` on the composition's day and Recovery request — the reading generation
uses; defaults give no entry, so the row shows no number. `acceptTargets` is what Review shows and
Start persists: the suggestion, or the athlete's override (`load-suggestions.ts`'s `LoadOverride`),
as the prescription's `absolute` load with TASK-002's `load_recommendation` provenance (a held
reference is recorded as a `hold` under `PREPARED_GUIDANCE_VERSION`). `acceptedTargetText` /
`acceptedTargetLoad` / `acceptedTargetPrefill` read the accepted target back from a saved row for
`/workout`, History and the first set's editable starting weight; a logged weight is never read
into it. `load-suggestions.ts` keeps only the site key, the override and the words: OVR-01c's
anchor-only suggestion and its rep advance are gone. `training-context-queries.ts` is the read.

## Old and new sessions in History, favorites and repeats (workout v4 TASK-018)

`session-detail.ts` reads a record's target row through `review.ts`'s `targetRowLoad` — the range,
the accepted target, or the row's own single guidance as saved (a legacy `60 lb`), in the profile's
unit — and each set's numeric RPE and categorical Effort as recorded; `/history/:id` titles the
column Effort and shows `RPE 8` as its own number. Nothing there reads a prepared record.
`v4-comparable-work.ts` (pure, Deno-importable) states when two runs did the same work
(`blockWork`, `prescribedWork`: structure, clock, each movement's equipment, target and load
guidance, range included) and what load a movement was recorded at (`recordedLoad`: a single
recorded weight, else unknown — never a range bound or midpoint). `favorite-progression.ts` draws a
best or a delta only between readings of equal work — and on Review only for the work the settled
composition repeats — and a ranged score only at the same recorded loads; `conditioning.ts`'s
`likeForLike` draws no comparison for a ranged piece, whose history carries no load context.
`v4-legacy-distance.ts` words a legacy distance repeat: kept exactly (Review's note), no replacement
for the slot (the swap dialog's `legacy_distance` state), and the explicit reps-or-time version by
regenerating the section. Review's swap no longer carries an accepted target's provenance or load
to another movement (`swap.ts`); an undo restores it.

## Optional conditioning load ranges, switched off (workout v4 TASK-015)

`v4-load-range.ts` (pure, Deno-importable) is the one place a conditioning load range is decided,
validated and read. `LOAD_RANGE_RULE` is TASK-036's open `LOAD-RANGE-RULE` and is null: ranges ship
switched off (owner decision 4, 2026-12-02), so no path emits one. `conditioningRangeFor` is the gate a
range must pass once the rule is set — loaded conditioning work on available equipment with configured
steps, a ready record for the same movement, equipment and format resting on confirmed history, a
stored range under the rule's source version, in the athlete's unit and the implement's per-hand
meaning — and returns that stored range unchanged (nothing is computed). `outputRangeViolations` is
what `validate.ts` refuses in any reply (full generation and both swap modes), through the existing
bounded correction. `loadRangeText` / `prescribedRangeText` read a range as `20–25 lb per hand`, never
a midpoint; `review.ts`'s `targetRowLoad` is the target row's one reading (range, accepted target, or
`loadText`) for Review, the set and circuit loggers, and History; `prescribedLoad` carries it to the
timed views. Review's swap carries a range only for the movement it was composed for (`swap.ts`).
Actuals stay the logged row's one optional `weight`.

## Reps/time conditioning and scheduled ladders (workout v4 TASK-010)

`conditioning-modality.ts` (pure, Deno-importable) states what new work may prescribe, for every
path that composes: reps or time (`NEW_WORK_MODALITIES`), never distance; one modality for every
movement of a conditioning block, beside the block's own clock or cap; catalog carries
(`TIMED_CARRY_IDS`, held to the seed's `carries` section by test) timed, never reps; and a ladder
whose rungs an alternating EMOM cannot reach — every movement in each window — on `ladder_timing`
`scheduled_starts`. `validate.ts` refuses a violation through the existing bounded correction (full
generation and both swap modes); `swapModalityViolations` holds a single replacement to its block's
modality, and Review's swap offers only movements that can take the slot's prescription
(`takesPrescription`: no carry for a rep slot, nothing for a legacy distance slot). Nothing is
rewritten or converted, and `distance` stays readable: its enum, readers, loggers and snapshots are
unchanged.

## Intensity is conditioning demand only (workout v4 TASK-007)

`conditioning-intensity.ts` (pure, Deno-importable) is what the 1–10 slider means. Full, section and
swap composition state one versioned compact directive (`conditioningDirectiveFor`,
`serializeConditioningDirective`): the effective value and its lower/ordinary/higher demand, or
`none` under an explicit Recovery session or with no conditioning pool. No lifting number reads
intensity — `LIFTING_TARGET_RIR` is the RIR server weight filling and Review's load suggestion
invert at when the model states none — and Home's suggestion no longer averages past prescribed
intensity into Generate. `intensityEffectOf` reads a saved or reviewed session: a V4 meaning with
conditioning in its composition set that demand; one without had no applied conditioning effect
and carries no Intensity label (`intensityLabelOf`); a legacy session keeps its number. The slider
value is a request, never measured exertion or Effort.

## Confirmed observation evidence (workout v4 TASK-008)

`v4-observation-evidence.ts` derives, purely, the evidence a `session_as_performed` payload holds
(`performedEvidenceSchema` keeps the session's `is_deload`): every set log at its final confirmed
revision (`mutation_revision`, `last_mutation_id`), every block result and MIG-B movement result,
each with its immutable prescription, role (section), format family (the shell's ladder override
included), units, equipment, target, date, set coverage and categorical Effort. It names TASK-030's
16 logging contexts (`OBSERVATION_CONTEXTS`, `CONTEXT_TREATMENT`) and reads each matrix column or
says why not (`EVIDENCE_SOURCES`). Null, zero, performed-unmeasured and absent stay four answers;
Effort is never a number; nothing is filled from a target, range, timer or schedule; performed time
is measured time only. Working-capacity and comparable-load eligibility keep the anchor rule set as
named exclusions (`EvidenceExclusion`). `setEvidence` and `evidenceIdentities` feed TASK-002's
`canonicalEvidence` / `evidenceDigest`. The bounded, user-scoped read is
`src/data/v4-observation-reader.ts`.

## Guides on Review and Workout, and section regeneration (workout v4 TASK-016)

A saved Warm-up or Cooldown guide (TASK-002's `preparation_guide`, block-less) is read by
`preparation-guide.ts` as before; its anchor rehearsal is listed as "<anchor> rehearsal"
(`rehearsalName`). `workout-progress.ts` reads a block-less guide section as `not_started` until the
athlete moves past it (the shell's passed set) or work after it has started — never as complete for
having nothing to record — so `/workout` opens at the Warm-up. `swap.ts`'s `swapInComposition` moves
every guide rehearsal linked to the replaced anchor to the new anchor (`followAnchorRehearsal`) and
rechecks `computed_duration_mins`. `section-regeneration.ts` says which section of Review's
composition may be regenerated (not preparation, not the anchor's section), for Review's control and
`generate-section` alike.

## Prepared training context (workout v4 TASK-012)

`v4-prepared-context.ts` computes the records a saving call stores in `training_contexts`: one per
comparable movement context (TASK-011's `advisoryContextKey`, its decision, reference, evidence
dates and coverage; conditioning never enters one and `conditioning_range` stays `null`), plus the
compact dated summary (seven-day attendance periods over the advisory policy's eight weeks, and each
attended session's focus, patterns, measured conditioning share and known purposeful core; unknown
stays `null`). A routine save writes the contexts its session touched and the summary; every
context only for initialization or repair (no usable summary) or when a record is missing, not ready
or from another policy version. `asCompleted`, `withObservation` and `observationBasis` describe the
saving session as the database will hold it, for its identity check; each record names the stored
revision it was computed against (`base_revision`). `preparedMovementGuidance` is the one fallback
every consumer uses: a ready, current, unexpired decision; else the still-valid demonstrated
reference (failed refresh, older policy, expired increase); else ordinary defaults (pending,
invalidated, no number). Since TASK-013 each movement payload carries the engine's own
`increase_valid_through`, and the fallback lives in `v4-generation-context.ts`. The refresh document's schemas are in `schemas.ts`
(`trainingContextRefreshSchema`). The data half is `src/data/v4-prepared-context.ts`.

## Compatible fallback set (workout v4 TASK-020)

`v4-fallback-set.ts` names what a V4 release falls back to (`docs/specs/V4_FALLBACK_SET.md`): the
schema kept (`RETAINED_MIGRATIONS`), the then-current functions (`THEN_CURRENT_RELEASE`: the V4 base
commit, prompt 5.4.0, contract 4.2.0) and this client's release switch. `V4_CLIENT_RELEASE` is `'v4'`;
a rollback commit sets it to `'fallback'`, and `v4ClientWiring` then names the 4.2.0 reader
(`GENERATION_ERROR_ACCEPT`), computes no prepared context at Finish and reads no prepared targets on
Review, while every V4 reader stays. `releaseClients` in `src/app/auth-client.ts` is the one place the
switch is applied. The offline rehearsal is `src/data/v4-fallback-set.test.ts`.
