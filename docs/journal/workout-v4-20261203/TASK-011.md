# TASK-011 — Advisory load policy engine (#775)

Body `clear-workout-v4-20261203`, attempt 1, base `3fbef1cf`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-011 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-012, AC-V4-012-01 … 07 (foundation provider for JOURNEY-007 and JOURNEY-012): one code-owned,
pure, versioned advisory load decision engine over TASK-008's confirmed observation evidence,
producing TASK-002's `advisoryDecisionSchema` decision. Editing surface: a new policy module and its
test only.

## Changes

- `src/state/v4-advisory-policy.ts` (new, pure, React-free, no fetch/clock/randomness):
  - `ADVISORY_POLICY_VERSION = 'v4-advisory-load.1'` and `ADVISORY_POLICY` (the owner defaults:
    3 upper-target dates, 56-day window, newest within 14 days; latest 3 at the prescribed load,
    2 qualifying). `isCurrentAdvisoryDecision(decision)` tells a stored decision from another
    version.
  - `ComparableContext` (exercise, equipment, role = section type, format family, weight unit, rep
    band fixed/range) and `advisoryContextKey` — the key TASK-012 can use as
    `training_contexts.context_key` and that every decision records as `evidence.context_key`.
  - `contextExclusions` / `AdvisoryExclusion`: TASK-008's exclusion names plus `power_pattern`,
    `assisted_load`, `top_back_off`, `conditioning_range`, `unreadable_load`, `unreadable_target`,
    `mixed_units`.
  - `ADVISORY_EQUIPMENT_STEPS` (configured steps per equipment and unit with per-hand meaning),
    `equipmentStepsFor`, `nextStepAbove`, `nextStepBelow`. Overridable per call (`steps`).
  - `evaluateAdvisoryPolicy(input)` → `AdvisoryOutcome`: kind, suggested `LoadAmount`, named
    `reason`, band, `guidance: 'editable'`, and the separate meanings `reference` (the demonstrated
    successful load the decision rests on), `priorSuccessful` (heaviest success, dated), `lastActual` (newest attempt,
    unknowns kept), `capacityEstimate` (the `load_anchors` estimate carried through, never read),
    plus `gap`, `increaseValidThrough`, `attemptsRead`, `observations` (identity input).
  - `advisoryDecisionOf(outcome, { digest, sourceRevision })` and async
    `decideAdvisoryLoad(input)` → TASK-002 `AdvisoryDecision` (`rule_version`, `kind`, `suggested`,
    `evidence: { context_key, source_revision, digest }`), validated by `advisoryDecisionSchema`;
    the digest is TASK-002's `evidenceDigest` over the observations read.
  - `advisoryAttempts(evidence: ObservationEvidence, { movementPatternOf? })` (TASK-008 adapter:
    attempts or exclusions with reasons; reads only reps, load, Effort, set number and revision) and
    `advisoryContexts(attempts)` (grouping by key).
- `src/state/v4-advisory-policy.test.ts` (new) — the task check.

No Review, generation, `load_anchors`, `anchors.ts`, `progression.ts`, README or PROJECT_MAP edits
(editing surface). No existing test changed or deleted: nothing for UAT on look or wording.

## Rules as implemented, with the readings I chose (for review)

Each line marked [inferred] is my reading where the approved text leaves a detail open.

1. **Scope.** Comparable = same movement, equipment, role (section type), format (standard or
   superset only), weight unit and rep band. Set count is not part of the context [inferred]: a
   2×8–12 and a 3×8–12 compare; each attempt's completeness is judged against its own prescribed
   set count. Loads in another unit are another context; nothing is converted.
2. **Increase** (AC-01). Three complete upper-target attempts at the demonstrated reference on three
   distinct dates; every one within 56 days of the evaluation date, inclusive [inferred: a lookback
   from the evaluation date, the stricter of the two readings of "within eight weeks"]; the newest
   within 14 days, inclusive. Blocked by any comparable attempt dated on/after the oldest of the three
   (complete or not, any load) with a measured intended set below the band minimum or any supplied
   too-hard Effort [inferred: "intervening" includes misses after the three]. Upper target = every
   intended set at or above the band's top (fixed: the target); more reps never widen the band.
   Missing Effort neither blocks nor enables. Extra sets past the prescribed count are not read.
