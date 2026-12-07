# TASK-009 — One Balanced composition policy for full, section and swap (#773)

Body `clear-workout-v4-20261203`, attempt 1, base `8e2c88c2`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-009 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-008, AC-V4-008-03, -04, -05 and -07. TASK-009 owns shared generation surface S2 and comes after
TASK-005 and before TASK-010 in the S2 chain.

- One compact Balanced composition policy, shared by full generation, section regeneration and the
  swap path. Each path adds its own context.
- Superseded Goal, intensity and core instructions are replaced where they are produced.
- Preparation guides are emitted only in the TASK-002 guide contract.
- TASK-002's compact multi-session context shape is accepted. When it is absent, generation uses the
  ordinary baseline.
- The existing strict assembled-prompt size check runs unchanged through a focused wrapper.

The proof uses offline fixtures. The Review route proof for AC-V4-008-01, -02 and -06 and JOURNEY-004
belongs to TASK-016.

RUNNING-SUMMARY carry-over: after TASK-005, all six default pools were required, so one empty pool
refused the whole workout. That rule is replaced here by the policy's rule, which refuses only for
protected pools. What remains needs SQL; see the open items below.

## Design (what later tasks consume)

### The policy text

`BALANCED_COMPOSITION` in `supabase/functions/_shared/prompt.ts`, prompt **5.6.0**, contract still
4.2.0.

- It is one section of `SYSTEM_PROMPT`. It replaces `PROGRAM` at the source.
- The `generate-section` swap reuses `SYSTEM_PROMPT` unchanged, so full and swap composition share
  this exact text.
- Allocation priority, in order:
  1. Preparation
  2. The anchor and its rest
  3. The first accessory grouping
  4. One meaningful conditioning piece
  5. More accessories
  6. Optional standalone core

  These are priorities, not required sections. Execution order suits the session.
- Conditioning is included most of the time. It may be omitted only in two cases. Accessories are
  kept either way:
  - `PREPARED CONTEXT` marks recent substantial conditioning.
  - No meaningful piece fits in the time left.
- With no context, the baseline applies. There is no quota and no compensation.
- Purposeful core is integrated into accessory or conditioning work, including ladders and EMOMs.
- Standalone core is the lowest priority. It may rise modestly when known purposeful core is
  infrequent, but is never a catch-up block. Bracing is not a core dose, and an unknown is not an
  absence.

### Superseded instructions replaced in the same prompt

- **`REP AND SET GUIDANCE`.** Lifting no longer scales with intensity. It uses the closure-accepted
  ordinary bands (BRIEF §4.7 / CLOSURE_REVIEW):
  - anchor about 3×5, 2–3 min rest;
  - accessories 2–3×8–12, 60–90 s rest;
  - standalone core 2–3 sets;
  - "Never shorten prescribed rest."

  Only conditioning reps still scale with intensity.
- **`LOAD GUIDANCE`.** The five intensity→% bands are gone. Lifting load ignores intensity, even
  without conditioning: `rir` 2–3, `prior_session` or bodyweight. [inferred] `rir` 2–3 is what
  existing weight-fill gave at ordinary intensities 5–8.
- **`PRIORITY`.** Items 3–5 now name the composition, conditioning intensity, and productive
  recurrence.
- **`SECTION COMPOSITION`.**
  - The warmup's intensity gate ("At intensity 1–3 omit loaded prep; at 7–10 …") is now "Include
    specific anchor prep when available".
  - The core line is now about standalone core only.
  - The duplicate "purposes, not required sections" sentence is gone.
- **`HISTORY AND VARIETY`.** Productive recurrence and complementary patterns, with no forced
  squat/hinge alternation, biceps every upper session or novelty quota. The old squat/hinge and
  press/pull "balance" sentence is gone.
- **`DURATION`.**
  - It counts preparation, cooldown, setup, transitions, separate sides and prescribed rest.
  - The tolerance is a check, never a target.
  - When the session is short, work is dropped in reverse priority (extra accessories and standalone
    core first, then conditioning) and never replaced with a token finisher.
- **`CONDITIONING COMPOSITION`.** One sentence changed: "For a typical 30-minute conditioning request,
  about 15–20 minutes …" became "Fit conditioning to the time protected work leaves". The old
  sentence was a Goal-era allocation: it made conditioning 50–67% of a 30-minute session, which is
  "substantial" by default.
- The swap directive's "suit intensity N/10" now appears only for a conditioning slot. Every slot gets
  "- keep its <section> role under BALANCED COMPOSITION; nothing outside the slot changes".

### The code half

`src/state/composition-policy.ts` (pure, Deno-importable):

