# FIX — Prompt and rejecting checks agree (prompt 5.10.0), 2026-12-09

Body `clear-workout-v4-20261203`, pre-release fix. Branch `fix/workout-v4-prompt-checks-20261209`, cut
from build head `7650f4ba`. Local commit only: nothing pushed, no PR, no deploy, no migration, no
paid model call, `LIVE_MODEL_TESTS` never set.

## Intended outcome

A release rehearsal (read-only review of build head `7650f4ba`, prompt 5.9.0) found that the
instructions the model receives and the checks that can reject its answer disagreed. A real answer
could fail validation on both attempts and end `generation.exhausted`. Each gap is the code not
matching the owner-approved requirements (REQ-008 "Integrated purposeful core … Honest duration
counting … preserve strict assembled-size and contract checks"; REQ-009 one modality per
conditioning block, timed carries, no distance for new work). No product decision was needed.

Make the prompt and the checker agree with the approved text:

1. Conditioning modality: keep the checker rule; make the prompt say it consistently.
2. Duration: state the allowance and the limit in the checker's own numbers; report an overrun in the
   correction alongside any other failure.
3. Core: let purposeful core sit in accessory or conditioning work, as the approved policy says.
4. Remove distance from the output format text; say where superset/circuit rest goes.
5. Bump the prompt version.

## Changes

### 1. Conditioning modality (checker unchanged)

The checker's time-only set is the catalog carries (`TIMED_CARRY_IDS`: farmers, overhead, rack,
suitcase), and `one_modality` refuses a conditioning-section block that mixes reps and time. The
machines, sleds and battle ropes are time-only in practice because distance and calories are refused.

`SYSTEM_PROMPT`, `CONDITIONING COMPOSITION`:

- The high-demand list is split by how each movement is prescribed: `burpees, db-thruster, swing,
  snatch, box-jumps, squat-jumps, high-pulls; time-only rowing-machine, assault-bike, sled-push,
  sled-pull, battle-ropes.` The same twelve movements and their demanding role are kept (V3 guidance).
- New sentence: `A carry or time-only movement makes its block all time.` This settles the
  "…and carries complement it" pairing: a block that complements burpees with a carry is a time block.
- Kept: `- Conditioning uses two to four movements per block, all reps or all time, …` and
  `Never distance or calories. Carries use time, … no carry reps or invented weights.`

### 2. Duration

- `duration.ts`: `durationCeilingMins(target)` = `Math.round(target × (1 + DURATION_TOLERANCE))`.
  `checkDuration` now uses it, so the stated limit and the enforced one come from one function.
- Request block: `effective_duration_target_mins: 45 (limit 54)`. This costs 11 bytes, which is cheaper
  than explaining the 20% rule in the system prompt.
- `DURATION` (system prompt): `Code counts 40s per set or round of each movement (twice if per_side),
  rest between sets or rounds, a timed block's whole timer or cap, and 30s per exercise and per
  section; over the limit fails.` These are `WORK_PER_SET_SECONDS`, `SIDES_PER_SIDED_SET`,
  `TRANSITION_SECONDS`, the full-clock rule for timed blocks, and the limit.
  `src/data/v4-prompt-rule-coverage.test.ts` holds the numbers to the constants.
- Correction message (`validate.ts` `validateComposition`): when the answer fails any other check, the
  duration overrun is also computed. If it overruns, its usual detail (longest block, totals, limit)
  is added as a final line after the other failures. The code is still the first failing check's.
  The answer is still refused, with one corrected retry and then the typed failure. Only the
  reporting changed. A parse or schema failure never reaches the validator, so it says nothing
  extra.
- Section regeneration (`swap.ts` `sectionValidator`): passes `overrunDetail`, so a refused section
  reports the whole session's overrun, which is the duration this path is held to. Its own two-stage
  verdict is unchanged. Swap uses the default.

### 3. Core — option chosen

