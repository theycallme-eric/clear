# TASK-016 — Versioned Warm-up/Cooldown guides and the optional guide timer on Review/Workout (#780)

Body `clear-workout-v4-20261203`, attempt 1, base `1823025a`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-016 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-016 (AC-V4-016-01 … 05) and REQ-008's three route criteria moved here from TASK-009
(AC-V4-008-01, -02, -06). Completion owner of JOURNEY-009 (ENTRY-015) and JOURNEY-004 (ENTRY-006,
-007, -008). Gallery clear-workout-v4 `dbaacf3` UI-D05 is a look reference built from Round 7's
components (owner decision 2); the guide timer is Round 7's preparation clock as it is today (owner
decision 1).

RUNNING-SUMMARY carry-over "To TASK-016": Review's swap was an in-memory pick with no duration
recheck, `generate-section` had no screen caller, there was no section-regeneration control,
`swap.ts` did not recheck the whole session, and ENTRY-008 was not connected. Since TASK-007 the
client names the 4.3.0 reader, so block-less guides reach `/workout`, which opened at "Section 2"
with the Warm-up passed over as complete.

## What changed and why

### Guides on `/review`, `/workout`, `/history/:id` (AC-01, AC-02, AC-05)

- Round 7's `PreparationGuide` (`src/ui/preparation-guide.tsx`) and TASK-034's reading
  (`src/state/preparation-guide.ts`) already drew a saved guide; no second renderer was added.
- `src/state/workout-progress.ts`: a block-less guide section is no longer `complete` for having
  nothing outstanding. It reads `not_started` until the athlete has moved past it (the shell's new
  passed set, `sessionProgress(snapshot, recorded, passedSectionIds)`) or later work has started (how
  a reload reads it). So `/workout` opens at the Warm-up, and the Home resume card names it.
- `src/app/Workout.tsx`: Next section from a guide section adds it to the passed set. It writes
  nothing (no block exists, so `completeSection([])` writes nothing).
- `src/state/preparation-guide.ts`: the anchor rehearsal is listed as "<anchor> rehearsal"
  (`rehearsalName`), as the gallery lists "Bench press rehearsal". This shows it is a link to the
  anchor, not the anchor retagged as a warm-up movement.
- `src/ui/workout-experience-presentation.css`: the guide's names are shown in the gallery's
  sentence case (`::first-letter` uppercase), so "cat cow" reads "Cat cow". The text stays
  `exerciseName`'s, the app-wide catalog-slug reading (see open items).
- The "empty card" the TASK-007 reviewer saw at Section 2 was the Primary lift card mid entrance
  transition in a screenshot [inferred]; the card renders once settled (route proof below).

### Anchor replacement updates the linked rehearsal (AC-02)

- `src/state/swap.ts`: `swapInComposition` (Review's U37 swap and its undo) now calls
  `followAnchorRehearsal`. Every guide rehearsal that named the replaced anchor moves to the new
  anchor; nothing else in the guide changes. It also rechecks `computed_duration_mins` with GEN-06's
  estimate of the composition as it now stands (null stays null).

### Section regeneration and swap on `/review` (AC-V4-008-06, JOURNEY-004 ENTRY-008)

- Review has no session yet, and `generate-section`'s swaps read a saved one. So
  `generate-section` gains `mode: 'section'` (`sectionRegenerationRequestSchema`, additive;
  `swapRequestSchema` is unchanged). The composition travels as context; the function reads the
  athlete's constraints and the program's candidates for that section itself.
- `supabase/functions/_shared/swap.ts` → `performSectionRegeneration`:
  - It reuses the same program (`programOfSession` / `sessionProgramContext` of the composition),
    the prepared context (`readPreparedContext`, the reader full generation uses) and
    `SYSTEM_PROMPT` with its one `BALANCED COMPOSITION` policy.
  - The request block is the composition's own focus, time and Intensity (directive line
    included). `sectionDirective` is appended last.
  - `sectionValidator` refuses a reply that is not one section of the same type, repeats a movement
    from elsewhere, or carries a `primary` prescription. It then runs GEN-02c (`validateComposition`)
    and then `checkDuration` on the **whole** session with the replacement spliced in (unchanged
    tolerance).
  - A refusal costs the composer's one corrected retry, then typed `GENERATION_FAILED`.
  - It hydrates and answers the revised composition (`sectionRegenerationSuccessSchema`) with
    `computed_duration_mins` rechecked. It writes nothing.
