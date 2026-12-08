# TASK-018 — Legacy-safe History, favorites and repeat behavior (#782)

Body `clear-workout-v4-20261203`, attempt 1, base `8b5c92c4`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-018 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-018, AC-V4-018-01 … 03; completion owner of JOURNEY-011 (ENTRY-017: `/history` →
`/history/:id` and `/review`).

- `/history` and `/history/:id` show what was prescribed and performed on that date, for legacy
  distance, single-weight and numeric-RPE sessions (RPE under the Effort title) and for V4 guides,
  ranges and accepted targets — never today's recommendation and never a range bound as performance.
- Repeating a favorite or restarting a session keeps the original prescription and observations; an
  adapted repeat is saved as a new accepted prescription; a legacy distance favorite is repeated
  exactly or through an explicit compatible changed version, never silently converted.
- Matching suggested ranges or a changed composition never show a false equivalent best or a
  like-for-like comparison; recorded load context is used where available and unknowns stay unknown.

RUNNING-SUMMARY carry-overs handled: TASK-010's "legacy distance repeats are TASK-018's" (the
swap's empty state for a distance slot) and TASK-015's "Review's swap carries TASK-014's
`load_recommendation` onto a replacement". No migration, no SQL, no edge function, no prompt change.

## What was missing at the base (found by reading the code)

1. `/history/:id` showed a target only for a range or an accepted target (`session-detail.ts`), so a
   legacy single-weight session never stated the weight it prescribed, although Review and
   `/workout` state the same saved number (`targetRowLoad`).
2. The set table titled the column `RPE`, and a V4 set's categorical Effort was not shown at all
   (`LoggedSetView` had no `effort`).
3. Review's swap spread the slot's prescription, so on a restored favorite or restarted session a
   replacement movement inherited the outgoing movement's accepted target: its absolute load and its
   `load_recommendation` provenance. Start would have saved another movement's decision as this one's.
4. FAV-02 (`favorite-progression.ts`) compared runs of a favorite by position only, assuming a
   byte-for-byte restore. A section regenerated or a movement swapped on Review before Start saves
   fresh rows with no swap lineage, so a changed version's AMRAP/For Time score would be set against
   the original's ("Beat your best", "2 rounds more") — a false equivalent best. Matching ranges were
   compared as if the load were the same.
5. `/workout`'s like-for-like conditioning read (`conditioning.ts` `likeForLike`) matched pieces by a
   fingerprint that has no range and whose history RPC carries no recorded loads, so two runs with the
   same suggested range would show "Previous best … ahead".
6. A legacy distance slot's swap said "Nothing else fits this slot — Everything this location can do
   here is already in the workout", which is untrue: the reason is that metres can't be carried.

## Design and decisions

### History (AC-01)

- `sessionDetail(reconstruction, { weightUnit })`: the target is `targetRowLoad` — range, else accepted
  target, else the row's own single guidance as saved (`60 lb`, `2 RIR`, `Bodyweight`). The unit is the
  profile's (the unit Review and `/workout` state the same number in); unread → the number alone, never
  a guessed unit. `SessionDetail.tsx` reads the profile query the route guard has already cached (no
  new request).
- `LoggedSetView.effort` added; the table's column is titled **Effort**; a cell shows the categorical
  face (`SetEffortReading`, "Effort: about right") and/or a legacy numeric RPE exactly as stored
  (`RPE 8.5`). Nothing converts either way.
- Nothing on `/history` or `/history/:id` reads `training_contexts`; proven with a refreshed record
  suggesting 35 lb (History still says 25 lb per hand).
- Legacy distance (`1 × 500 m`, set `500 m`), structured warm-ups, guides and ranges already read
  correctly (TASK-010/015/016); now covered by this task's tests. The `/history` list, its title,
  status, date and filters are unchanged (inherited).

### Repeats (AC-02)

- Restore and restart already keep the original prescription (`snapshotOf` → `prescriptionFor` keeps
  range and provenance for the same movement); the original session's rows and observations are never
  written. Proven through the transcribed session functions.
- **Adapted repeat** = Review applying today's prepared target (TASK-014's `acceptTargets`) to the
  restored composition; Start saves it as a new session with its own provenance. The favorite's
  snapshot and the original session keep the old 25 lb. With no current guidance the restored target
  is accepted unchanged (exact).