- `ALLOCATION_PRIORITY`, `COMPOSITION_POLICY_VERSION` (`v4-balanced-composition.1`).
- Pools:
  - `PROTECTED_POOLS` = warmup, primary_lift, accessory, cooldown. An empty one refuses the request
    (GR-04).
  - `OPTIONAL_POOLS` = conditioning, core. An empty one is left out of the request and is not
    refused.
  - Recovery keeps its three fixed pools, all required.
  - `resolvePools` returns `{ composable, refused, omitted, judged }`.
- Context:
  - `compositionContextOf` reads `compactTrainingContextSchema`. Absent, unreadable, or no summary
    gives `null`, which is the baseline. Only the summary is read; movement guidance is left to
    numeric filling.
  - `isSubstantialConditioning` is true only when the session was completed, the share is non-null,
    and the share is strictly greater than `SUBSTANTIAL_CONDITIONING_SHARE` (0.5). Exactly 50% does
    not qualify.
  - `supportsConditioningOmission` is used for logs and tests.
  - `readPreparedContext` is the one optional lookup reader for full and swap generation. It never
    refuses: a failure or unreadable answer logs a warning and gives the baseline.

### Request assembly

- `PromptInput.context?: CompactTrainingContext | null`.
- The user message gains a `PREPARED CONTEXT` block between `RECENT HISTORY` and `TRAINING HISTORY`.
  It contains:
  - the as-of date;
  - attendance per period (`sessions/completed`);
  - one row per session, newest first: `date | focus | completed | conditioning share | purposeful
    core`.
- In each row:
  - the share is shown as a percentage, with one decimal when rounding would hide which side of half
    it is on;
  - `substantial` is added by code only;
  - `unknown` is never shown as zero;
  - core is `yes`, `no` or `unknown`.
- With no context, the block reads `PREPARED CONTEXT` / `none`.
- No score, window or quota is added.

### Generation wiring

- **`generate.ts`.**
  - `GenerationDatabase.trainingContext?` is the seam for TASK-013's lookup.
  - `candidates()` refuses only for protected pools and runs diagnostics only for those. It returns
    the composable pools, so `enabled_sections` leaves out the empty optional ones.
  - The context log line gains `compositionPolicy`, `omittedPools`, `preparedContext` and
    `conditioningOmissionSupported`.
  - `GenerationContext.readerContract` (passed in by `generate-workout/index.ts`) gates the guides.
- **`swap.ts`.**
  - `swapPromptInput(..., context = null)`.
  - `SwapDatabase.trainingContext?` is read with the same reader in `performSwap`.
  - The directive's role and intensity lines changed as described above.

### Preparation guides

`supabase/functions/_shared/preparation-guides.ts`, emitted only in the TASK-002 contract.

- After acceptance, each structured Warm-up and Cooldown becomes a `preparation_guide` section with no
  blocks. The guide carries:
  - the label title;
  - movements by `{exercise_id, equipment}`, in the order composed;
  - `approx_duration_mins`, which is that section's GEN-06 estimate (the same reading
    `preparation-guide.ts` gives a structured section);
  - on the Warm-up only, `anchor_rehearsal`, the first `primary` prescription. This is
    `composedAnchor`'s rule, and `anchorRehearsalLinks` reports `linked`.
- The acceptance is re-parsed and stamped `contractVersionFor` (4.3.0).
- **Only for a 4.3.0 reader** (`readsV4Shapes(readerContract)`). Every other caller gets the
  unchanged 4.2.0 acceptance.
- The client still sends `GENERATION_ERROR_ACCEPT`, so nothing is emitted in practice yet.

### Duration

`supabase/functions/_shared/duration.ts`:

- `SIDES_PER_SIDED_SET = 2`: each side of a `per_side` set is charged a working set's work. Rest stays
  as prescribed.
- A saved guide section with no blocks counts its `approx_duration_mins`.
- Preparation, cooldown, transitions (setup) and rest were already counted.

### Validation

`supabase/functions/_shared/validate.ts`:

- `normalSetCeiling` copies the new set bands and no longer reads intensity.
- New soft observation `composition_priority`, which is recorded and never gates. It is `outside` only
  when a protected tier was offered and not composed. Its detail lists conditioning and core as
  composed, omitted or unavailable. Recovery is `within`.

## Changes

- New source files:
  - `src/state/composition-policy.ts`
  - `supabase/functions/_shared/preparation-guides.ts`
- Changed edge code:
  - `supabase/functions/_shared/prompt.ts`
  - `supabase/functions/_shared/generate.ts`
  - `supabase/functions/_shared/swap.ts`
  - `supabase/functions/_shared/duration.ts`
  - `supabase/functions/_shared/validate.ts`
  - `supabase/functions/generate-workout/index.ts`