3. **Demonstrated reference / hold** (revised in repair round 1). Only a complete, fully measured,
   successful single-load attempt can be the reference or a held/suggested load. It is replayed oldest
   to newest: a heavier success raises it, the same load refreshes its date, a lighter success without
   a gap leaves it (review reading S1); the first success after a gap of more than 14 days between
   comparable attempts reassesses it, lower or higher ("return actuals reassess it"); a qualifying
   decrease resets it to the heaviest success below the failed load, or to nothing until a lighter
   load is demonstrated. Failed, unmeasured, mixed or unperformed loads never set it. With no
   successful attempt the decision is `none` (`no_successful_load`). An ordinary miss holds the
   reference (never lowers). The heaviest success stays `priorSuccessful`, dated.
4. **Recognized higher actual** (AC-02). A successful attempt that raises the reference — above the
   previous reference, or with none yet, above its own accepted target [inferred] — is recognized at
   once, while it is the newest complete attempt. A first-ever success with no target is a hold.
   Unknown, absent or mixed sets never qualify; prescribed/suggested loads are never evidence.
5. **Decrease** (AC-03). Among the latest three complete attempts at the latest complete attempt's
   prescribed load, at least two (the latest included) have more than half of the intended sets
   below the band minimum with too-hard on each of those sets. "Prescribed load" = the accepted
   absolute target (a recommendation's accepted load in its own unit; a legacy absolute target read in
   the sets' stamped unit), else the attempt's performed single load [inferred]. A failing set must be
   performed at or below that load [inferred: a self-chosen heavier failure says nothing about the
   prescribed load]. Two of two qualifies when only two exist [inferred]. Target (revised in repair
   round 1): below the lightest load any qualifying failing set was performed at — the heaviest
   successful load below it (no date window, per BRIEF "no additional unreviewed date-window
   guard"), else the next lower configured step below it; with neither, kind `none` and no number
   [inferred: `hold` would repeat a load the evidence says is too heavy].
6. **Steps** (AC-04). `ADVISORY_EQUIPMENT_STEPS` restates OVR-01 §"Data needed"
   `equipment_increments` (barbell 5 lb / 2.5 kg total; dumbbells 5 lb / 2 kg per hand; kettlebells
   the listed bells, per hand; cable, leg press, leg curl/extension, hack squat 10 lb / 5 kg total).
   No entry for `assisted_pullup_dip` (excluded) and no fallback increment: unknown equipment or
   unit → no next load (hold the reference, `per_hand: null`). Next step = the lightest available
   load strictly above; no percentage, no rounding to a rack. Per-hand true for dumbbells and
   kettlebells follows OVR-01's "per hand" [inferred while TASK-036's LOAD-PER-HAND stays open].
7. **Gaps and Recovery** (AC-05). No decay or discard for age; dated prior performance is kept.
   An increase needs fresh evidence by rule 2. An explicit Recovery request (`recovery: true`)
   turns a supported increase into a hold at the reference and invents no Recovery number
   [inferred: the stored background decision is computed without a request; a Recovery request
   applies at generation time]. Recovery and deload sessions' sets are TASK-008 exclusions, so they
   neither count nor lower anything.
8. **Exclusions** (AC-06). Power: `skill_power` role (TASK-008) or catalog pattern `power` when
   the caller passes `movementPatternOf` [inferred: TASK-008's evidence carries no session focus or
   pattern]. Top/back-off: any rep scheme other than `fixed`, sequence targets, and mixed loads within
   one prescription. Conditioning: circuit/EMOM/AMRAP/For Time/ladder formats, conditioning
   sections, conditioning load ranges. Cap misses and block results are never read.
9. **Identity** (AC-07). `observations` = the intended working sets of every comparable attempt
   read (ids + `mutation_revision`); a correction moves the digest, a replay or reorder does not.
   `source_revision` is the caller's prepared-context revision (TASK-012's), optional.

## Tests