- `swap.ts` `withLoadOf` (was `withRangeOf`): a replacement never inherits an accepted target — its
  provenance is dropped and the load it set becomes `none` (the row states no number until the
  replacement's own prepared target supplies one); an undo restores the provenance and load from the
  composed original. A legacy single weight with no provenance still travels with the slot, as before.
- **Legacy distance** (`v4-legacy-distance.ts`): the repeat is exact by default — the distance, its
  unit and everything else are shown, accepted and saved unchanged, and logged in metres. Review's
  overview says so in one line (`Kept exactly: rowing machine 500 m stays a distance target. New work
  uses reps or time — regenerate Conditioning for a reps-or-time version.`). The swap of a distance
  slot now opens a `legacy_distance` state ("Kept exactly", "… a replacement can’t take a distance …
  Keep it exactly, or regenerate Conditioning for a reps-or-time version.") instead of the false empty
  state. The **explicit compatible changed version** is TASK-016's existing section regeneration
  (same program, policy and validation, so reps or time only), tapped by the athlete; the rest of the
  workout stays as saved, and the favorite and original session are untouched. A distance target in a
  section Review cannot regenerate (Warm-up, Cooldown, the anchor's section) is kept exactly.
  [inferred] This is my reading of "explicit compatible changed version": the owner waived the
  production inventory (PRE-006, 2 Dec), exact reproduction is always technically possible, and the
  one place it is impossible is changing that movement, where a swap cannot carry metres.

### Comparisons (AC-03)

- `v4-comparable-work.ts` (pure, Deno-importable): `blockWork` (structure, scheme, clock, rounds,
  ladder timing, and each movement's equipment, modality, target, sides, load type/value and range),
  `prescribedWork` (one movement's target without load), `recordedLoad` (one recorded load from the
  timed actual and working sets, else `unknown`; mixed loads are unknown).
- `favorite-progression.ts`: each reading carries its work. Bests are drawn only over readings of the
  same work as the composition Review now holds (swaps and regenerated sections included — Review's
  `progression` prop may now be a function of the settled composition); deltas only between equal
  work; a top set only under the same target. A ranged block's score is comparable only when every
  ranged movement's load was recorded, keyed and labelled by it ("Conditioning · AMRAP · db thruster
  25 lb"); otherwise it stays in the run's headline, compared with nothing. `runMeasures`' shape is
  unchanged.
- `conditioning.ts` `likeForLike`: a ranged piece draws no comparison and says nothing about the
  history (its RPC has no range or recorded loads).

## Changes

- New: `src/state/v4-comparable-work.ts`, `src/state/v4-legacy-distance.ts`,
  `src/test/v4-history-fixtures.ts`, `src/state/v4-history-repeat.test.ts`,
  `e2e/v4/task-018-history.spec.ts`.
- Product: `src/state/session-detail.ts`, `src/ui/session-detail.tsx`, `src/app/SessionDetail.tsx`,
  `src/state/swap.ts`, `src/state/swap-context.ts`, `src/state/swap-provider.tsx`,
  `src/ui/exercise-swap.tsx`, `src/state/favorite-progression.ts`, `src/app/Review.tsx`,
  `src/app/ReviewRoute.tsx`, `src/state/conditioning.ts`.
- Static samples gaining the new `effort: null` field: `src/app/FormatPreview.tsx`,
  `src/dev/gallery-registry.tsx` (no visual change).
- Docs: `src/state/README.md`; TASK-030 matrix wording in `src/data/refinement-logging-contract.ts`.

## Tests

### `src/state/v4-history-repeat.test.ts` (17 cases)

Sessions saved, logged, completed and read back through the transcribed session functions; the V4
session composed by the offline generation double; the changed version by the shipped
`generate-section` pipeline on the same double.

- AC-01: legacy detail (metres, `60 lb` target, `RPE 8`/`RPE 8.5`, structured warm-up; unit unread →
  `60`); V4 detail (guides, `25 lb per hand`, `20–25 lb per hand` as target with the set's `30 lb`,
  categorical Effort); a refreshed 35 lb record changes nothing History states; the table titled
  Effort with `RPE 8` and the "Effort: about right" face.
- AC-02: legacy favorite and restart restore 500 m exactly, Review states it, Start saves it in
  metres, original sets intact; the distance slot gets no replacement and the truthful message;
  regenerating Conditioning gives reps/time there and leaves every other section equal; adapted repeat
  (35) saved as a new session while the original and the favorite keep 25; Review swap drops the
  accepted target from a replacement and undo restores it; a legacy single weight still travels.
- AC-03: identical work compared (control); changed composition — no delta, bests only for the work
  being repeated, history kept; restored favorite keeps its AMRAP best, its regenerated or swapped
  version claims none; matching ranges with unrecorded loads — no best, no delta; same recorded load —
  compared and named; different recorded loads — not compared (only the recorded top sets are);
  `recordedLoad` rules; top sets only under the same target; `likeForLike` none for a ranged piece,
  kept for identical unranged work.

Mutation checks (each restored, `cmp` confirmed): History target without the single load → 2 failed;
Effort column titled RPE → 1; set effort dropped → 1; swap carries provenance → 1; bests ignore work →
2; deltas ignore work → 2; ranged unknown compared → 1; like-for-like ignores range → 1; legacy
distance note missing → 1.

### `e2e/v4/task-018-history.spec.ts` (2 cases; live on the disposable backend when configured)

- ENTRY-017 phone-390: `/history` (both rows, Completed, dates, links to `/history/:id`, Completed and
  Partial filters); legacy detail (500 m, `60 lb`, Effort column with `RPE 8` / `RPE 8.5`, guide);
  V4 detail (guides, `25 lb per hand` never 35, Effort faces, range as target, `30 lb` as the set,
  burpees no number); Home favorites → Start → Review with guides, range and today's 35 lb per hand
  suggestion; Start saves 35 with an `increase` provenance as a new session; the original session
  (25 lb, its set) and the favorite's snapshot unchanged.
- recovery phone-320: Restart from the legacy detail → Review `1 × 500 m`, `60 lb`, the note; the
  swap's "Kept exactly" message, no alternatives; Start saves 500 m in metres; the favorite → Review
  shows its AMRAP best; Regenerate Conditioning (offline lane) → reps/time, note gone, no best claimed;
  Start saves reps/time; favorite and original keep 500 m, the metres set, RPE 8/8.5, no seconds/reps.

### Older tests updated (for Eric's UAT)

- `src/app/SessionDetail.test.tsx` "displays weight, reps and RPE per logged set" — header
  expectation `RPE` → `Effort` (wording; the `RPE 7`/`RPE 8.5` cells are unchanged).
- `src/app/Review.test.tsx` "opens the overview card on its facts, with no paragraph above them" — its
  fixture holds a legacy 400 m row, so the card now also holds the one-line distance note after the
  facts (look/wording; position check unchanged).
- `src/state/v4-accepted-target.test.ts` (TASK-014) — History's press target was `null`; it is now
  the press's own saved `2 RIR`, with a new check that it is never a weight. **Flag:** reversed by
  AC-V4-018-01 ("show what was prescribed").
- `src/state/v4-load-range.test.ts` (TASK-015) — History's burpees target was `null`; now
  `Bodyweight`, never a number. Same flag.
- `src/data/refinement-logging-contract.test.ts` (TASK-030) — asserted the recorded observation
  "History has no reader for the per-set category" (`not.toContain('effort')`); now asserts History
  reads it (`['too_hard', null, null]`). The matrix wording `SET_HISTORY` in
  `src/data/refinement-logging-contract.ts` was updated to match. **Flag:** a recorded gap closed by
  AC-V4-018-01.
- `src/app/Home.test.tsx` "drops deleted progression on actual Review Back → Home remove → Forward" —
  its favorite's snapshot was an unrelated workout while its run performed a For Time block; the
  favorite is now the workout that run performed (`snapshotOf(performed)`), since a best is only
  stated for work the restored composition repeats. Assertions unchanged.
- `e2e/v4/task-014-targets.spec.ts` (test-only, **edited, not run** per the brief's
  only-this-task's-checks rule) — History's press load slot was expected empty; it now states
  `2 RIR`, so the check is "never a weight" (`not.toMatch(WEIGHT)`).

## Failures and corrections

- First unit run: the restored favorite differs from the composition only by `anchor_relationship`,
  which has no column (restore states `neutral`); the tests now compare what the database keeps.
- The ranged same-load case also produced the thruster's recorded top-set delta (`Same weight`); that
  is a comparison of recorded loads and is kept — the tests assert the rounds are what is gated.
- The first note wording ("Repeated exactly as saved") would be untrue for a composition an older
  deployed function returned with distance; reworded to "Kept exactly", true for any origin.
- First e2e run: History's filters are now All / Completed / Partial (no Rest days); Review states the
  AMRAP's row as `1 × 500 m`. Both expectations corrected. (Unit mutation checks ran during that e2e
  run; it was rerun clean afterwards.)
- First full `npm test`: 2 failures — the Home progression fixture (favorite ≠ its run) and TASK-030's
  recorded "History has no effort reader" observation; both updated as listed above.
- The Review note's Info glyph shrank beside wrapped text (seen in the e2e screenshot); wrapped in a
  non-shrinking span.

## Verification (exact)

All in this worktree, no backend credentials (backend cases skip; the spec ran synthetic — UI and
contract proof, not persistence proof).

- `npm ci` — exit 0.
- `npx vitest run src/state/v4-history-repeat.test.ts --passWithNoTests=false` — 17 passed.
- Related suites (favorite-progression, SessionDetail, session-detail, swap, conditioning, Review,
  ReviewRoute, exercise-swap, swap-selection, timed actuals, v4-accepted-target, v4-load-range,
  v4-preparation-guide, conditioning-score) — all passed after the listed updates.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-018-history.spec.ts
  --project=mobile` — 2 passed (10.0 s), final tree.
- E2E mutation checks (each restored, `cmp` confirmed): bests ignore work → recovery case failed;
  History target without the single load → ENTRY-017 failed; Effort column titled RPE → ENTRY-017
  failed.
- `npm test` — exit 0: 303 files passed, 1 skipped; 6979 tests passed, 37 skipped (backend cases).
- `npx tsc --noEmit` — exit 0. `npm run lint` — exit 0 (172 warnings, none in changed files except a
  pre-existing one in `src/ui/exercise-swap.tsx`). `npm run lint:ds` — exit 0. `npm run build` —
  exit 0. `npm run gen:types -- --check` — exit 0 ("database.types.ts is current").
- Edge import graph (generate-workout / generate-section): the new `v4-comparable-work.ts` uses
  explicit `.ts` specifiers; no new extensionless relative import (checked with a local script).
- Not run: the controller's live backend pass of the spec (needs `.env.runner.local`); the edited
  TASK-014 spec.

## Repair round 1 (test-only, before delivery)

- Cause: TASK-019 (PR #803, `2773b47e`) merged `e2e/v4/task-019-adaptive-loop.spec.ts`, whose live
  ENTRY-018 case expected `'–not logged'` in the fourth History set-table cell. Since this task that
  column is Effort, and those sets were logged with Effort "About right", so the cell holds only the
  Effort face (an image named "Effort: about right", no text). The live case would have failed.
- `git fetch origin`; merged `origin/build/workout-v4-2026-12-03` (clean merge, no conflicts; not
  pushed).
- `e2e/v4/task-019-adaptive-loop.spec.ts`: `historySets` now reads a cell as the accessible name of
  any image it holds, then its text; the S5 assertion expects `'Effort: about right'` for each of the
  three sets (matching the stored `effort` the spec already asserts), plus the column titles
  `Set / Weight / Reps / Effort`. No other History-table expectation in that spec is affected (the S1
  check reads only the weight column). Test code only.
- Checked against this task's History rendering at unit level: `src/state/v4-history-repeat.test.ts`
  renders `LoggedSetTable` and reads its rows with the identical rule, asserting
  `['2', '30 lb', '10 reps', 'Effort: about right']` (and `RPE 8` / `–not logged` for the others).
- Results: TASK-019 spec offline under the lock — 4 passed, 3 skipped (live cases; no credentials, so
  the edited live assertion itself was not executed); TASK-018 spec — 2 passed; `npm test` — exit 0,
  303 files passed, 1 skipped, 6979 tests passed, 37 skipped; `npx tsc --noEmit` — exit 0; `npm run
  lint` — exit 0 (172 warnings, none in the edited files).

## Open assumptions and items for the controller/owner

1. [inferred] "Explicit compatible changed version" = the athlete-tapped section regeneration of the
   section holding the distance work (see Design). Eric to confirm; if he wants a per-movement
   reps-or-time conversion instead, it needs a source for the new target (metres are never seconds).
2. A legacy `absolute` load is shown in the profile's current unit (as Review and `/workout` already
   do); if the athlete changed units since, the number's unit would be today's. The prescription row
   stores no unit, so nothing better is recorded.
3. The `conditioning_history` RPC returns neither ranges nor recorded loads, so an unranged current
   piece could still be compared with an earlier *ranged* attempt of otherwise identical work. Not
   reachable today (ranges ship switched off, no producer); a follow-up producer should add the range
   to that RPC (a migration) before ranges are switched on.
4. A changed version started from a favorite is still recorded as an attempt at that favorite
   (`times_completed` counts it); its score is never compared with the original's.
5. A swapped replacement of an accepted-target slot states no load until its own prepared target
   exists (it loses the composed RIR, which a restored favorite no longer holds).

## Next action

Controller: run the brief's commands with the backend credentials (the spec then runs live against
the disposable backend), then the independent review.