- New tests:
  - `src/data/v4-composition-policy.test.ts` (28 cases)
  - `src/data/v4-assembled-prompt-size.test.ts` (7 cases)
  - fixture `src/test/v4-composition-fixtures.ts`
- Docs:
  - `docs/specs/generation/PROMPT_v4.md`: 5.6.0 note, §1 inputs, §2 byte-for-byte, §3
    `PREPARED CONTEXT`.
  - `docs/specs/generation/GENERATION_CONTRACT.md`: V4 TASK-009 note in §4.
  - `docs/specs/V4_ADDITIVE_CONTRACTS.md`: status now names the one gated producer.
  - `docs/specs/PREPARATION_GUIDE_CONTRACT.md` §4: the recorded Warm-up now reads 360 s, `~6 minutes`.
  - `src/state/README.md`, `supabase/functions/README.md`.
- No migration, no SQL and no client Accept change.
- No UI file is touched, so no gallery state applies.

## Tests

### `v4-composition-policy.test.ts`

The real generation reader runs over an offline PostgREST stub, with the model as a recording.

- **AC-03:**
  - The policy text states the priority and the conditioning rule.
  - Substantial means strictly over half: 22.5/45 is false, 0.5 is false, 23/45 is true. An
    incomplete or unmeasured session is never marked.
  - The exact `PREPARED CONTEXT` block is produced. 50.4% is not hidden by rounding.
  - The movement guidance's 102.5 kg never reaches the prompt.
  - Missing, thin, unreadable or failed context gives `none` and generation still succeeds.
  - Full generation with every conditioning candidate excluded:
    - it succeeds with no diagnostics call;
    - `enabled_sections` is the other five pools;
    - the accessories are still offered;
    - `omittedPools` is logged.
  - Accessory and conditioning both emptied gives a refusal naming only `accessory`, with no model
    call.
  - `resolvePools` splits the pools as described; Recovery pools are all required.
  - A composition without conditioning or core validates (`within`). Dropping the accessories as well
    is recorded as `outside`, not rejected.
- **AC-04:**
  - The policy states integrated core, lowest priority, no catch-up, "bracing is no dose" and
    "unknown is not absent".
  - The old core lines are gone.
  - Core in the context reads `yes`, `no` or `unknown`.
  - An empty core pool is left out without refusal, and a no-core workout is valid.
- **AC-05:**
  - The estimate counts preparation and cooldown sections, a transition per movement and per section,
    separate sides (+3×40 s for 3 per-side sets, rest unchanged), prescribed rest, and a guide's own
    minutes.
  - The prompt tells the model to count all of these and treats the tolerance as a check.
  - The history sentence asks for recurrence with no forced alternation or quota.
- **AC-07:**
  - The policy appears exactly once in `SYSTEM_PROMPT`.
  - Full and swap prompts use that same system prompt.
  - Each path gets its own context, and both carry the same `PREPARED CONTEXT`.
  - `performSwap` reads the context through the same reader, and the bounded retry still applies (two
    calls, then an error).
  - The superseded instructions are absent from the prompt, the swap directive and the validator; the
    set ceiling is identical at intensities 1, 5, 8 and 10.
  - The output contract's sha256 is unchanged (`882d4349…`, the same before and after this change).
    Contract 4.2.0 and the request keys are unchanged.
- **Guides:**
  - The Warm-up guide is exactly as described (approx 6 min, rehearsal `back-squat`/`barbell`).
  - A guide section has no blocks, is `linked`, is stamped 4.3.0 and leaves the other sections
    unchanged.
  - A 4.2.0 reader gets the identical acceptance object.
  - End to end, guides are emitted only with `readerContract: '4.3.0'`.

### `v4-assembled-prompt-size.test.ts`

This is the focused wrapper. It reads TASK-001's `promptSizeCheck` record.

- It proves the existing check is present and not weakened:
  - every recorded anchor in the file;
  - `14_661` and `256` read from the check's own source;
  - the ladder expression appears verbatim and both headings are found;
  - the assertion appears verbatim.
- It then runs the same bound on:
  - the fixture prompt;
  - the complete request with the prepared context, measured as one prompt.
- It checks that headroom stays above zero.

### Mutation checks

Each mutation was restored and confirmed with `cmp`.

| Mutation | Result |
| --- | --- |
| All pools required | 4 failed |
| `>=` 50% | 7 failed |
| No sides counted | 2 failed |
| Guides always emitted | 2 failed |
| Unknown core serialized as `no` | 5 failed |
| Swap drops context | 2 failed |
| Existing tolerance weakened to 2560 | wrapper fails 1 |
| +300 bytes in the policy | wrapper fails 2 |