`src/state/v4-advisory-policy.test.ts` — 65 offline cases, grouped AC-V4-012-01 … 07. Most build
attempts directly; the TASK-008 cases build `session_as_performed` payloads parsed with
`performedEvidenceSchema` and go through `observationEvidence` → `advisoryAttempts` (exclusions,
cap misses, mood/notes/RPE, deload/Recovery, end-to-end decisions per context). Also: decisions of
all five kinds parse with `advisoryDecisionSchema` and embed in `movementContextPayloadSchema`,
`compactTrainingContextSchema` and an accepted-suggestion `loadRecommendationSchema`; the default
steps match OVR-01's `EQUIPMENT_INCREMENTS` / `KETTLEBELL_LADDER`; a source scan holds the module to
no clock/randomness and no `anchors`/`progression`/`load-suggestions` import or e1RM arithmetic.

### Mutation checks (each restored; module confirmed identical with `cmp`)

40 mutations, all killed: 3→2 dates (5 failed), 56→70 window (1), 14→21 recency (2), interruption
check removed (3), too-hard not blocking (2), same-day dates double-counted (1), upper target = band
minimum (2), mixed loads as single (1), absent sets ignored (5), decrease needs 1 (3), failing = any
set (1), failing ignores Effort (2), failing ignores load (1), no lower-actual preference (1),
recognition disabled (6), Recovery ignored (1), per-hand dropped (12), universal 5 fallback (4), 10%
step (6), decay on gap (4), revision out of identity (1), other contexts read (1), future evidence
read (1), top/back-off kept (1), assisted kept (1), Power pattern kept (1), conditioning range kept
(1), TASK-008 exclusions ignored (2), latest-three bound removed (1), current = newest success (4),
out-of-scope still decided (1), conditioning formats allowed (1), unperformed prescribed load filling
the working load (4), latest need not fail (1), no previous-working-load comparison (1), gap flag off
(2), heaviest success = newest success (2), capacity estimate dropped (1), wrong rule version (1),
decrease-without-step held instead of none (1). One first-round "mutation" was a no-op (it added an
unused line) and survived trivially; it was replaced by the real one above.

## Failures and corrections

- First test run: red as intended (module missing).
- `tsc --noEmit` failed once: the shared outcome fields widened `policyVersion` to `string`;
  annotated them with `Pick<AdvisoryOutcome, …>`. Vitest does not typecheck, so this only showed in
  `tsc`.
- `readAttempt` first narrowed the set count through a boolean, which TypeScript does not follow;
  the count is now 0 when unstated.
- Two contrived test cases from the first draft were rewritten before the first run (a decision
  built from a precomputed digest; a unit case with a meaningless expression).

## Verification (exact)

- `npm ci` — exit 0.
- `npx vitest run src/state/v4-advisory-policy.test.ts --passWithNoTests=false` — 1 file, 65 passed,
  0 skipped.
- `npx tsc --noEmit` — exit 0.
- `npm run lint` — exit 0 (175 warnings, 0 errors; none in the changed files).
- `npm run lint:ds` — exit 0.
- `npm run build` — exit 0.
- `npm run gen:types -- --check` — exit 0, "src/data/database.types.ts is current".
- `npm test` — exit 0: 291 files, 6788 passed, 18 skipped (TASK-002's 10 and TASK-008's 8 backend
  cases; no backend credentials in this worktree).

## Open assumptions and carry-overs

- The [inferred] readings above, especially 5 (two of two qualifies; failing sets at or below the
  prescribed load; `none` when no lower load is known) and 6 (per-hand meaning from OVR-01 while
  LOAD-PER-HAND is open; recorded by the review as an owner/UAT note) — for Eric's UAT. Reading 3's
  S1 case was settled in repair round 1 as the review recommended.
- To TASK-012: use `advisoryAttempts` → `advisoryContexts` → `decideAdvisoryLoad` per context, store
  the `decision` and use `advisoryContextKey` as `context_key`; pass the record's `source_revision`.
  Recompute when `isCurrentAdvisoryDecision` is false. Pass `movementPatternOf` from the catalog so
  Power movements are excluded wherever they sit.
- To TASK-013 (generation lookup): an `increase` is valid through `increaseValidThrough`; after it,
  or for a pending/failed record, fall back to the demonstrated reference (`hold`) or ordinary
  defaults, never a new increase. The reference is always a successful demonstrated load. For an explicit Recovery request, turn an `increase` into a hold at the reference
  (the engine does this with `recovery: true`).
