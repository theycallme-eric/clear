# TASK-010 — Reps/time conditioning prescriptions, timed carries and scheduled ladders (#774)

Body `clear-workout-v4-20261203`, attempt 1, base `e50bd27c`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-010 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-009, AC-V4-009-01 … 05, and completion owner of JOURNEY-005 (ENTRY-009 `/review` → `/workout`).
S2 chain: after TASK-009, before TASK-007.

- New conditioning work uses one exercise prescription modality per block (reps or time), beside an
  independent block clock or cap. Carries stay timed and never get reps. No calorie modality.
- Full, section and swap paths emit reps or time only. Distance is never emitted for new work and
  metres are never relabelled as seconds. Legacy distance values, readers, enums and snapshots stay.
- A ladder whose work is every movement in each window uses `ladder_timing` `scheduled_starts`, not
  a plain alternating EMOM. A short ladder is not held to a main ladder's total. Fixed work ends when
  done; a cap is not work to fill.
- Review and Workout show the reps or seconds through the existing badges and rows, with the existing
  entry for that modality (no new component).
- V3 conditioning guidance is preserved, including after TASK-009's removed sentence. Conditioning may
  be heavily loaded from supported catalog movements, with no Olympic lift required.

## Design

### The rules, once — `src/state/conditioning-modality.ts`

Pure and Deno-importable; the Edge validator and the browser's Review swap import it.

- `NEW_WORK_MODALITIES = ['reps', 'time']`. `distance` stays a stored/readable value only.
- `TIMED_CARRY_IDS`: the four catalog exercises whose `sections` include `carries`
  (`farmers-carry`, `overhead-carry`, `rack-carry`, `suitcase-carry`). Candidates carry no `sections`
  column, so the list is code, held to the seed by test.
- `conditioningModalityViolations(workout, { sections })` returns, per path:
  - `distance`: any new prescription in `distance` (any section). The message asks for "a reps or time
    target of its own (metres are not seconds)". Nothing is rewritten.
  - `timed_carry`: a carry whose modality is not `time` (any section; covers distance carries too).
  - `one_modality`: a block in the **conditioning section** whose movements mix modalities. The
    block's clock/cap is not read: a 12-minute AMRAP of rep targets is one modality.
  - `scheduled_ladder`: an `emom` without `ladder_timing`, two or more movements, where a movement's
    `target_sequence` has more rungs than the minutes the alternation gives it
    (`alternatingTurns`, the same `(m − 1) % size` rule as `emom.ts`). That is "every movement in each
    window" written as an alternating EMOM; the message names the exact `scheduled_starts` timing. A
    true alternating EMOM whose ladders fit their turns is accepted.
  - Sections outside the enabled set are skipped (check 3 already refuses them).
- `swapModalityViolations`: a single swap's replacement must take the modality the staying members of
  its conditioning block hold (`keptModality`; none/mixed/legacy distance → only the general rules).
- `takesPrescription(modality, id)`: Review's in-memory swap keeps the slot's prescription, so a carry
  is offered only for a timed slot, and a legacy distance slot is offered no replacement.

### Where it runs

- `supabase/functions/_shared/validate.ts` `validateComposition`: after the existing execution
  invariants, every violation is a `generation.malformed_prescription` hard violation (check 5 for
  modality/carry/one-modality, 6 for the scheduled ladder; `MODALITY_CHECKS`). It flows through the
  existing bounded correction: one corrected retry, then the typed `GENERATION_FAILED`. Full
  generation (`generate-workout`) and both swap modes (`generate-section`, via `swapValidator`) reach
  it.