### Older tests updated (for Eric's UAT)

None was skipped or deleted. Each is rewritten to the approved REQ-008 behaviour.

- **`src/test/generation-prompt.test.ts`** (wording and version):
  - The heading list has `BALANCED COMPOSITION` in place of `PROGRAM`.
  - "restores a main-work theme…": the purposes sentence became the policy's priorities sentence;
    strings were re-wrapped.
  - "balances supplied patterns softly…" was renamed to "uses supplied history for recurrence and
    complementary patterns without forced alternation, quotas or invented history".
  - "stamped 5.2.1…": the intensity-scaled standard reps are now asserted absent.
  - The version case is now 5.6.0.
  - The 15 "available parts" cases use the policy sentence and the new DURATION wording.
- **`src/data/v4-program-resolution.test.ts`** (TASK-005's AC-04 prompt case): exactly one
  `BALANCED COMPOSITION` instead of `PROGRAM`, and version 5.6.0. The Goal, hypertrophy and Experience
  absence checks are unchanged.
- **`src/state/refinement-load-guidance.test.ts`** (TASK-036): the assertion that the prompt kept the
  intensity percent band became "LOAD GUIDANCE present, lifting load ignores intensity, code fills
  loads, no percent bands".
- **`src/test/generation-validation.test.ts`**:
  - The soft-record list and statuses gain `composition_priority` (6 → 7 observations).
  - **Behaviour change:** "validates at the effective intensity, so Recovery stays gentle (U27)" was
    rewritten to "validates set counts at the ordinary band whatever the intensity…". It still flags 3
    sets under a Recovery deload, and now also flags them for Balanced at intensity 9. Before, they
    were within the limit there, because the limit was intensity-scaled.
- **`src/test/generation-duration.test.ts`** (9 cases): the arithmetic now counts the two per-side
  fixture members' sides.

  | Value | Before | After |
  | --- | --- | --- |
  | Fixture session | 28 min | 31 min |
  | Standard warmup block | 220 s | 300 s |
  | Superset sequence | 640 s | 840 s |
  | Circuit work | 4×3 | 4×(2+1+2) |
  | Overrun total | 67 min | 70 min |
  | Overrun excess | 13 min | 16 min |

- **`src/state/preparation-guide.test.ts`**: the recorded Warm-up reads 360 s, `~6 minutes`, where it
  read 280 s, `~5 minutes`. **Visible:** warm-ups with per-side movements show a larger approximate
  time on Review and Workout.
- **`src/state/v4-contracts.test.ts`** (TASK-002's "ships before any producer" guard) became "…but the
  gated guide". It asserts:
  - the guide producer is gated on `readsV4Shapes`;
  - it emits no other V4 key;
  - `generate.ts` calls it with the reader contract;
  - the original file list is still free of V4 tokens;
  - the client still sends `GENERATION_ERROR_ACCEPT`.
- **`src/test/generation-reliability/composition-lane.ts` and `.test.ts`**: the restated handler
  passes `readerContract`; the expected mounted line was updated.

## Failures and corrections

- **First full run: 37 failures in 7 files.** All were the wording, version, per-side duration and
  soft-record tests listed above, plus the composition lane's restated mount line. Each was corrected
  as listed.
- **Byte budget.** The first policy draft grew the system prompt by 727 bytes, leaving 267 bytes of
  headroom. I tightened duplicated wording and removed the superseded sentences listed above. The
  final system prompt is +256 bytes net (9,315 → 9,571).
- **Swap role line.** I first tried to read `session_function` from persisted rows. That column does
  not exist on `workout_exercises`, and `tsc` failed. The role line uses the section type instead.
- **Over-broad assertion.** A "no score/window" assertion matched the whole message. It was narrowed to
  the context block.
- **Stash.** I used `git stash` once to hash the base `OUTPUT_CONTRACT`. Untracked files stayed, and
  `stash pop` restored everything; `git status` was checked.

## Verification (exact)

- `npm ci`: exit 0. Run first in the worktree.
- `npx vitest run src/data/v4-composition-policy.test.ts --passWithNoTests=false`: 28 passed.
- `npx vitest run src/data/v4-assembled-prompt-size.test.ts --passWithNoTests=false`: 7 passed.
- `npm test`: exit 0; 289 files; 6679 passed and 18 skipped.
  - The 18 skips are the backend cases in `v4-rls.integration.test.ts` and
    `v4-observation-reader.integration.test.ts`. They have no credentials here, so they are **not
    proof**.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors and 175 warnings, the same as base. The changed files linted
  directly are clean.
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0 ("database.types.ts is current").
- No Playwright, Deno (not installed), backend or model call was run.
- Prompt sizes:

  | Prompt | Bytes |
  | --- | --- |
  | Strict bound | 15,653 (14,661 + 256 + ladder 736) |
  | Fixture prompt | 14,938 (was 14,659) |
  | Fixture with the representative 6-session prepared context (483-byte block) | 15,400 |

  **Headroom under the unchanged bound: 253 bytes** with the context, and 715 without.

## Open items and assumptions (for the controller, reviewer and owner)

1. **Viability alignment needs SQL. I wrote no migration.**
   - Generate now refuses only for the protected pools, or Recovery's three.
   - `generation_viability` and its callers still evaluate the **saved** section toggles for every
     goal. The callers are `complete_setup`, the settings/limitation guard (migration 22) and the
     location guard (migration 24).
   - (a) **Pass at save, refused at Generate.** This remains only for legacy profiles whose saved
     toggles omit a protected pool. Example: the legacy conditioning preset `[warmup, conditioning,
     mobility, cooldown]` has no primary_lift or accessory. A limitation or place edit can pass while
     Generate refuses the missing anchor or accessory.
   - (b) **Refused at save, would pass at Generate.** A V4 profile, saved with all six pools, is still
     refused an edit that empties conditioning or core, although Generate would now compose without
     them.
   - Both need `generation_viability` (or its three callers) to evaluate the program's protected pools
     (`PROTECTED_POOLS`, plus Recovery's three) instead of the saved toggles. That is a new migration;
     only TASK-012 is approved for one.
   - Nothing client-side can fix this: Settings, place and setup writes are refused inside SQL.
     `createViabilityClient` has no screen caller.
   - In the current catalog matrix, conditioning and core are supported at every equipment tier
     (`legal-state-matrix.json`; only `carries/minimal` is unsupported). So (b) arises from athlete
     exclusions, not equipment [inferred].
2. **AC-06 behaviours (TASK-016's route proof) are not built here.**
   - Review's swap is an in-memory candidate pick: no model call and no duration recheck.
   - `generate-section` (the model swap that now shares the policy and context) has no screen caller.
   - Review has no section-regeneration control.
   - `swap.ts` checks the slot's duration against the session target. It does not recheck the whole
     session's total.
   - TASK-016 will need these, or an owner decision.
3. **Guides are off in practice** until a client sends `GENERATION_V4_ACCEPT`. Whoever switches the
   client turns them on (TASK-007 for `request_meaning`, or TASK-016). Before that, Review and Workout
   must render guide-only sections with no blocks; that is TASK-016's renderer. Workout navigation over
   a zero-block section is untested here.
4. **TASK-013** wires the real lookup into `GenerationDatabase.trainingContext` and
   `SwapDatabase.trainingContext`.
   - Only 253 bytes of headroom remain under the strict bound with a 6-session summary. Movement
     guidance will need a compact form, an owner decision on the bound, or further trimming.
   - The prompt today never shows the model movement guidance or loads.
5. **Lifting numbers:** anchor about 3×5 / 2–3 min, accessories 2–3×8–12 / 60–90 s, and standalone
   core 2–3 sets are the closure's accepted ordinary bands. `rir` 2–3 is [inferred] from existing
   behaviour at ordinary intensities.
   - The server weight-fill still falls back to intensity→RIR when the model states no `rir`.
     TASK-007 removes that.
   - The soft deload/re-entry set ceiling is now 3 for primary, accessory, balance and core at every
     intensity.
6. **Conditioning sizing sentence:** I removed one sentence from `CONDITIONING COMPOSITION`, which
   TASK-010 otherwise owns, as a superseded Goal-era allocation. TASK-010 should confirm that V3
   total-work sizing is still intact; the rest of that section is unchanged.
7. **Duration:** separate sides now double the per-set work. Computed durations rise for unilateral
   work, so some compositions will trigger the existing duration retry sooner. That is the honest
   budget, and the tolerance is unchanged.
8. **Release order:** the server changes need the edge functions redeployed. An old client with the
   new server receives 4.2.0 acceptances unchanged, apart from the new composition.
   `COMPOSITION_POLICY_VERSION` is available for TASK-007's `request_meaning.policy_version`.

## Next action

The controller commits, runs the brief's commands and the independent review. Carry-overs:

- to TASK-012 or the owner: viability SQL;
- to TASK-016: AC-06 swap and section behaviours, and the guide renderer before any client advertises
  4.3.0;
- to TASK-013: the context lookup and the byte headroom;
- to TASK-010: the conditioning sentence.