- Unreachable per-Goal branches in `progression.ts` (TASK-005's note) are untouched: outside this
  task's editing surface. `src/state/README.md` has no entry for the new module for the same reason.

## Repair round 1 (2026-12-07)

Review `reviews/TASK-011-a1-8a71a49a1a3c.json` rejected AC-V4-012-02 and AC-V4-012-03 (AC-01, 04,
05, 06, 07 met).

- **AC-02 cause:** the reference and the held load were the newest complete single-load attempt,
  successful or not, so a failed heavier choice became the next suggestion labelled `hold` (probes
  S2b: 120 × 3,3,3 all too hard → 120; M2: accepted and failed again → still 120; S2: chose 105 and
  missed → 105, bypassing the three-date gate). **Fix:** `demonstratedReference` replays the
  attempts and only a successful single-load attempt can set the reference (rule 3 above); a hold
  suggests it; with no success the decision is `none`; recognition is a success that raises the
  reference while it is the newest complete attempt.
- **AC-03 cause:** the decrease target was derived from the prescribed load only, so it could be a
  load just failed too-hard (M1: 100/95/95 × 4/3/3 all too hard twice → 95; S4: 95 performed vs 100
  prescribed, failing twice → 95). **Fix:** each read records its lightest failed load
  (`lowestFailedLoad`); `decreaseAt` returns the lightest across the qualifying failing attempts and
  the target is the heaviest success strictly below it, else the next configured step below it.
- **S1 reading (review recommendation, AC-05):** one lighter, athlete-chosen success without a gap no
  longer lowers the held reference (90 is not held over a demonstrated and prescribed 100); a
  qualifying decrease or a post-gap success are the only ways down. After a decrease, a success at
  the lower load becomes the reference (no return to the failed load); choosing and making the old
  load again is recognized at once.
- Reasons: `hold_working_load` renamed `hold_reference`; `no_successful_load` added. No other
  behaviour changed; `per_hand` defaults and the `movementPatternOf` dependency unchanged (recorded
  as owner/UAT notes by the review).

Tests (all in `src/state/v4-advisory-policy.test.ts`; written first, 10 failed before the fix):
- Rewritten to assert the criterion (they asserted the rejected behaviour): "is stopped by a failed
  self-chosen heavier attempt, which never becomes the reference" (was "increases from the current
  working load only", expected reference 110 → now 100) and "does not recognize a higher load whose
  reps fell below the band, nor suggest it" (expected 30 → now 25). Two decrease-rule cases ("misses
  without a too-hard Effort", "minority of failing sets") gained a prior success so their hold has a
  demonstrated load. One case's expected reason renamed (`hold_reference`).
- New: S2 (chose 105 and missed → 100), S2b (120 failed too hard → 100), M2 (accepted 120 and failed
  again → 100, never 120), no successful attempt → `none`, M1 (→ 90; with a supported 85 → 85), S4
  (→ 90), demonstrated lower load after a decrease is held (95, not 100) and re-making 100 is
  recognized, S1 (lighter 90 without a gap → hold 100), and a recognized load stays the reference
  while a later missed attempt at it is labelled `hold`.

Mutation checks on the repaired module (restored; `cmp` identical): 41, all killed — 8 aimed at the
repair (unsuccessful attempt sets the reference: 7 failed; lighter success lowers it without a gap:
1; no post-gap reassessment: 2; no reset after a past decrease: 1; decrease target from the
prescribed load: 2; lightest failed load taken as heaviest: 1; recognized while not newest: 1;
`no_successful_load` reason dropped: 1) and 33 earlier rules rechecked.

Verification on the repaired tree (exact):
- `npx vitest run src/state/v4-advisory-policy.test.ts --passWithNoTests=false` — 74 passed, 0 skipped.
- `npx tsc --noEmit` — exit 0.
- `npm run lint` — exit 0 (175 warnings, 0 errors; none in the changed files).
- `npm run lint:ds` — exit 0. `npm run build` — exit 0.
- `npm run gen:types -- --check` — exit 0, "src/data/database.types.ts is current".
- `npm test` — exit 0: 291 files, 6797 passed, 18 skipped (TASK-002's 10 and TASK-008's 8 backend
  cases; no credentials here).

## Next action

Controller: rerun the brief's commands and the independent review on the repaired commit.