- `supabase/functions/_shared/swap.ts`: `checkSwapShape` adds the single-swap modality check; the
  conditioning slot's directive gains one line (`- prescribe time, as the movements staying in this
  block do; carries are timed`, or `- prescribe one modality, reps or time, for every movement of the
  block; carries are timed`).
- `src/state/swap.ts` `compositionSwapOptions` (Review swap) filters by `takesPrescription`.

### Prompt 5.7.0 (contract unchanged)

`SYSTEM_PROMPT` and `docs/specs/generation/PROMPT_v4.md` (byte-for-byte). The output contract is
byte-identical (TASK-009's sha256 pin still holds): `distance` stays in its vocabulary for legacy
readers, and the validator refuses it for new work.

- `BALANCED COMPOSITION`: "it may be loaded" → "it may be heavily loaded".
- `SECTION COMPOSITION`: "- Conditioning uses two to four movements per block, all reps or all time,
  with sustainable flow and practical setup."
- `CONDITIONING COMPOSITION` (V3 text otherwise verbatim):
  - the rowing estimate "rows of 150/200m at 35/45s" is removed (it implied distance work);
  - "Two-movement ladders without companions should start around 50–60 total reps each, adjusted…"
    → "Main two-movement ladders … 50–60 total reps each, shorter ones fewer, adjusted…";
  - "In supported scheduled ladders, the hardest rung should occupy roughly half its window." →
    "When both movements share each window, use scheduled_starts, whose hardest rung should occupy
    roughly half its window.";
  - carries line → "Never distance or calories. Carries use time, usually 30–45s, including suitcase
    carries for grip; no carry reps or invented weights."
- LADDER TIMING is byte-identical, so the size check's ladder allowance (736 bytes) and bound
  (15,653) are unchanged.

### Carry-over from TASK-009 — conditioning sizing confirmed

TASK-009 removed "For a typical 30-minute conditioning request, about 15–20 minutes of conditioning in
one or two blocks is a guide; … Adapt to shorter requests and other work." That sentence was a
session-share allocation, not V3's total-work sizing. V3's sizing is intact and now test-bound:
"Size fixed work from the sum across all rounds/rungs, not the pattern alone", "roughly 10–15 minutes
of work with a cap about 1.3 times expected work", the per-rep second estimates, "Adjust for movement
quality and fatigue", "allow 60–90s between blocks". What went with the sentence: "one or two blocks"
and "Adapt to shorter requests" (now `DURATION`'s reverse-priority drop). [inferred] Neither is
total-work sizing.

## Changes

- New: `src/state/conditioning-modality.ts`, `src/data/v4-conditioning-modality.test.ts`,
  `src/test/v4-conditioning-fixtures.ts`, `e2e/v4/task-010-modality.spec.ts`.
- Edge (S2): `supabase/functions/_shared/validate.ts`, `swap.ts`, `prompt.ts` (5.7.0).
- Client: `src/state/swap.ts` (Review swap options).
- Docs: `docs/specs/generation/PROMPT_v4.md` (5.7.0 note, §2), `GENERATION_CONTRACT.md` (§5 comment,
  §6 V4 note), `src/state/README.md`.
- Older tests updated (listed below for UAT): `src/test/generation-prompt.test.ts`,
  `src/data/v4-composition-policy.test.ts`, `src/data/v4-program-resolution.test.ts`,
  `src/test/generation-hydration.test.ts`.
- No migration, no SQL, no UI component, no change to readers, enums, snapshots, loggers or the
  client Accept. No gallery state applies (no presentation change; existing badges and rows).

## Tests

### `src/data/v4-conditioning-modality.test.ts` (the task check; 44 cases with `it.each`)

The full path runs through the offline generation test double: `composition-lane.ts` mounts the
shipped `generate-workout` pipeline (prompt, validator, bounded retry, hydration) with recorded model
replies over the committed seed. A global `fetch` guard fails the file if anything else is reached.
Fixtures: `src/test/v4-conditioning-fixtures.ts` (Home gym, Full body, 45 min; a timed circuit with
`farmers-carry` 40 s, then the owner's Alchemy ladder 1→5 burpees / 5→1 push-ups on
`scheduled_starts`; the refused variant has a 40 m carry in a reps/time/distance block and the ladder
as a plain 5-minute EMOM).

- **AC-01:** carry ids equal the seed's `carries` section; a timed circuit with the carry, a 12-minute
  AMRAP of reps and a capped For Time of seconds are each valid (clock independent); a mixed block is
  refused naming each movement; a carry in reps is refused in conditioning and in an accessory
  superset (timed carry there is valid); no calorie modality exists and none is added; through the
  lane, the mixed reply is refused, corrected once, and the accepted workout has one modality per
  conditioning block and a 40-second carry.
- **AC-02:** distance refused anywhere (a warm-up movement in metres), never rewritten; twice refused
  → `GENERATION_FAILED` after exactly two calls, nothing hydrated or saved; the accepted workout is
  reps/time throughout and persists that way (`persist_session` transcription); unit swap
  (section path) mixing modalities or prescribing distance refused, a timed unit accepted; single swap
  must take the staying members' modality, a carry offered reps or (in a reps block) seconds is
  refused; the swap directive states the modality and `performSwap` refuses twice → two calls, error,
  nothing written; Review swap offers a carry only for a timed slot, none for a reps slot, and nothing
  for a legacy distance slot; entry follows the modality (Seconds/Reps; a 35 entry lands in
  `actual_duration_seconds` or `actual_reps`); legacy distance still parses under the 4.1.0/4.2.0/4.3.0
  snapshot readers, displays `400 m`, labels `Distance (m)`, logs to `actual_distance`; the output
  contract still names distance for readers.
- **AC-03:** `alternatingTurns` matches `emom.ts`; the Alchemy ladder as a plain EMOM is refused with
  the exact `scheduled_starts` timing; the scheduled version validates and `ladderRoundReadings` puts
  both movements in every round; a true alternating EMOM whose ladders fit is accepted, one rung more
  is refused; a 15-reps-each ladder is accepted end to end and the prompt scales the 50–60 guide to
  main ladders; For Time finished at 8 of 15 minutes is finished at 8 (`forTimeView`) and a long cap
  over short work validates.
- **AC-04 (unit half):** the circuit reads `1 × 40 sec`, `1 × 30 sec`, `1 × 40 sec`; the ladder
  `1-2-3-4-5 reps` / `5-4-3-2-1 reps`.
- **AC-05:** each of V3's 18 reviewed conditioning clauses is either present verbatim (12) or listed
  with its replacement and the guidance it keeps (6); total-work sizing present after TASK-009's
  removal; roles, transitions, EMOM recovery, ladder timing, cap semantics and timed carries present;
  "heavily loaded"; the 12 demanding movements are all seeded conditioning movements, four of them
  dumbbell/kettlebell-loaded; no Olympic lift is in the conditioning pool or named; a heavy
  thruster/swing/burpee block plus the ladder is accepted end to end; prompt 5.7.0, contract 4.2.0.

### `e2e/v4/task-010-modality.spec.ts` (JOURNEY-005 route proof; 2 cases)

Synthetic and contained: every request is answered in the page's routes; `generate-workout` is the
same offline lane; Start's `persist_session` / `start_session` / reads go to the transcribed session
functions; Playwright's clock runs the scheduled ladder. Nothing is forwarded or metered.

- **ENTRY-009, phone 390:** a first-workout athlete chooses Full body, 45 min, Generate. The first
  composition is refused and corrected within the one retry (the correction names the carry, the
  mixed block and the `scheduled_starts` timing). Review: two Conditioning groups with badges
  `CIRCUIT`, `EMOM`; rows `01 farmers carry`/`40 sec`, `30 sec`, `40 sec`; ladder rows
  `5 rungs · 1-2-3-4-5 reps` / `5-4-3-2-1 reps`; rounds R1 `1 × burpees`, `5 × push ups` … R5; no
  distance anywhere, no reps in the circuit; axe clean. Start: the saved rows are time/40 s for the
  carry and reps sequences for the ladder, none in distance. Workout: the same badges, `1. farmers
  carry` `40 sec` rows, `5 rounds · a new round every 01:00`, `burpees · 1 → 5 reps · +1 per round`;
  axe clean. The carry's existing entry (`Log set 1`) has `Seconds`, no `Reps`, no `Distance`. After
  the schedule runs, the ladder's existing `Log results` offers `Round 1: 1 / 5 reps` … `Round 5:
  5 / 1 reps`.
- **Recovery, phone 320:** two refused compositions end in the existing exhausted error ("Generation
  could not complete after two attempts." with the request id) on `/generate`; two calls, the third
  recording never asked for, nothing persisted; Cancel returns to Generate with the inputs kept.

### Mutation checks (each restored and confirmed byte-identical)

| Mutation | `v4-conditioning-modality.test.ts` |
| --- | --- |
| one-modality rule off | 4 failed |
| distance rule off | 2 failed |
| carry rule off | 4 failed |
| scheduled-ladder rule off | 2 failed |
| alternation turns off by one | 1 failed (after adding the one-rung-more case) |
| validator hook off | 4 failed |
| swap shape modality check off | 2 failed |
| Review swap filter off | 1 failed |
| legacy distance slot swappable | 1 failed |
| one carry missing from the list | 1 failed |
| swap directive modality line off | 1 failed |

## Older tests updated (for Eric's UAT)

None skipped or deleted. Version and wording only:

- `src/test/generation-prompt.test.ts`: "stamps V4 REQ-008 as 5.6.0 …" → "stamps V4 REQ-009 as 5.7.0
  over V4 REQ-008 and REQ-005 …"; version 5.7.0 and the 5.7.0 spec note asserted.
- `src/data/v4-composition-policy.test.ts` (TASK-009): `BALANCED_COMPOSITION` now contains "it may be
  heavily loaded."; the contracts case expects prompt 5.7.0 (contract 4.2.0 and the output-contract
  sha256 unchanged).
- `src/data/v4-program-resolution.test.ts` (TASK-005): prompt version 5.7.0.
- `src/test/generation-hydration.test.ts` "infers no timing for a legacy block, ladder or not": the
  legacy EMOM ladder fixture is now 10 minutes (interval 120 instead of 60), so its alternation reaches
  all five rungs. The 5-minute version is exactly what REQ-009 now refuses at §6 (every movement in
  each minute), and the test reaches hydration through §6. The assertions (no `ladder_timing` key
  inferred, five rungs kept) are unchanged.

## Failures and corrections

- First full `npm test`: 4 failures — the three version/wording cases above and the hydration fixture.
  Corrected as listed.
- Prompt bytes: a first draft grew the system prompt by 343 bytes, which would have left TASK-013
  almost nothing under the strict bound. Rewritten to +82 bytes by changing V3 sentences minimally
  instead of adding a new paragraph; LADDER TIMING left byte-identical so the bound is unchanged.
- `npx tsc`: spreading a `Prescription` (a discriminated union) with overrides failed to type in the
  new test; replaced with a typed `like(base, change)` helper.
- e2e exploration: Review rows include their ordinal (`01 farmers carry`); the scheduled ladder has no
  early finish, so its result entry is reached by running the schedule on Playwright's clock; the
  carry's `Log set 1` dialog must be closed before `Hide load entry`; the exhausted error is the
  "could not complete after two attempts" alert (Cancel/Dismiss, no Retry). Each corrected in the
  spec. Leaving a section with Next would write a block result the synthetic app refuses, so the spec
  moves with All sections.
- A unit swap case first failed on check 2 (kettlebell swing given bodyweight equipment) rather than
  on modality; the fixture now names its real equipment.

## Verification (exact)

Run in the worktree, after `npm ci` (exit 0). No backend credentials here; no paid model call, no
deployed function, no Deno, no migration or SQL.

- `npx vitest run src/data/v4-conditioning-modality.test.ts --passWithNoTests=false`: 44 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-010-modality.spec.ts
  --project=mobile`: 2 passed (8.7 s). It ran on its own Vite origin with placeholder public values
  (no credentials here), as TASK-006's spec does; every request is answered in the page.