- `src/state/section-regeneration.ts` (pure, Deno-importable) is the one answer to "which section":
  - Not Warm-up/Cooldown (preparation follows the work and its rehearsal link).
  - Not the anchor's section: regenerating it would silently regenerate the anchor; the anchor
    changes only by an explicit swap, whose rehearsal follows.
  - Not a section without blocks.
  - The function refuses these before any model call (`GENERATION_INVALID_PARAMS`, 422), and
    Review offers no control there.
- `src/data/generation.ts`: `regenerateSection({ acceptance, section_index })`, sent with
  `GENERATION_V4_ACCEPT`. The envelope's V4 gate applies to the answer.
- `src/app/Review.tsx`: a quiet "Regenerate <Section>" action (for example "Regenerate
  Accessory", with the `RefreshCw` glyph) inside the last card of each eligible section.
  - Start, swaps and the whole-workout Regenerate are locked while it runs.
  - Success replaces only that section and clears overrides for that section's movements. A
    toast says "Regenerated <Section>.".
  - Failure is the existing `ErrorDialog` ("Couldn't regenerate that section" plus the typed
    message), and the workout on screen is unchanged.
  - Undo for later swaps returns to the regenerated section (`baseline`).
- Movement swap: Review's U37 athlete pick remains as it was. It reuses the same program's
  candidates, keeps the slot's role and prescription, preserves everything around it, now rechecks
  the whole session's duration, and moves the anchor rehearsal. It calls no model, as before.
- `generate-section/index.ts` dispatches on `body.mode`. The composition lane
  (`src/test/generation-reliability/composition-lane.ts`) mounts it the same way
  (`regenerateSection`), and `src/test/generation-double.ts` fakes the new client call.

### Nothing else touched

- `prompt.ts` is unchanged, so the strict assembled-prompt size check and the output/request
  contract checks run unchanged.
- No migration, no SQL, and no hosted call.

## Save-path files (for TASK-012, running in parallel)

- I did **not** edit `src/data/sessions.ts`, `persist_session` or any save RPC call site.
- Save-path-adjacent edits:
  - `src/state/schemas.ts`: three additive schemas (`sectionRegenerationRequestSchema`,
    `generateSectionRequestSchema`, `sectionRegenerationSuccessSchema`) and their types.
  - `src/state/swap.ts`: `swapInComposition` changes the acceptance Start persists, through the
    existing `accept`.

## Tests

### `src/state/v4-preparation-guide.test.ts` (9 cases; the brief's unit command)

Guides are produced by the shipped `generate-workout` through the offline lane with the V4 Accept,
then saved through the real sessions client into the transcribed `persist_session`.

- **AC-01:**
  - `/review` draws each guide as exactly title + `~3 minutes` + names. The Warm-up reads
    "cat cow / leg swings / rdl rehearsal", with no generated title, notes, prescription or clock.
  - `/workout` opens at Section 1 with the guide and its clock, never passed over. Next section
    records no block result and no set.
- **AC-02:**
  - Saved: the guide document is stored and no `workout_blocks` row exists for guide sections.
  - Reload, History (`session_as_performed`) and repeat (favorite draft stamped 4.3.0;
    `restartAcceptance`) read the same guide.
  - The composed schema refuses a guide with an empty exercise block.
  - A 4.2.0 composition's structured Warm-up reads and renders on `/workout`.
  - Swapping the anchor moves the rehearsal (link `linked`, named "<new> rehearsal"). Undo moves it
    back, an accessory swap leaves it, and Start saves the moved link.
- **AC-03:**
  - Start, Pause/Resume and Add 30 sec all work.
  - The session clock runs on beside the timer and no rest starts.
  - Leaving mid-run and returning finds the same clock.
  - The shared 10-second warning shows ("Final 10 seconds", `data-urgent`).
  - At the target it reads 00:00 with "Time reached" disabled, the guide is still drawn and
    Section 1 is still open.
  - No Dismiss control, and no block, set or completion write.
- **AC-05:** the list, timer region and actions have accessible names. The clock is the rest bar
  plus the shared countdown warning, whose reduced-motion rules (system setting and the app's own
  `data-reduce-motion`) are asserted.
- **AC-04:**
  - On a performed legacy session, a structured warm-up set and an `is_warmup_set` anchor set are
    `rehearsal` / not working capacity (TASK-008's reader), while the working set is.
  - A V4 guide has no rows.
  - The guide and the reading carry references only.
  - `rdl` is not a warm-up candidate, is not in the guide's own movements, and its seed sections
    lack `warmup`; the producer touches no catalog.
  - No skip-generation checkbox exists in Generate, Review, the generation form or the guide.

### `src/data/v4-section-regeneration.test.ts` (9 cases)

- One `SYSTEM_PROMPT`, the same request lines and `PREPARED CONTEXT` as full generation, and only
  the section's pool.
- A real context reaches the section prompt through `performSectionRegeneration`.
- The replacement keeps its type and structure, every other section is deep-equal, the anchor and
  link are unchanged, and the duration is rechecked under the unchanged tolerance.
- Oversized twice → 3 provider calls in total, the correction names the whole-session duration,
  and the result is `generation.exhausted`.
- Oversized then fitted → accepted, with round rest kept.
- Anchor, Warm-up, Cooldown and out-of-range requests are refused (422) with no model call.
- A reply repeating `rdl` / carrying a primary is corrected.
- The U37 swap rechecks duration.
- The short pipeline (AC-02): overrun refused once, corrected session without conditioning/core,
  3×5 with 150 s rest kept.
- The client posts mode `section` with the V4 Accept and returns the typed error on failure.

### `e2e/v4/task-009-composition.spec.ts` (3 cases; JOURNEY-004)

Offline lane in the page, always synthetic.

- **ENTRY-006 (390):** the Review order is Warm-up, Primary lift (3 × 5, Rest), Accessory,
  Conditioning, Cooldown, with no Core. The model was given the policy with the conditioning and
  core pools.
- **ENTRY-008:**
  - "Regenerate Accessory" changes only that card; the request was mode `section` index 2 with
    the V4 Accept, under the same system prompt and only the accessory pool.
  - A swap keeps the group and its surroundings and makes no model call.
  - No control is offered for the guides or the Primary lift.
- **ENTRY-007 (320, 25 min):** Warm-up, Primary lift, Accessory and Cooldown are kept, with no
  Conditioning or Core. Two provider calls; the correction names the 25-minute target and "less
  work … rather than less rest".
- **Recovery (390):**
  - Two oversized conditioning replies → 3 calls → the error dialog.
  - After dismissal Review is identical and Start is enabled.

### `e2e/v4/task-016-guides.spec.ts` (2 cases; JOURNEY-009)

These run against the disposable backend when `scripts/e2e/env.mjs` finds one:

- a namespaced athlete is created by `complete_setup` and deleted afterwards;
- only `generate-workout` is answered offline;
- with no backend, the same walk runs synthetically.

Cases:

- **ENTRY-015 (390):**
  - Review: guides concise.
  - Anchor swap → "<new> rehearsal".
  - Start → Section 1 of 5 with the guide; the saved snapshot has guide sections with 0 blocks and
    `anchor_rehearsal` = the new anchor row.
  - Timer (with `page.clock`): manual start; pause; +30 s; leave and return; warning; target
    reached at 00:00 with the guide still drawn and Section 1 still open. No write request during
    the timer, and the session clock counted about 20 s once.
  - Reload → the same guide; Next ×4 → Cooldown guide → Finish.
  - `/history` row → `/history/:id` guides without a clock → Restart → Review guides.
- **Legacy recovery (320):** a 4.2.0 structured Warm-up persisted and started → `/workout` guide
  with clock; completed → `/history/:id` guides.

### Mutation checks

Each mutation was restored and confirmed with `cmp`.

| Mutation | Result |
| --- | --- |
| Guide status rule off | 3 failed |
| `followAnchorRehearsal` off | 1 failed |
| Whole-session duration recheck off | 2 failed |
| Rehearsal name off | 3 failed |

### Older tests updated (for Eric's UAT)

- `src/ui/movement-identity.test.tsx` AC-R002-02: "no button named for the section" now means no
  button whose name *starts* with the section (a toggle). The new "Regenerate <Section>" action is
  not a toggle. This is a look/structure assertion, narrowed, not removed.
- E2E specs that enumerate Review controls were checked by reading only, not run. Both use
  `arrayContaining` or exact names, so they should be unaffected:
  - `e2e/refinement/task-002.spec.ts` (tab stops);
  - `e2e/contained-shell.spec.ts` (`heightsOf` 'Regenerate').

## Failures and corrections

- **Legacy cases ran as V4.** `generated(undefined)` hit the default parameter (the V4 Accept), so
  the legacy cases ran as V4, the same trap TASK-007 hit. They now pass `GENERATION_ERROR_ACCEPT`
  explicitly.
- **Wrong status code.** The refusal status is 422 (`GENERATION_INVALID_PARAMS`), not 400; the test
  was corrected.
- **Wrong section label.** The accessory section's label is "Accessory", not "Accessories"; the
  spec and the button name were corrected.
- **Missing meta class.** The card meta has no class; the spec reads `span.label`.
- **Toast over Start.** The swap's toast stays until dismissed and covered Start (4-minute
  timeout). The spec now dismisses it.
- **Synthetic block result reply.** It failed the row schema (bad uuid, missing columns) and was
  fixed. `set_load_anchors` and `record_favorite_completion` are now answered synthetically.
- **Live-mode test order.** Live runs share one athlete, so the ENTRY-015 case runs first (first
  workout, Anchor chips) and the legacy case second. The write filter ignores read RPCs (POST).

## Verification (exact, on the final tree)

No backend credentials here, and no paid model call, deployed function, Deno, migration or SQL.

- `npm ci`: exit 0.
- `npx vitest run src/state/v4-preparation-guide.test.ts --passWithNoTests=false`: 9 passed.
- `npx vitest run src/data/v4-section-regeneration.test.ts`: 9 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-016-guides.spec.ts --project=mobile`:
  2 passed.
  - This was **synthetic** (no backend in this worktree): UI and contract proof only.
  - The disposable-backend persistence proof is the controller's run.
- `node …/v2.mjs with-lock -- npx playwright test e2e/v4/task-009-composition.spec.ts --project=mobile`:
  3 passed.
- `npm test`: exit 0; 294 files; 6831 passed and 18 skipped.
  - The skips are the backend cases of `v4-rls` / `v4-observation-reader`, with no credentials
    here, so they are **not proof**.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, with 0 errors and 175 warnings (base count).
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0 ("database.types.ts is current").

## Open items and assumptions

1. **Live-backend case not run here.**
   - The live case of `task-016-guides.spec.ts` persists the lane's composition through the real
     `persist_session`. It assumes the hosted catalog holds the committed seed's ids used
     (`cat-cow`, `leg-swings`, `rdl`, `three-point-row`, `db-incline-press`, `farmers-carry`,
     `mountain-climbers`, `jump-rope`, `pigeon-stretch`, `childs-pose`) and that migration 31 is
     applied (it is, per RUNNING-SUMMARY).
   - The anchor swap picks the first real alternative offered.
2. **Release order (unchanged, now satisfied in code).** TASK-007 and TASK-016 ship together:
   `/workout` now handles block-less guides. The new `mode: 'section'` exists only after the
   functions are redeployed; an older deployed `generate-section` refuses it at its request schema and Review shows
   the typed error with the workout unchanged.
3. **Section regeneration is a model call.** In production each "Regenerate <Section>" is one
   metered `generate-section` call (one retry at most), like a swap. No paid call was made here.
4. **Display names.** Guide and row names are still `exerciseName`'s humanised slugs ("rdl
   rehearsal", shown "Rdl rehearsal"). Catalog display names would need the snapshot to carry them,
   an app-wide change (`prescription.ts` says so).
5. **Inferences:**
   - "Block swap" on Review is the section regeneration of that block's section, plus the existing
     per-movement U37 pick. No separate block control was added (no gallery state for one).
   - Preparation and the anchor's section are not regenerable on their own.
   - A guide reads as passed once the athlete moves on, or once later work has started.
6. **Synthetic session clock.** The synthetic session double's fixed `started_at` makes the
   session clock read about 1830 h in synthetic screenshots. This is a fixture artifact; the live
   run uses the real start.
7. **Not addressed (note only):** TASK-010's legacy 5-minute plain EMOM ladder unit-swap
   correction (no screen path reaches it).

## Next action

Controller: commit, run the brief's commands with the backend env (the live case of
`task-016-guides.spec.ts`), and the independent review.
