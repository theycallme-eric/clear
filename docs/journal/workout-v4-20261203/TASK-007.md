# TASK-007 — Separate Intensity from lifting across generation, Review and Home (#771)

Body `clear-workout-v4-20261203`, attempt 1, base `3fbef1cf`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-007 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-007, AC-V4-007-01 … 04, completion owner of JOURNEY-006 (ENTRY-010: a returning athlete
generates at Intensity 3 and at 9 on `/generate` → `/review`). S2 chain: after TASK-010, before
TASK-013. S3: before TASK-016.

- Intensity is a versioned, conditioning-only directive that full, section and swap composition
  consume identically.
- No lifting rep, set, load, RIR or rest reads it: not server weight filling, not Review's load
  suggestion, not the acceptance built from it. Home's average of past prescribed intensity is no
  conditioning preference or generation input. Deload and re-entry stay independent.
- The two RUNNING-SUMMARY carry-overs: emit `request_meaning` on saved sessions, and remove the
  server weight-fill RIR derived from Intensity.

## Design and reasoning

### The directive — `src/state/conditioning-intensity.ts` (pure, Deno-importable)

- `INTENSITY_DIRECTIVE_VERSION = 1`. `conditioningDirectiveFor(request)` takes the slider value
  (`requestedIntensity`), the program's effective value, Recovery and the composition's pools.
  - It applies only when conditioning can be composed: not under an explicit Recovery session and not
    without a `conditioning` pool (none eligible, or a swap slot in another section).
  - Demand uses the closure's accepted vocabulary (CLOSURE_REVIEW, "lower/ordinary/higher demand
    guidance"): 1–4 lower, 5–7 ordinary, 8–10 higher. [inferred] The edges are the system prompt's
    own conditioning bands ("At intensity 5+…", EMOM "5–7 … 8–10").
- `serializeConditioningDirective` gives one line, `conditioning_directive: v1 intensity 8 higher
  demand`, or `conditioning_directive: v1 none` (the request's own `recovery` and `enabled_sections`
  lines say why).
- "The request carries the slider value with a version": I read "the request" as the composition
  request (TASK-020's "changed generate-workout request (compact context, intensity directive …)" puts
  the directive beside the server-side compact context). The REQUEST block keeps
  `requested_intensity: N` (the slider value) and replaces `effective_intensity: N` with the
  versioned directive line. The client → server generation request is unchanged (TASK-002: "The
  generation request is unchanged").
- Identical consumption: `serializeRequest` in `prompt.ts` builds the line, and both
  `generate-section` swap modes build their user message through the same `assemblePrompt`, so a
  conditioning slot gets the same line as full generation. The swap directive's restated
  `- suit conditioning intensity N/10` became `- meet the REQUEST conditioning_directive` (only for a
  conditioning slot). A lifting slot's directive reads `v1 none`.
- Prompt **5.8.0**, contract 4.2.0. The system prompt is byte-identical (lifting already ignored
  intensity since TASK-009), so the strict bound is unchanged. `PROMPT_v4.md` has the 5.8.0 note and §1/§3.

### Lifting never reads it

- `LIFTING_TARGET_RIR = 3`: the RIR a lifting load is inverted at when the model states none, at every
  intensity, declared once and imported by both `supabase/functions/_shared/weight-fill.ts` and
  `src/state/load-suggestions.ts`. [inferred] 3 is the lighter end of LOAD GUIDANCE's "rir 2–3" (the
  conservative answer the module already prefers when a fact is missing) and is what the Balanced
  program's opening intensity (5) gave before.
- Removed `INTENSITY_TARGET_RPE` / `targetRirFor` (weight-fill) and `SUGGESTION_TARGET_RPE` /
  `suggestionTargetRir` (Review). `resolveTargetRir(prescription, directive)` no longer takes an
  intensity. Deload's anchor × 0.85 and RPE 7 cap and re-entry's RPE 8 cap are applied as before.
- `validate.ts` already reads no intensity (TASK-009). The acceptance built on Review
  (`applyLoadOverrides` with the rep advance) follows the suggestion, so it no longer varies either.
- `fillSuggestedLoads` has no production caller (only tests), as at base. It is fixed anyway, because
  AC-02 names it.

### Home's average — `src/state/session-suggestion.ts`, `src/state/generation-form.ts`