**Chosen:** when a request offers the core group and an accessory or conditioning group, check 1
accepts core-group movements inside those host sections. Check 2 then reads the core candidate's own
`usable_equipment`, and the conditioning modality rules still apply to the block. The prompt says so
in one place, the core group's heading: `CANDIDATES — core (also usable in accessory and
conditioning)`. It names only the hosts this request offers.

**Why this option:**

- It is the smallest change that matches REQ-008's approved text, "Purposeful core is integrated
  into accessory or conditioning work (including supported ladders or EMOMs) where it fits".
- Without it, most core movements cannot be integrated anywhere. In the seed, plank, dead-bugs,
  side-plank and pallof-press are offered only in the core group.
- It needs no change to retrieval, SQL or the migration, so there is no new pool and no new query.
- It is consistent by construction: `coreHostSections` (`prompt.ts`) drives both the heading and
  `candidateIndex` (`validate.ts`), so the prompt and the checker cannot disagree about it.

**Rejected alternatives:**

- Adding core ids to the accessory or conditioning pools in SQL: needs a migration, which is out of
  scope.
- An unconditional system-prompt line: it would also reach section regeneration and swap, which
  offer one group only.
- Telling the model "only that section's group, even for core": contradicts the approved policy.

**Paths:**

- Full generation offers every group, so it gets the heading and the acceptance.
- Section regeneration (`sectionPromptInput`) and swap (`swapPromptInput`) are offered their one
  group. They see no core heading and no note, and the checker refuses a core-group id there.
- The system prompt is shared and says nothing path-specific about this.
- Check 1's refusal message adds "or the core set" only when the section is a host this request
  offers.

### 4. Output contract text, superset/circuit rest

- `"modality": "reps|time"` (from `NEW_WORK_MODALITIES`), was `reps|time|distance — never rounds`.
- `"distance_unit": "null"`. The key stays because the strict zod schema requires it.
- `"overview": "null"` and `"section_notes": "null"`. The system prompt already says to return both
  as null, so the contract no longer repeats the sentence. This pays for bytes without losing meaning.
- `"round_rest_seconds": "… — shared rest between rounds"`.
- The zod schema, enums and readers are untouched. The parsed shape is unchanged, so
  `CONTRACT_VERSION` stays `4.2.0`, and legacy `distance` rows still parse, display and log.
- `STRUCTURES`: `- circuit: …, fixed rounds, round_rest_seconds after a round.` The superset line
  already matched the checker exactly (`shared rest only in round_rest_seconds, member rest_seconds
  0/null`) and is unchanged. Member rest is refused only for supersets, so the prompt does not claim
  it for circuits.
- Removed as duplicates:
  - `DURATION`'s `; recovery favors gentle mobility`. BALANCED COMPOSITION's
    `recovery true: gentle mobility and recovery flow only.` still says it.
  - `Your estimated_duration_mins is diagnostic only; code checks plausibility.` The contract's
    `estimated_duration_mins` line still says it.

### 5. Version

- `PROMPT_VERSION` `5.9.0` → `5.10.0`. This is a minor bump: rules were stated, no output field moved,
  and the verdict only widened (for core), as with the 5.6.0–5.9.0 bumps.
- Changed together:
  - the `prompt.ts` history comment;
  - `docs/specs/generation/PROMPT_v4.md`: header version, a `5.10.0` note, the §2 system prompt copied
    byte for byte, the §3 request and heading template, and a §4 retry note;
  - `docs/specs/generation/GENERATION_CONTRACT.md`: §4 and §6 V4 notes, and §7 "as built" numbers;
  - every `PROMPT_VERSION` assertion.
- Stored fixture data that carries `prompt_version: '5.9.0'` (`v4-accepted-target.test.ts`,
  `v4-load-range.test.ts`, `v4-adaptive-loop-fixtures.ts`) is saved-session data, not the current
  version, and is unchanged.

### Fallback set wording

TASK-020's documented fallback set claimed `OUTPUT_CONTRACT` was "byte-identical before and after V4".
Item 4 makes that false by design. Updated:

- `docs/specs/V4_FALLBACK_SET.md` §1 and §4, and the `src/state/v4-fallback-set.ts` comment: same keys
  in the same order, V4's offered values a subset of the then-current ones, the same 4.2.0 schema,
  byte-identical until 5.10.0.
- The rehearsal's assertion now checks exactly that. A workout composed by either prompt is still one
  shape.

### Registry for inline refusals

`validate.ts` gained `EXECUTION_INVARIANTS` (`ladder_timing_inactive`, `enabled_clock`,
`superset_member_rest`, all check 6). The three inline refusals now name their entry instead of a
bare `6`. The check numbers are unchanged. This lets the coverage test enumerate every rule.

## Bytes (the strict check, unchanged)

Bound = `REVIEWED_V3_TOTAL_BYTES` 14,661 + `PROMPT_GROWTH_TOLERANCE_BYTES` 256 +
`LADDER_TIMING_PROMPT_BYTES` 736 = **15,653** (LADDER TIMING was not edited, so the allowance did not
move). No bound or constant changed. Measured with the same expressions the two size tests use:

| Measurement | Before (5.9.0) | After (5.10.0) | Bound | Headroom before → after |
| --- | ---: | ---: | ---: | ---: |
| System prompt | 9,653 | 9,814 | | |
| Output contract | 2,452 | 2,287 | | |
| Size fixture `promptInput()` (no context) | 15,029 | 15,036 | 15,653 | 624 → 617 |
| With `preparedContextFixture()` | 15,491 | 15,498 | 15,653 | 162 → 155 |
| With the lookup's representative context | 15,574 | 15,581 | 15,653 | 79 → 72 |
| Worst case: a 600-byte (`PREPARED_CONTEXT_BOUND.maxBytes`) block | 15,608 | 15,615 | 15,653 | **45 → 38** |
| Six-pool Balanced full-body 45 min, Intensity 5 (seed, Home) | 37,851 | 37,902 | not bounded | |

- How the added text was paid for:
  - System prompt +161 net:
    - the duration sentence +196, less the two removed duplicates (−33 and −75), so +88;
    - the time-only list split +10;
    - the time-block sentence +56;
    - the circuit field +7.
  - Request limit +11.
  - Output contract −165: modality −26, distance_unit −52, overview −37, section_notes −41, round
    rest wording −9.
  - Net +7 on the bounded fixture.
- The six-pool prompt grows 51 bytes: +161 system, −165 contract, +11 limit, and the 44-byte core
  heading note, which appears only when the core group is offered. The size fixture offers no core
  group.

## Tests added

- `src/test/v4-risky-shape-fixtures.ts`: reusable stand-in answers on seed ids.
  - `seedPools()` / `seedPromptInput()` read the six Balanced pools through the transcribed candidate
    query, with Home equipment and full body.
  - Blocks: `emomBlock`, `amrapBlock`, `forTimeBlock` (15 min cap), `everyWindowEmomLadder` (the
    scheduled_starts ladder), `alternatedEmomLadder`, `cappedLadderBlock` (capped_window),
    `mixedModalityBlock`, `timedCarryBlock`, `coreInConditioningBlock`.
  - Sections: `coreInAccessorySection`, `coreWithWrongEquipment`.
  - Whole answers: `answerWith`, `answerOfSeconds` (to the second), `mixedAndOverrunAnswer`.
- `src/data/v4-prompt-rule-coverage.test.ts` (26 tests).
  - It enumerates `HARD_CHECKS` 1–7, `DURATION_CHECK`, `EXECUTION_INVARIANTS`, `MODALITY_CHECKS`,
    `LOAD_RANGE_CHECK` and four schema-level refusals (`json_only`, `strict_keys`, `modality_enum`,
    `ladder_timing`).
  - Each rule maps to the exact sentences that state it in the assembled prompt (system + user
    message + output contract), for the Balanced full-body 45-minute Intensity-5 request over the six
    default seed pools.
  - It fails on an unmapped rule or a stale mapping. A tripwire counts the `violations.push(` sites in
    `validate.ts` (8), so an unregistered refusal fails too.
  - It also checks that the duration numbers equal the constants, that the limit is 54, that the
    contract offers no distance value, and that the split high-demand list is exactly 7 + 5.
- `src/data/v4-risky-shapes.test.ts` (22 tests). These run through the real `validateComposition` and,
  via `composition-lane.ts`, the mounted `generate-workout` / `generate-section` pipelines with an
  injected provider double. The global `fetch` is stubbed to throw.
  - The fixture input assembles byte-for-byte the prompt the mounted pipeline sends.
  - EMOM, AMRAP, for_time (the cap is charged in full), the every-window EMOM ladder and the capped
    ladder are accepted.
  - The alternated EMOM ladder is refused, naming the scheduled timing.
  - The mixed reps/time block is refused, with no duration line because it fits. The all-time variant
    is accepted.
  - The core-only ids are offered only in the core group. Core in accessory is accepted, including end
    to end through generate-workout with hydration and acceptance. Core in a timed conditioning block
    is accepted.
  - Wrong core equipment is refused (check 2). Core is refused, with no heading note, when the core
    group is not offered (one-pool section or swap input).
  - Duration to the second: 54:29 is accepted (54 min) and 54:30 is refused (55 min, "1 min over the
    54 min limit").
  - Mixed modality plus overrun: the detail carries both, under the MALFORMED code. Through the
    composer, the one retry's correction carries both, and the corrected answer returns 200.
  - A schema-failing answer's correction says nothing about duration.
  - A section regeneration's correction carries the modality failure and the whole session's overrun.
    The section prompt has no core group or note.

## Wording tests updated (for the owner's UAT)

Each asserts exact prompt or contract text. No behaviour or saved-data assertion was weakened, skipped
or deleted.

1. `src/test/generation-prompt.test.ts`
   - REQ-010 test: the contract strings are now `"overview": "null",` / `"section_notes": "null",`.
     The system prompt sentence assertion is unchanged.
   - Version test renamed: `5.10.0`, and the spec carries the `5.10.0` note.
   - `candidateHeadings` strips any parenthetical heading note, not only the relaxed one.
   - Time-aware test: `effective_duration_target_mins: N` now also asserts `(limit M)`. The removed
     `recovery favors gentle mobility.` is replaced by the BALANCED recovery line.
2. `src/data/v4-composition-policy.test.ts`: `PROMPT_VERSION` `5.10.0`, and the `OUTPUT_CONTRACT`
   sha256 pin moved from `882d4349…` to `0ab8dfeb…`, with the old hash kept in a comment.
   `CONTRACT_VERSION` and the request-key assertions are unchanged.
3. `src/data/v4-conditioning-modality.test.ts`
   - V3 preservation: the high-demand clause is added to `REPLACED`, with what replaced it and the V3
     guidance it keeps. The loaded-movement parser splits on `; time-only`, and the same 12 movements
     and the same 4 loaded ones are still asserted.
   - Legacy-distance test: the two `OUTPUT_CONTRACT` distance strings now assert `reps|time` and a
     null `distance_unit`. The enum, snapshot readers, display, entry and `generationOutputSchema`
     assertions for legacy distance are unchanged, and `generationOutputSchema` parsing is asserted
     again.
   - Version `5.10.0`.
4. `src/data/v4-fallback-set.test.ts`: `then.prompt.OUTPUT_CONTRACT === OUTPUT_CONTRACT` (byte
   equality) is now same keys in the same order, every V4 offered value contained in the then-current
   contract's, and an equal `CONTRACT_VERSION`. The acceptance still parses under the then-current
   strict schema.
5. `src/data/v4-intensity-separation.test.ts`, `src/data/v4-program-resolution.test.ts`:
   `PROMPT_VERSION` `5.10.0`.

The strict size tests (`generation-prompt.test.ts` "reviewed V3 budget and request isolation",
`v4-assembled-prompt-size.test.ts`, `v4-generation-context-size.test.ts`) are untouched and pass.

## Failures and corrections

- The first draft of the duration sentence plus the time-only additions put the worst-case
  (600-byte context) measurement **98 bytes over** the bound, and the representative context 64
  over.
  - Corrected by tightening the duration sentence, removing the two duplicates above, and narrowing
    the contract text.
  - The LADDER TIMING section was deliberately left alone. Its bytes feed its own allowance, so moving
    text into it would raise the bound in effect.
- The new composition-lane tests first got HTTP 400: the request id `req_prompt_checks_20261209` does
  not match `^req_[0-9a-z]+_[0-9a-z]+$`. Renamed to `req_promptchecks_20261209`.
- A combined fixture (core-in-accessory plus two conditioning blocks) computed to 56 min, over the
  54-minute limit, so the assertion used the default accessories for the two-block case.
- One TS union-spread error in a test was fixed by adding the `coreInConditioningBlock()` fixture.
- `v4-fallback-set.test.ts` failed on output-contract byte equality. It was handled as described in
  "Fallback set wording", not by restoring distance to the contract.

## Verification (exact)

- `npm test`: 307 files passed, 1 skipped (308); 7,052 tests passed, 37 skipped (7,089). The
  backend-integration cases skip without credentials, as expected.
- `npx vitest run --project unit`: 304 files, 7,032 tests passed.
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0, 0 errors and 172 warnings. `npx eslint` on every changed file reports
  nothing.
- `npm run build`: exit 0.
- CI steps that run locally without secrets:
  - `npm run lint:ds`: exit 0.
  - The raw-console grep over `src/**`: clean.
  - `python3 scripts/gen-issues.py --check`: exit 0 ("71 requirements, 136 edges").
  - `npm run gen:types -- --check`: exit 0 ("src/data/database.types.ts is current").
  - `node scripts/v4/verify-v4-baseline.mjs --check`: exit 0 ("95 source anchors verified offline
    against base 59defda5").

## Not verified

- No live model call. Whether the model actually composes fewer refused answers is not measured.
  Only the agreement of the text with the checks is proved offline.
- Route proofs (Playwright) were not run.

## Open items

- Rule mapping covers the full-generation prompt. The swap and section shape checks
  (`checkSwapShape`, `checkSectionShape`, `swapModalityViolations`) are stated by their own appended
  directives and are not part of the mapping test.
- Gap-analysis items outside this brief are untouched:
  - the contract's `section_type` enum still lists all ten sections;
  - ladder rep-scheme membership is not spelled out;
  - the `prompt.ts` file header still says `5.4.0`.
- The correction's paths still index the previous answer, which the retry does not resend.
  Pre-existing; out of scope.

## Next action

The controller reviews the local commit on `fix/workout-v4-prompt-checks-20261209`. The owner's UAT
covers the wording tests listed above and the new prompt text in `PROMPT_v4.md` §2.

## Repair round 1 — 2026-12-09

An independent review of `771e507d` raised one blocking finding against item 2.

### The finding

A section regeneration refused by its scope check (`sectionValidator` in `swap.ts`) returned its
correction without the whole-session duration-overrun line. Examples of a scope refusal: a
movement repeated from elsewhere in the workout, or a `primary` prescription. The reviewer
reproduced it through the lane: a 55-minute session against the 54-minute limit got a correction
naming only the repeated exercise. The spec text said the opposite. Cause: round 1 added the
overrun line inside `validateComposition`, but both scope checks in `swap.ts` return before
`validateComposition` runs.

### Change

New commit on top of `771e507d`; no amend, no push.

- `validate.ts`: new exported `withOverrun(lines, workout, input, options)`. It joins the correction
  lines and appends the overrun line, taken from `options.overrunDetail` or by default check 8 on the
  answer against the target. `validateComposition` now uses it, with identical output.
- `swap.ts` `sectionValidator`: the whole-session `overrunDetail` is built once, and both the scope
  refusal and `validateComposition` report through it. It measures only a reply that holds one
  section, because that one section is what gets spliced into the session.
- `swap.ts` `swapValidator`: found the same way, so fixed the same way. The scope refusal (wrong
  structure, clock, ladder timing, count, a staying member, or modality) now reports check 8 on the
  reply. This is the duration the swap path is held to. It measures only a reply in the slot's shape
  (one section, one block). A whole workout returned in a slot's place is corrected by the shape
  message alone.
- No verdict, failure code or retry budget changed. `prompt.ts` is byte-unchanged, so the
  strict-size numbers are unchanged (worst case 15,615 / 15,653).
- `PROMPT_v4.md` §4 and `GENERATION_CONTRACT.md` §6 now say that every refusal of a parsed answer
  reports the overrun, including the scope checks, and give the measurability conditions.

### Refusal branches audited

| Branch | Overrun reported? |
| --- | --- |
| `validate.ts` `validateComposition`, violations (checks 1–7, invariants, modality, load range) | Yes, since round 1 |
| `validate.ts` check 8 itself | Is the overrun |
| `swap.ts` `sectionValidator` scope refusal | **Fixed now** (the reviewer's case) |
| `swap.ts` `sectionValidator` whole-session duration refusal | Is the overrun |
| `swap.ts` `swapValidator` scope refusal | **Fixed now** (same pattern) |
| `generate.ts` full generation | Calls `validateComposition` directly; covered |
| `claude.ts` `parseCompletion` (not JSON / schema) and the `max_tokens` cut-off | No parsed answer to measure; reports nothing about duration, by design |
| Pre-model refusals (`resolveSwapScope`, `sectionRegenerationRefusal`, no candidates) | No answer and no correction; not applicable |

### Tests added

- `src/data/v4-risky-shapes.test.ts`: the reviewer's case, through the mounted `generate-section`
  lane, for a repeated movement and for a `primary` prescription. Each uses a 35-minute AMRAP
  section that puts the session past 54 minutes. The correction carries the scope message, "With
  this section the whole session no longer fits." and "over the 54 min limit". The verdict is
  unchanged: three provider calls, one refused and corrected, then 200. 24 tests in the file.
- `src/test/generation-swap.test.ts`, existing file, two tests added:
  - A swap reply retimed to a 60-minute AMRAP: the scope failure comes first and the overrun line
    last, still `generation.malformed_prescription`. A scope failure that fits gets no duration
    line.
  - A two-section reply gets no duration line (shape guard). 55 tests in the file.
- Regression proof: with only `swap.ts` reverted to `771e507d`, the two reviewer-case tests and the
  swap overrun test fail. With the fix, they pass.

### Verification (exact)

- `npm test`: 307 files passed, 1 skipped (308); 7,056 tests passed, 37 skipped (7,093).
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0, 0 errors and 172 warnings. `eslint` on the changed files reports nothing.
- `npm run build`: exit 0.
- Strict size checks pass unchanged:
  - `generation-prompt.test.ts` "reviewed V3 budget and request isolation": 4 tests;
  - `v4-assembled-prompt-size.test.ts` and `v4-generation-context-size.test.ts`: 13 tests.

### Note

An untracked `rehearsal-tmp/` directory appeared in this worktree during the round. It is not this
work's. It was left untouched and not committed.

## Superset rounds — 2026-12-09

New commit on top of `b96e3288`; no amend, no push, no PR, no deploy, no migration.

### The defect and the decision

A superset written with block `rounds: 3` and members with `sets: null` passes the checker. The V4
fixtures use this shape (`accessories()` in `src/test/v4-guide-fixtures.ts`,
`src/test/v4-risky-shape-fixtures.ts`). Review showed `3 ROUNDS`. The workout logger counted each
member as `Set 1/1`, then `Extra set 2`. History showed `1 × 10 reps`. The adaptive loop read no
intended sets, so a superset attempt was never complete. Owner decision, relayed by the controller:
Review is right. A superset that shows N rounds logs N sets per movement: the logger reads Set 1/N
to N/N through the round flow (REQ-016), and History shows N × reps.

Cause: `prescribedSetCount` in `src/state/prescription.ts` returned `exercise.sets ?? 1` and never
saw the block.

### Approach: read it in the block (b), not normalise on save (a)

One helper, `statedSets(exercise, block)` in `prescription.ts`. It returns the member's own `sets`,
or, for a `superset` member with no `sets`, the block's `rounds`. Otherwise null. `prescribedSetCount`
and `prescriptionText` take the same optional block and use it. Sequence rungs still win first. Every
other structure reads exactly as before.

Why (b):

- **Already-saved rows.** The shape predates V4 (see below), so saved sessions can hold it. Read-time
  fixes them. Normalising on save fixes only new saves.
- **Fallback client.** `V4_FALLBACK_SET` redeploys the then-current `generate-workout` /
  `generate-section` (the old save path) but keeps this build's readers. A `persist.ts` normalisation
  would not apply under the fallback. The readers do.
- **Review and duration.** Both already read the block: `groupRounds` (Review, and the workout
  header) and `roundsOf` in `duration.ts`. Normalising on save would also make the saved rows differ
  from the accepted payload Review showed and from a favorite's byte-for-byte snapshot.
- **Adaptive loop.** Read-time evidence also counts sessions already logged.
- **Least code.** One helper, four readers. No edge function, schema, SQL or prompt change.

### Readers changed

| Reader | File | Change |
| --- | --- | --- |
| Workout logger counter (`Set X/Y`), its correction sheet context and detail line | `src/ui/set-logger.tsx` (`ExerciseSetLogger`, new optional `block` prop) | `prescribedSetCount` / `prescriptionText` read the block |
| Superset round sheet, each movement's line (REQ-016 Log round) | `src/ui/set-logger.tsx` (`SupersetRoundSheet`, new optional `block` prop) | `prescriptionText` reads the block |
| Superset renderer | `src/ui/superset-block.tsx` | passes `{ structure_type, rounds }` to both |
| History detail (SessionDetail, also the as-performed reading) | `src/state/session-detail.ts` (`exerciseDetail`) | `prescriptionText(exercise, block)` |
| Adaptive loop: observation evidence (`target.sets`, `extra`, `coverage`), so the advisory engine's `intendedSets` and the prepared-context `isComplete` | `src/state/v4-observation-evidence.ts` | `statedSets(row, block)` |

### Readers checked and left unchanged

- **Block and section completion** (`workout-progress.ts`). Status comes from `execution_status` and
  the confirmed block save (REQ-013). It never reads a set count. A test proves `sets: null` and
  `sets: 3` read the same before and after completion.
- **Review** (`review.ts`). Already right. Its per-member `prescription` string is not drawn inside
  counted rounds (`roundTarget` is), so it is left alone.
- **Duration** (`duration.ts`). A superset already counts `block.rounds`.
- **Summary** (`src/data/summary.ts`, `Summary.tsx`). Reads no prescribed set count.
- **Favorites and repeat.** `snapshotOf` restores the prescription byte-for-byte, so a restarted
  superset keeps `rounds: 3` / `sets: null` and goes through the fixed readers.
  `favorite-progression.ts` reads lineage, status and top sets only.
- **Kept raw on purpose:**
  - `v4-comparable-work.ts` `prescribedWork`: an identity string, so saved identities do not change.
  - `swap.ts`: copies the raw `sets` into a replacement row (write path).
  - `conditioning.ts`: timed-conditioning reps per round and fingerprint, not supersets.
- **`validate.ts` `observeDirectiveCompliance`.** A soft observation that never rejects. It reads raw
  member `sets`, so a deload superset with `rounds` over the ceiling and `sets: null` is not observed
  as over. Not touched: the brief forbids checker changes. Possible follow-up.
- **`prompt.ts`.** Byte-identical. No checker or prompt rule was added.

### Both set and disagreeing

Example: `rounds: 3` with a member `sets: 4`. The member's own `sets` win (`statedSets`), so the
logger, History and evidence read 4, unchanged from before. Review and the workout header state the
block's `3 ROUNDS` (`groupRounds`). That pre-existing mismatch remains, for a shape no fixture or
recorded answer uses. It is left alone because changing it would reinterpret saved rows whose members
state their own count. History and evidence would change for workouts already logged against that
count. Owner call if wanted.

### Circuits

The same symptom shows up only in two places, and the cause differs. In a circuit with `rounds: 3`
and member `sets: null` (V4 `conditioning()`), the card states each member's per-round target and
the block's rounds. The round is recorded as `block_results.rounds_completed`. Logging a set is
optional load entry, so a circuit is not logged as N sets per movement.

- The opened load entry (`CircuitMovement` → `ExerciseSetLogger`, no block) still reads `Set 1/1`,
  then `Extra set 2`.
- History still shows the member as `1 × 40 sec` beside the block's Rounds outcome.
- Evidence coverage stays `open`, and circuits are excluded from advisory (`conditioning_format`).

Unchanged by design; tests pin the circuit readings. If wanted, the load-entry counter and the
History line are a separate wording question.

### Did it exist before V4? Yes

- `git show 59defda5:src/state/prescription.ts`: `prescribedSetCount` was identical
  (`return exercise.sets ?? 1`, lines 123–127).
- `59defda5:src/ui/set-logger.tsx`:205 and :443: the same counter.
- `59defda5:src/state/session-detail.ts`:434: `prescription: prescriptionText(exercise)`.
- `59defda5:src/state/review.ts`:323–330: the same `groupRounds`, so block rounds already gave
  `3 ROUNDS`.
- Pre-V4 prompt (5.4.0, `59defda5:supabase/functions/_shared/prompt.ts`):
  - The `STRUCTURES` superset line sets no count.
  - `OUTPUT_CONTRACT` gives `"rounds": "int > 0 | null — required for circuit, null when open-ended"`
    and `"sets": "int > 0 | null — null inside an open-ended block"`. Nothing required member `sets`
    on a superset.
- V3 fixtures and answers used the shape:
  - `59defda5:src/test/generation-response-fixtures.ts` `VALID_RESPONSE`: the accessory superset has
    `"rounds": 3` and member `"sets": null` (lines 148–162).
  - Both supersets in the recorded contract-4.1.0 answers
    (`59defda5:src/test/generation-reliability/composition-recordings.json`) have block `rounds` set
    and every member `sets: null` (2 of 2).

### Tests added (next to each module's tests)

- `src/state/prescription.test.ts`, 5 tests:
  - superset `rounds: 3` with `sets: null` → `statedSets` 3, `prescribedSetCount` 3,
    `3 × 10 reps`; read alone, still 1;
  - explicit member `sets` win (`rounds` 3, `sets` 4 → 4);
  - `rounds: null` → 1;
  - standard, circuit, EMOM, AMRAP and For Time unchanged;
  - a sequence still counts rungs.
- `src/ui/superset-block.test.tsx`, 2 tests:
  - the round flow on `rounds: 3` / `sets: null`: both counters Set 1/3 → 2/3 → 3/3, then
    `Extra set 4`; each round sheet line reads `· 3 × 8 reps`; six sets logged at set numbers 1–3;
  - a member stating `sets: 4` beside one stating none reads `Set 1/4` and `Set 1/3`.
- `src/state/session-detail.test.ts`, 2 tests: History `3 × 10 reps` (and `4 × 10 reps` for a stated
  member); a circuit member stays `1 × 10 reps`.
- `src/state/v4-observation-evidence.test.ts`, 2 tests:
  - superset `target.sets` 3, coverage `complete`, the fourth set `extra`; the stated `sets: 4`
    member is `partial`;
  - circuit `target.sets` null, coverage `open`.
- `src/state/v4-advisory-policy.test.ts`, 3 tests, from evidence through `advisoryAttempts` and the
  engine:
  - three dates of three logged rounds on `rounds: 3` / `sets: null` → `intendedSets` 3 and an
    `increase` to 30 lb per hand, the same decision as `sets: 3`;
  - `sets: 4` stays 4 and is not an increase;
  - `rounds: null` / `sets: null` stays null.
- `src/state/workout-progress.test.ts`, 1 test: completion after three rounds is identical for
  `sets: null` and `sets: 3`.
- Regression proof: with only the five source files reverted to `b96e3288`, 5 of the new tests fail
  (History, evidence, advisory, both superset renderer tests). The prescription test cannot import
  `statedSets`. The completion test passes either way, by design. With the fix, all pass.

Wording or look tests updated: none. No behaviour or saved-data test was changed.

### Verification (exact)

- `npm test`: 307 files passed, 1 skipped (308); 7,071 tests passed, 37 skipped (7,108). That is the
  previous 7,056 plus the 15 added.
- The strict size checks pass unchanged (`headroomAtWorstCase` 38; `prompt.ts` byte-identical).
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0, 0 errors and 172 warnings (unchanged). `eslint` on the changed files
  reports only the two existing `react-refresh/only-export-components` warnings in
  `set-logger.tsx`.
- `npm run build`: exit 0.
- Not verified: the running app in a browser. The proof is the unit and renderer tests above.

### Next action

The controller reviews the new local commit. Open for the owner, if wanted:

- the disagreeing `rounds` / member `sets` case;
- the circuit load-entry counter and History line;
- the `observeDirectiveCompliance` soft observation.

None of these blocks this fix.