- `npm test`: exit 0; 290 files; 6723 passed, 18 skipped. The 18 skips are the backend cases of
  `v4-rls.integration.test.ts` and `v4-observation-reader.integration.test.ts` (no credentials here;
  **not proof**, not this task's).
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 175 warnings (the same count as base; changed files lint clean).
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0 ("src/data/database.types.ts is current").
- Prompt sizes (same measurement as TASK-009's wrapper; bound unchanged):

  | Prompt | Before (5.6.0) | After (5.7.0) |
  | --- | --- | --- |
  | System prompt | 9,571 | 9,653 (+82) |
  | Strict bound (14,661 + 256 + ladder 736) | 15,653 | 15,653 |
  | Fixture prompt | 14,938 | 15,020 |
  | Fixture + representative 6-session prepared context | 15,400 | 15,482 |
  | Headroom with context / without | 253 / 715 | **171** / 633 |

## Open items and assumptions (for the controller, reviewer and owner)

1. **To TASK-013:** headroom under the unchanged strict bound with the representative 6-session
   context is now **171 bytes** (was 253). Movement guidance must fit in that, or need an owner
   decision on the bound.
2. **Visible behaviour change (UAT):** in Review's swap, a carry is no longer offered for a reps slot
   (it would have been given invented reps), and a legacy distance slot — reachable only through a
   restarted legacy favorite or session — now shows the existing "nothing else here fits" empty state
   instead of offering movements that would inherit the metres. TASK-018 owns exact or explicit
   compatible repeats of legacy distance favorites.
3. **What counts as a conditioning block** is a block in the conditioning section. A conditioning-style
   block in another section (for example a core EMOM) is not held to one modality; the distance and
   timed-carry rules apply in every section. [inferred]
4. **Scheduled-ladder intent is read structurally:** a plain EMOM with two or more movements is refused
   only when a movement's ladder has more rungs than the minutes the alternation gives it. A plain
   EMOM whose ladders fit their turns is a true alternating EMOM and is accepted. [inferred]
5. **Carries are the catalog's `carries` section** (four ids, held to the seed by test). A carry added
   to the hosted catalog outside the seed would not be known until the list is updated.
6. **Machines in reps:** "no calorie modality" holds structurally (the enum has none; none added) and
   the prompt says "Never distance or calories". A rowing machine or bike given a reps target is not
   refused. Owner to decide whether machine reps should be refused (that would be a new rule).
7. **The output contract still lists `distance`** (byte-identical and hash-pinned since TASK-009, and
   legacy readers hold it). New work is held to reps/time by the system prompt and the validator.
   Dropping it from the offered vocabulary is a contract-version decision for later.
8. **V3 sizing carry-over confirmed** (see Design): TASK-009's removed sentence was a session-share
   allocation; V3's total-work sizing is intact and now test-bound. "One or two blocks" went with it.
9. Nothing was checked against real model output (no paid call allowed). Server changes take effect
   only after the edge functions are redeployed.
10. The e2e is synthetic (UI and contract proof); persistence is the transcribed `persist_session`,
    not the hosted backend.

## Next action

The controller commits/verifies with the brief's commands and runs the independent review. Then
TASK-007 continues the S2 chain (prompt now 5.7.0).