- The suggestion no longer averages the last three completed sessions' `effective_intensity`.
  Removed: `intensity`, `intensityReason`, `prefill` and `path` from `SessionSuggestion`, plus
  `suggestedIntensity`, `INTENSITY_HISTORY_COUNT` and `meanIntensity`.
- `FocusHistory.recommended` carries no intensity. `resolveGeneration` uses the athlete's value, else
  the program's start (Balanced 5, Recovery 2).
- **Visible:** a returning athlete's slider now opens at 5 (or Recovery's 2), not at their recent
  average.
- Home's prior-request summary (`… · intensity 6`) still restates the last request's own value. It is
  display only and no generation input; `nextWorkoutPath` carries minutes and place only.

### `request_meaning` (carry-over) — smallest approach under TASK-002's contract and release order

- New `supabase/functions/_shared/request-meaning.ts`: `requestMeaningForReader` and
  `withRequestMeaning` (re-parse, `contractVersionFor` stamp).
- `performGeneration` emits the document **only when `readsV4Shapes(readerContract)`**. It contains:
  - `program_source` from `programSourceOf(profile provenance)` (TASK-005's mapping);
  - `policy_version = COMPOSITION_POLICY_VERSION`.
- The provenance read is the only profile read in generation. It is new
  `GenerationDatabase.programProvenance`, selecting only `goal_preset,program_defaults_version`, and
  it runs only for a 4.3.0 reader, so TASK-005's "generation makes no profile read" still holds for
  every 4.2.0 caller. A failed read logs a warning and records `default` (`programSourceOf(null)`):
  provenance is recorded, never used, and failing the workout for it would be worse. [inferred]
- The client (`src/data/generation.ts`) now sends `GENERATION_V4_ACCEPT`, as the controller directed
  ("the client must name the V4 capability"). Review → Start persists the acceptance unchanged, so
  `persist_session` (migration 31) stores `request_meaning`. No migration was written.
- **"No applied conditioning effect" without a migration.**
  - v1 `request_meaning`, and migration 31's CHECK that mirrors it, allow exactly six keys and only
    `intensity_meaning: 'conditioning_demand'`. An explicit "no effect" marker would need a v2
    document and a CHECK change, which is out of scope.
  - So the saved session records it as a whole: the V4 meaning (Intensity is conditioning demand only)
    plus a saved composition with no conditioning section (or `recovery: true`) means the request had
    no applied conditioning effect.
  - `intensityEffectOf` / `acceptanceIntensityEffect` read that as `{kind:'none'}`, a legacy session
    as `{kind:'legacy'}` with its number, and an unreadable meaning as `unreadable`, never guessed.
  - Generation's "generation complete" log gains `intensityEffect` (a kind only).
- **No exertion label.** `intensityLabelOf` gates the Intensity reading.
  - Review's Overview (`reviewBriefing`) drops the Intensity fact for a V4 workout with no applied
    effect.
  - The saved record's detail (`sessionDetail` / `SessionDetail.tsx`, `/history/:id`) does the same.
  - Legacy sessions and V4 sessions with conditioning keep their number.

### Test doubles extended (shared, additive)

- `src/test/session-double.ts`: `persist_session` stores `request_meaning` on the session and
  `preparation_guide` on a section, transcribing migration 31: `nullif(... 'null')`, shape held by
  the zod schema the CHECK mirrors. The key is added only when present, so legacy rows build
  byte-identically.
- `src/test/generation-reliability/composition-lane.ts`: `generate(request, attemptLimit?, accept?)`
  lets a route proof forward the browser's Accept. Omitted, it is the 4.2.0 caller it always was, so
  TASK-006/010 specs are unaffected.

## Changes

- New source:
  - `src/state/conditioning-intensity.ts`
  - `supabase/functions/_shared/request-meaning.ts`
- Edge code:
  - `supabase/functions/_shared/prompt.ts` (5.8.0, directive line)
  - `swap.ts` (conditioning slot line)
  - `weight-fill.ts` (no intensity RIR)
  - `generate.ts` (gated provenance read, `request_meaning`, log kind)
- Client:
  - `src/data/generation.ts` (V4 Accept)
  - `src/state/load-suggestions.ts`
  - `src/state/session-suggestion.ts`
  - `src/state/generation-form.ts`
  - `src/state/review.ts`
  - `src/state/session-detail.ts`
  - `src/app/SessionDetail.tsx`
  - `src/app/Generate.tsx` (doc comment only)
- Docs:
  - `docs/specs/generation/PROMPT_v4.md`
  - `docs/specs/generation/GENERATION_CONTRACT.md` (V4 TASK-007 note in §4)
  - `docs/specs/V4_ADDITIVE_CONTRACTS.md` (status, §5 producer, §6 release order)
  - `src/state/README.md`
  - `supabase/functions/README.md`
- No migration, no SQL, no UI component, no gallery state.
  - The only visible changes are a fact omitted from an existing list and the slider's opening value.
  - Gallery disposition: not applicable.

## Tests

### `src/data/v4-intensity-separation.test.ts` (16 cases; the task check)

The full path runs through the offline generation test double: the shipped pipeline via
`composition-lane.ts` with the V4 Accept. It saves through the real `createSessionsClient` into the
transcribed `persist_session`. A global `fetch` guard fails the file on any network use. Fixtures are
in `src/test/v4-intensity-fixtures.ts`:

- Home gym, Full body, 45 min.
- Identical lifting: `rdl` 3×5 / 150 s `prior_session`; superset `three-point-row` `prior_session` +
  `db-incline-press` `rir 2`.
- Intensity 3: circuit carry / mountain climbers / jump rope, 40 s each, 60 s rest; Alchemy ladder
  1→5 / 5→1.
- Intensity 9: the same circuit clock with a kettlebell swing in place of the mountain climbers; the
  same five-minute schedule at 3→7 / 7→3.
- Omitted: no conditioning.
- Anchors and evidence (lb) for the three lifts.

What each criterion's cases prove:

- **AC-01:**
  - The provider received identical user messages apart from the request id, `requested_intensity`
    and the directive line.
  - Accepted lifting sections are deep-equal.
  - Review's lifting rows (`3 × 5 reps`, `Match last session`, `2 RIR`, rest) are equal.
  - Review's three load suggestions are equal and non-null, and so is the acceptance built from them.
  - Conditioning differs.
  - `estimateDuration` is equal per section, `computed_duration_mins` is equal, and both are within
    45 × 1.2.
- **AC-02:**
  - `fillSuggestedLoads` is identical at intensities 1–10: RIR 3, 3, 2 (stated).
  - Deload and re-entry caps are identical at 1–10, and deload is still lighter.
  - Review suggestions and the accepted workout are identical at 1–10.
  - Ten lane runs (1–10) accept identical lifting.
  - Source checks: weight-fill and load-suggestions name no intensity field; `validate.ts` reads none.
  - Home: eligibility is identical for histories at 1 and at 10 and carries no intensity, the
    next-workout path has none, and the resolver and request use the program start while the
    athlete's own 9 is sent unchanged.
- **AC-03:**
  - With no conditioning pool, or under Recovery, all ten messages carry `v1 none` and differ only in
    `requested_intensity`, and the fills are identical.
  - Eligible but omitted:
    - the conditioning candidates were offered, and the directive was applied;
    - lifting, Review rows and suggestions equal the Intensity-3 reference;
    - the acceptance carries `request_meaning` (v1, balanced, `default`, recovery false,
      `conditioning_demand`, `v4-balanced-composition.1`) and is stamped 4.3.0;
    - the effect is `none`, and `"intensityEffect":"none"` is logged;
    - Review facts are `focus, goal, duration`, with no "Intensity" anywhere in the briefing;
    - Start saves a row with that meaning and no conditioning section, and the reload reads `none`;
    - `sessionDetail().intensity` is null.
  - A V4 session with conditioning keeps 9.
  - A 4.2.0 reader gets no meaning and a legacy label.
  - A Recovery meaning gets no label; an unreadable meaning is `unreadable`.
- **AC-04:**
  - Directive version, demand bands and serialization.
  - Recovery's 9→3 applies to nothing.
  - The request carries `requested_intensity: 6\nconditioning_directive: v1 intensity 6 ordinary demand`.
  - From the saved session, both swap modes (single and unit) in a conditioning slot carry exactly the
    full-generation line once, plus `- meet the REQUEST conditioning_directive` and no restated number.
    A lifting slot carries `v1 none`.
  - `request_meaning` goes only to the 4.3.0 reader. That reader makes exactly one `/profiles` GET,
    selecting `goal_preset,program_defaults_version`; a 4.2.0 reader makes none.
  - `program_source` is `profile` for an unstamped stored Balanced, and `default` when stamped.
  - Nothing performed is written (no set log, Effort, RPE or block result), and the effort and load
    readers name no intensity field.

### `e2e/v4/task-007-intensity.spec.ts` (2 cases, mobile; JOURNEY-006 route proof)

Synthetic and contained, on the real routes. A returning athlete (completed history with stored
intensities 8–10; Full body stalest) at a Home gym. `generate-workout` is answered by the same offline
lane, given the browser's own Accept; anchors and evidence are served; Start goes to the transcribed
session functions. Nothing is forwarded or metered.

- **ENTRY-010, phone 390:**
  - Generate at Intensity 3, then at 9; both land on Review.
  - The client sent `GENERATION_V4_ACCEPT`, and the two bodies are identical except `request_id` and
    `requested_intensity`.
  - The provider messages differ only in the directive (`v1 intensity 3 lower demand` /
    `v1 intensity 9 higher demand`).
  - The Primary lift and Accessory groups' text is identical: sets × reps, `Match last session`,
    `2 RIR`, rests and `Suggested 45 lb …`.
  - The Conditioning groups differ (swing; `3-4-5-6-7 reps`).
  - The Overview is identical except `Intensity 3` / `Intensity 9`, and Duration is 45 min.
  - axe is clean on both Reviews.
- **Recovery path, phone 320:**
  - Intensity 3 is the reference; Intensity 9 has conditioning omitted.
  - The conditioning candidates were offered, and Review has no Conditioning group.
  - The lifting groups are identical to the reference, and the Overview has no Intensity term.
  - axe is clean.
  - Start → `/workout`. The stored session has `requested_intensity` 9 and the V4 `request_meaning`,
    no saved section is conditioning, and `intensityEffectOf` is `none`.

### Mutation checks (each restored and confirmed byte-identical)

| Mutation | `v4-intensity-separation.test.ts` |
| --- | --- |
| Review RIR from intensity again | 5 failed (and both e2e cases failed: suggested weights differ) |
| Weight-fill RIR from intensity again | 4 failed |
| `request_meaning` not emitted | 3 failed |
| Swap restates "suit conditioning intensity N/10" | 1 failed |
| Review always labels Intensity | 1 failed |
| Effect ignores the composition | 1 failed |
| Directive ignores the pools | 2 failed |
| Home history value feeds the resolver | 1 failed |
| Session double drops the meaning | 2 failed |

## Older tests updated (for Eric's UAT)

None was skipped or deleted unless stated. Each case asserted the behaviour REQ-007 removes:
intensity-derived RIR, a history-averaged intensity, or the `effective_intensity` request line.

- **`src/test/generation-weight-fill.test.ts`:**
  - "follows the system prompt's own intensity bands" (1→5 … 10→1) was rewritten to "inverts at the
    ordinary lifting RIR whatever the intensity, which is not an argument".
  - "falls back to the intensity when the model gave a percentage" now falls back to the ordinary RIR.
  - The cap cases are unchanged apart from the dropped intensity argument.
- **`src/state/session-suggestion.test.ts`:**
  - The `describe('suggestedIntensity')` block (3 cases: averaging, ignoring uncompleted, null) was
    **deleted** and replaced by one case: no intensity export, and an identical suggestion whatever
    the history's intensities.
  - "recommends from exactly one completed session…", "names the least-recently-trained focus… and a
    prefilled path" (renamed without "prefilled path") and "still recommends when … 21 days old" now
    assert no intensity, reason, prefill or path.
- **`src/state/generation-form.test.ts`:**
  - `recommended()` no longer takes an intensity.
  - "carries the history intensity unchanged whatever the standing Goal" became "takes no intensity
    from history: the program's start, whatever the standing Goal".
  - Recommended/override/sources/payload/recovery-note cases expect the program start or the athlete's
    own value.
  - "resolves a Home handoff and a direct visit to the same request" uses `nextWorkoutPath` (no
    intensity), where it used the averaged prefill.
- **`src/app/Generate.test.tsx`:** 13 cases now expect the program start (5, or Recovery's 2) where
  they expected the history average 7:
  - the REQ-004 block, renamed "the recommended Focus, and the program's starting intensity";
  - "requests a history averaging %i unchanged…" became "takes no intensity from a history averaging
    %i…";
  - the Retry, REQ-008 Recovery, REQ-009 handoff, U20, U29, AC-R024-08 and TASK-119 cases.
- **`src/app/Home.test.tsx`:** the next-workout case expects the program start on Generate.
- **`src/test/generation-prompt.test.ts`:**
  - The version case is now 5.8.0.
  - The clamp cases assert the directive line (clamp still applied to the request).
  - "states both intensities…" became "states the requested intensity, its conditioning directive…".
- **`src/test/generation-reliability/legal-state-matrix.test.ts`:**
  - The returning profile's first visit sends the program start, not history's 9.
  - The message has the directive line in place of `effective_intensity`.
- **Version and swap-line wording:**
  - `src/data/v4-composition-policy.test.ts` (version 5.8.0; the conditioning slot meets the directive
    rather than "suit conditioning intensity 8/10");
  - `src/data/v4-conditioning-modality.test.ts` (5.8.0);
  - `src/data/v4-program-resolution.test.ts` (5.8.0; `FocusHistory` without intensity).
- **`src/state/v4-contracts.test.ts`** (TASK-002/009's producer guard) became "…but the gated guide and
  request meaning". The request-meaning producer is gated on `readsV4Shapes`, `generate.ts` calls it
  and composes no V4 key itself, and the client names `GENERATION_V4_ACCEPT`.
- **`src/data/generation.test.ts`:** the Accept header is `…; workout-contract=4.3.0`.
- **E2E specs edited but not run:** both are backend lanes, and both were already stale since
  TASK-005/006.
  - `e2e/design-0143/collections-settings.spec.ts` expects the program start where it read the
    suggestion's intensity.
  - `e2e/design-0143/task-040-entry-settings.spec.ts` expects `5` where it expected history's `7`.

## Failures and corrections

- **First full run: 52 failures in 11 files.** All were the cases listed above, and each was
  corrected as listed.
- **New test, request ids.** The test's request ids failed the request-id format
  (`req_task007_intensity_3`), and were changed to `req_task007_i3`.
- **`validateComposition` over the generic prompt fixture.** It refused the fixture's movements, which
  that fixture's candidates do not hold. I replaced it with ten lane runs (1–10).
- **Duration.** The first demand variant varied work seconds and round rest. GEN-06 charges 40 s per
  member whatever the target, so the estimates differed by 60 s. The variants now keep the same clock
  and change the movement mix and ladder density.
- **`generate(…, undefined)`.** This hit the default parameter, so a 4.2.0 run became a 4.3.0 run. I
  added an explicit `LEGACY_READER = null`.
- **E2E capture.** `innerText` read groups mid-transition, and the suggestion text spans elements.
  The capture now uses `textContent`, waits for the three `Suggested` buttons and settles the route.
- **Prompt bytes.** The first `v1 none (no conditioning)` form cost +27 bytes on the fixture. It is
  shortened to `v1 none`, now +9.
- **Workout probe** (temporary, removed). After Start, `/workout` renders with the block-less
  Warm-up and Cooldown guides listed as "complete" and opens at "Section 2 / 4". See open item 1.

## Verification (exact)

Run in the worktree after `npm ci` (exit 0). No backend credentials here. No paid model call,
deployed function, Deno, migration or SQL was used.

- `npx vitest run src/data/v4-intensity-separation.test.ts --passWithNoTests=false`: 16 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-007-intensity.spec.ts --project=mobile`:
  2 passed. It ran on its own Vite origin with placeholder public values; every request is answered
  in the page.
- `npm test`: exit 0; 291 files; 6738 passed, 18 skipped. The 18 skips are the backend cases of
  `v4-rls.integration.test.ts` and `v4-observation-reader.integration.test.ts`. They have no
  credentials here, so they are **not proof**, and they are not this task's.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, with 0 errors and 175 warnings, the same count as base. The new and changed
  files lint clean.
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0 ("src/data/database.types.ts is current").
- The focused vitest file and the e2e spec were rerun after the last edits: 16 passed and 2 passed.
- Prompt sizes (same measurement as TASK-009's wrapper; bound unchanged at 15,653):

  | Prompt | Before (5.7.0) | After (5.8.0) |
  | --- | --- | --- |
  | System prompt | 9,653 | 9,653 |
  | Fixture prompt (no conditioning pool: `v1 none`) | 15,020 | 15,029 |
  | Fixture + representative 6-session prepared context | 15,482 | 15,491 |
  | Headroom with context | 171 | **162** |

  The directive line costs +9 bytes where conditioning is not offered (`v1 none`). Where it applies
  (`v1 intensity 8 higher demand`) it costs +30 bytes over the old `effective_intensity` line.

## Open items (for the controller, reviewer and owner)

1. **Guides now flow.** The client names the 4.3.0 reader, so once the functions are deployed, Warm-up
   and Cooldown arrive as block-less saved guides (TASK-009's gated producer) as well as
   `request_meaning`.
   - Review renders them; the e2e checks this, and axe is clean.
   - `/workout` lists the guide sections as "complete" and opens at Section 2 (the Primary lift),
     which I observed in a probe.
   - This is TASK-016's renderer and timer work (RUNNING-SUMMARY "To TASK-016"). The release must not
     ship this client before TASK-016's Workout handling and the redeployed functions.
2. **"No applied conditioning effect" is recorded structurally, not as its own field.** It is the V4
   meaning plus a saved composition without conditioning, read by `intensityEffectOf`. A dedicated
   marker needs a v2 `request_meaning` and a CHECK change, which needs a migration and an owner
   decision.
3. ~~**Labels where the composition is known.** The History list rows, Home's recent rows and the
   favorites list still print "Intensity N/10"…~~ **Resolved in repair round 1** (below): the review
   rejected AC-V4-007-03 on exactly this, and TASK-018 does not cover it.
4. **Deload triggers** (`src/state/deload.ts` D4/D6) still count sessions at intensity ≥7 / ≤4 / a
   weekly average ≤5 as training load. Per "deload/re-entry behavior remains independent" I left them
   unchanged. With V4 meaning, that intensity is conditioning demand; the owner may want those
   triggers revisited.
5. **OVR-03's density gate** (`conditioning.ts`, "last 3 conditioning sections at intensity ≥5")
   still reads `effective_intensity`. It is a conditioning-only use, consistent with the new meaning,
   and was left unchanged.
6. **Numbers marked [inferred]:** `LIFTING_TARGET_RIR = 3`, demand bands 1–4/5–7/8–10, and `default`
   provenance on a failed read.
7. **To TASK-013:** headroom is now **162 bytes** under the unchanged bound with the 6-session context.
8. **Release order and visible changes:**
   - The functions must be deployed before this client: an older deployed function matches Accept
     exactly and would answer errors in the old shape.
   - Visible to Eric:
     - the slider opens at 5 for returning athletes, where it opened at their recent average;
     - a V4 workout with no conditioning shows no Intensity on Review or `/history/:id`;
     - a Recovery V4 workout also shows none.
9. `src/state/progression.ts:573` still has the doc comment "Reps in reserve the intensity implies".
   It is TASK-011's area, being edited in parallel, so I did not touch it.

## Repair round 1 (2026-12-07)

### Finding

Review `reviews/TASK-007-a1-74223d068b6d.json` met AC-01, AC-02, AC-04 and JOURNEY-006, and rejected
AC-V4-007-03. Its "the workout carries no exertion label derived from it" half was not met: a V4
workout saved with conditioning omitted at Intensity 9 still read "Intensity 9/10" in three places:

- the `/history` list (`src/ui/history-list.tsx:221`, from `src/state/history.ts:215`);
- Home's recent list (`history-list.tsx:357`);
- the favorites line (`src/state/favorites.ts:305`).

### Approach chosen, and why

- **Dropping the label for every V4 row was rejected.** It is the smaller change, but it would also
  drop it from a V4 session whose composition held conditioning. The coordinator requires those to
  keep their label.
- **What the lists need is whether the composition held conditioning.** This comes from the row's
  `request_meaning` plus its section types, the same rule `intensityEffectOf` already applies on
  Review and `/history/:id`. No migration is needed.
- **History list and Home recents:** the history read (`src/data/history.ts`, HIST-01's one read for
  `/history`, Home and Generate) now embeds `workout_sections(section_type)` in the same PostgREST
  request.
  - The query becomes `select=*,workout_sections(section_type)`; owner RLS on `workout_sections`
    already exists in migration 3.
  - The wrapper gained a typed `embed` option (`src/data/supabase.ts`).
  - `historySessionRowSchema` in `schemas.ts` adds the optional embed; `workoutSessionListSchema` now
    parses it. Rows without it parse exactly as before.
  - `historyEntries` labels a row only through `intensityLabelOf(intensityEffectOf(...))`:
    - a legacy row (no meaning) keeps `effective_intensity`;
    - a V4 row is labelled only when its embedded types include `conditioning`;
    - a V4 row read without its composition claims nothing (null).
  - `HistorySessionEntry.intensity` is `number | null`, and both list rows render the
    `Intensity N/10` span only when it is non-null.
- **Favorites line:** the `saved_workouts` row already carries `workout_snapshot`, which holds
  `request_meaning` and `workout.sections`. `favoriteEntry` reads it leniently and applies the same
  rule: the meta is `Full body · 45 min` when no effect was applied, and legacy favorites are
  unchanged.
- **Unchanged, as directed:** the Accept switch, the structural recording and deload. Home's "Last
  time: … · intensity N." summary also stays: it restates the last *request*, is not a label on a
  workout, and was not in the finding.

### Changes

- `src/data/supabase.ts` (`embed`)
- `src/data/history.ts`
- `src/state/schemas.ts` (`historySessionRowSchema`, `HistorySessionRow`)
- `src/state/history.ts`
- `src/ui/history-list.tsx`
- `src/state/favorites.ts`
- `src/test/history-double.ts`: transcribes PostgREST embedding, only when the select names it.

### Tests (fail before the fix)

**`src/data/v4-intensity-separation.test.ts`** gained one case, so the file has 17. The case "AC-V4-007-03
lists: … no Intensity on /history, Home's recent list or the favorites line":

- Setup: two V4 sessions are generated at Intensity 9 through the offline lane (one with conditioning,
  one omitted) and saved through the real sessions client. A legacy row at 9 is added. The real
  history client reads them from the history double with the embed.
- Read: the select is `*,workout_sections(section_type)`.
- Labels on `/history` entries and Home's `recentWorkouts`: omitted → null, V4 with conditioning → 9,
  legacy → 9.
- A V4 row read without its sections → null.
- Favorites lines from each saved session's snapshot:
  - omitted → `Full body · 45 min`;
  - with conditioning → `… · Intensity 9/10`;
  - a pre-V4 snapshot (no meaning) → `… · Intensity 9/10`.

Mutation checks for that case (each restored and confirmed byte-identical) each fail 1 case:

- history label unconditional (the pre-fix code);
- favorites label unconditional (the pre-fix code);
- the history read without the embed.

**`e2e/v4/task-007-intensity.spec.ts`**: the recovery case (phone 320) now continues after Start.

- The saved omitted session is completed through the transcribed `complete_session`.
- The served history adds a V4 row whose composition held conditioning (Intensity 7) beside the legacy
  rows. Each row is embedded with its section types when the select names them, as PostgREST does.
- Its favorite (built by `favoriteDraft` from the `session_as_generated` record) and a pre-V4 favorite
  are served.
- `/history`: the omitted row has no "Intensity", the V4 row shows `Intensity 7/10`, a legacy row
  shows `Intensity 10/10`, and the request's select was `*,workout_sections(section_type)`.
- Home's recent list: the same three readings.
- `/?tab=favorites`: the omitted line reads `Full body · 45 min` with no Intensity; the legacy one
  reads `Full body · 45 min · Intensity 9/10`.
- axe runs on each screen through `visit`.
- With the pre-fix labels restored, this case fails at the `/history` row ("Intensity 9/10" present).

### Failures and corrections

- Home's recent titles drop a trailing "session" ("Synthetic V4 conditioning"). The e2e selectors
  were changed to match.
- A duplicate `saved` identifier in the spec was renamed to `favoriteLine`.
- The first lint run had 2 errors: unused `_sections` / `_meaning` destructuring in the new unit case.
  Both were replaced with explicit `undefined` overrides, in the e2e as well.

### Verification (exact, on the final tree)

- `npx vitest run src/data/v4-intensity-separation.test.ts --passWithNoTests=false`: 17 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-007-intensity.spec.ts --project=mobile`:
  2 passed.
- `npm test`: exit 0; 291 files; 6739 passed and 18 skipped. The skips are the backend cases, with no
  credentials here, so they are **not proof**.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, with 0 errors and 175 warnings, the same as base.
- `npm run build`: exit 0.
- **Backend note.** The hosted history read now asks PostgREST for `workout_sections(section_type)`.
  The foreign key `workout_sections.session_id → workout_sessions.id`, the `authenticated` grant and
  the owner select policy all exist (migration 3). This was not exercised against a backend here; the
  controller's backend cases (`v4-observation-reader.integration.test.ts` reads the same history page)
  will.

## Next action

Controller: commit, run the brief's commands and the independent review. TASK-016 owns Workout's
handling of guide sections before release. TASK-013 continues the S2 chain at prompt 5.8.0.
