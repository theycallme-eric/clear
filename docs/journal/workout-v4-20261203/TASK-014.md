# TASK-014 — Suggested target → accepted snapshot → stable Workout/History target (#778, UI-D04)

Body `clear-workout-v4-20261203`, attempt 1, base `bd0233e3`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-014 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-014, AC-V4-014-01 … 05; completion owner of JOURNEY-007 (ENTRY-011/012/013). Owner of the
Review/Workout/acceptance surface S3 (after TASK-017, before TASK-015). Gallery clear-workout-v4 @
`dbaacf3`, UI-D04 (`/gallery/workout-v4?state=targets&view=proposed`, supported and no-guidance):

- Review and `/workout` show the prepared decision in the existing `MovementIdentity` load slot
  (`3 × 8–12 reps · 25 lb per hand`), no number when unsupported;
- Start persists the displayed suggestion, or the athlete's existing explicit override, as the
  accepted target with provenance (TASK-002's `load_recommendation`), even with no override;
- Start, reload, resume and `/history/:id` read that saved target; a later context refresh never
  rewrites it; a logged set at another weight is that set's own single actual;
- the anchor-only Review path (`reviewLoadSuggestions` in `src/state/load-suggestions.ts`) no longer
  computes a separate baseline: Review, generation and the training record read the same versioned
  prepared decision.

RUNNING-SUMMARY carry-over handled: "To TASK-014 (from TASK-013): Review must read prepared records
itself through `preparedMovementGuidance`" — done (`preparedTargets`). No migration (migration 31's
`load_recommendation` column and `persist_session` already store it).

## Design

### The read (Review)

- `src/data/training-contexts.ts` (new): one `GET training_contexts?user_id=eq.<me>&kind=eq.movement`
  ordered `updated_at.desc,context_key`, `limit=500` (`PREPARED_TARGETS_ROW_LIMIT`), as the caller
  (RLS), reads retried like every other read (`read-retry.ts`). Mounted as
  `WorkoutClients.trainingContexts`; `unconfiguredWorkoutClients` refuses it; the test double answers
  `contextRows`.
- `src/state/training-context-queries.ts` (new): `useTrainingContextsQuery`, key
  `training-contexts:<user>`. One read per user (a swap or a section regeneration reads nothing
  again). `/workout`'s Finish resets the key (the completion refreshed the records in its own saving
  call), so the next Review reads them afresh.
- Review no longer reads `load_anchors` or `anchor_evidence`. While the read is loading or failed,
  the existing `LoadSuggestionsStatus` says so inline; the briefing renders and Start works.

### The one reading (`src/state/v4-accepted-target.ts`, new, pure)

- `targetContext(section, block, prescription, unit)`: the comparable context TASK-011's engine
  would decide the prescription in — movement, equipment, role = section type, format = the block's
  structure (a fixed rep scheme is never a ladder), unit = the profile's, rep band (fixed or range,
  reps modality). Null outside the engine's scope: a non-fixed rep scheme, a sequence, a timed set,
  a load range, or `contextExclusions` (preparation, recovery, conditioning formats/section, Power,
  assisted load).
- `preparedTargets({ acceptance, contexts, weightUnit })`: for each prescription, the record whose
  `context_key` is `advisoryContextKey(context)` (exercise and equipment must match too), read through
  `preparedMovementGuidance(row, acceptance.date, { recovery })` — the composition's own day and
  Recovery request, as generation reads it. `decision` → its suggested load; `reference` (failed
  refresh, older policy, lapsed or Recovery-withheld increase) → the demonstrated load; `defaults`
  (no record, pending, invalidated, unreadable, `none`) → no entry. Profile unit unknown → no
  targets (a unit is never guessed); a load in another unit than the profile's is not shown.
- `acceptTargets(acceptance, targets, overrides)`: what Review shows and Start persists. A target's
  prescription becomes `load_type 'absolute'`, `load_value` = accepted load, and
  `load_recommendation = { version: 1, decision, accepted }` — `accepted` is the suggestion exactly
  (`source: 'suggestion'`) or the explicit override (`source: 'override'`, the suggestion's unit
  and per-hand meaning). `decision` is the stored decision shown; for a held reference it is a `hold`
  of the shown load under the new `PREPARED_GUIDANCE_VERSION` (`v4-prepared-guidance.1`,
  `v4-prepared-versions.ts`), identified by the record's `context_key`, `source_revision`, digest —
  the provenance says the fallback's reading gave it, not the engine. A target read for another
  movement (slot swapped since) is not applied. Idempotent.
- `targetLoadText(load)` → `25 lb per hand` / `95 lb`; `acceptedTargetLoad` / `acceptedTargetText` /
  `acceptedTargetPrefill` read the accepted target back from a row (provenance only; legacy rows
  read as before).

### The surfaces

- Review (`src/app/Review.tsx`): `accepted = acceptTargets(composition, targets, overrides)`;
  `reviewBriefing(accepted, …)` and Start's `accept(userId, accepted)` use the same object, so the
  row shows exactly what is saved. `review.ts`'s row load reads `acceptedTargetText(…) ?? loadText(…)`
  into `MovementIdentity`'s load slot.
- The existing override stays reachable through the existing quiet `TextAction` under the movement
  (`src/ui/load-suggestion.tsx`), now reading `Suggested` (WeightPlate) or `Your weight` (Pencil),
  its accessible name carrying the load (`Suggested 25 lb per hand`,
  `Your weight 30 lb per hand · suggested 25 lb per hand`). It shows only for a supported target.
  Its dialog (`Your weight · <movement>`) states the suggestion and the one optional field
  (`Your weight (lb per hand)`) with Close / Use the suggestion / Use this weight. The anchor-only
  content (confidence, session count, delta, last session's sets, the rule paragraph) is gone.
- `/workout`: `set-logger.tsx` (standard/superset) and `circuit-block.tsx` read
  `acceptedTargetText(prescription) ?? loadText(…)`. The next entry's starting weight is the last
  set performed, else the accepted target (`entryPrefill`), else blank — an editable value, recorded
  only by Log set. `LoggedSetList`/`SetMeasureFields` exports, the save confirmation, rest timer,
  Skip rest, Close log and the durable queue are unchanged.
- `/history/:id`: `ExerciseDetailView.target` (optional) = `acceptedTargetText(row)`, drawn in the
  same `MovementIdentity` load slot; the logged set table is unchanged. Legacy sessions show no
  target, as before.
- `src/state/load-suggestions.ts`: only `prescriptionSiteKey`, `LoadOverride(s)`, `NO_OVERRIDES`,
  `parseOverride` and the words remain. `reviewLoadSuggestions`, `applyLoadOverrides`, the anchor
  arithmetic wrapper, the "why this number" readings and TASK-037's rep advance are removed (V4
  preserves the rep band: BRIEF "do not expand 8–12 into 10–14 just to display progress").

## Changes

- New: `src/state/v4-accepted-target.ts`, `src/data/training-contexts.ts`,
  `src/state/training-context-queries.ts`, `src/test/v4-target-fixtures.ts`,
  `src/state/v4-accepted-target.test.ts`, `e2e/v4/task-014-targets.spec.ts`.
- Product: `src/state/load-suggestions.ts` (rewritten small), `src/state/v4-prepared-versions.ts`
  (`PREPARED_GUIDANCE_VERSION`), `src/state/review.ts`, `src/state/session-detail.ts`,
  `src/state/refinement-load-guidance.ts` (TASK-036 source registry: `target.suggestion` →
  `preparedTargets`, new `target.accepted` → `acceptedTargetText`), `src/data/workout.ts`,
  `src/app/Review.tsx`, `src/app/Workout.tsx` (Finish invalidation), `src/ui/load-suggestion.tsx`,
  `src/ui/review-exercise-row.tsx`, `src/ui/set-logger.tsx`, `src/ui/circuit-block.tsx`,
  `src/ui/session-detail.tsx`, `src/dev/gallery-registry.tsx` (specimens of the reworked action and
  dialog).
- Test support: `src/test/session-double.ts` (stores `load_recommendation`/`load_range` as sent,
  holds the matches-target CHECK), `src/test/workout-double.ts` (`contextRows`, `trainingContexts`),
  `src/test/format-badges-fixture.ts` (`circuitContexts`), `e2e/support/v4-offline-generation.ts`
  (synthetic: `contexts` answered to the `training_contexts` read; `mutate_set_observation`
  transcribed into the store, replays answered as replays).
- Docs: `docs/specs/V4_ADDITIVE_CONTRACTS.md` (§4 producer, §9), `docs/specs/LOAD_GUIDANCE_CONTRACT.md`
  (§2 sources, per-hand note, §4 V4 note), `docs/design/library/COMPONENTS.md` (only the three
  `LoadSuggestion*` rows, as `node scripts/gallery-index.mjs` generates them — see Notes),
  `PROJECT_MAP.md` (data flow), `src/state/README.md`, `src/data/README.md`.
- Evidence: `evidence/refinement/task-003/results/check-01.json` regenerated with
  `node scripts/refinement/run-required-check.mjs --task TASK-003 --check check-01 -- npx vitest run
  src/ui/block-panel.test.tsx --passWithNoTests=false` (PASSED, 12/12) after its target changed;
  TASK-036's `refinement-load-guidance.test.ts` requires that receipt current.
- No migration, no SQL, no edge function, no prompt change, no new CSS or token.

## Tests

- `src/state/v4-accepted-target.test.ts` (new, the brief's first check, 15 cases): the composition
  generated through the shipped pipeline (composition lane, recorded reply) and saved through the
  transcribed session functions.
  - AC-01: the row's record read by its own context key → `3 × 8–12 reps` · `25 lb per hand`; the
    press (no record) and the pending anchor show no weight; no number for no record, pending,
    invalidated, `none`, unreadable, failed without a reference, a record for another movement, an
    unknown profile unit or a kg athlete; nothing for a pyramid, timed set, sequence, load range,
    circuit or another rep band; a lapsed increase holds the reference under
    `v4-prepared-guidance.1`, a current increase suggests 30, Recovery holds 25, a failed refresh
    holds the reference.
  - AC-02: the suggestion accepted with no override (absolute 25, exact provenance), schema-valid,
    idempotent; the override accepted with `source: 'override'` and the shown decision; a swapped
    slot not applied; saved → reload/resume read `25 lb per hand` from the row while a later record
    (increase to 30) would suggest 30.
  - AC-03: prefill 25 lb for the target, blank for the press and anchor and for a legacy absolute
    row; a 30 lb set logged on the saved session → the row keeps 25 lb per hand and one set row
    (30 lb); History's view shows target `25 lb per hand` and set `30 lb`; TASK-008 → TASK-011's
    `advisoryAttempts` read the accepted 25 lb as the prescribed load and 30 lb as the one set's
    load.
  - AC-05: Review's decision equals generation's compact-context decision for the same record and
    day, `movementGuidanceLines` says `hold`, and a lapsed increase is a held reference for both;
    persisted with no override; source scan (no anchors/evidence/progression on Review; the shared
    fallback and context key used); one formatter.
- `e2e/v4/task-014-targets.spec.ts` (new, the brief's second check, 2 cases; live against the
  disposable backend when configured, else synthetic):
  - ENTRY-011/013 phone-390: Review row `3 × 8–12 reps` · `25 lb per hand` and one `Suggested`
    action, no weight on the press/anchor, no Last/date/progress text, no field; Start saves absolute
    25 with the exact provenance (press unchanged); `/workout` shows the same; Rest → `Close log`
    focused, weight starts at 25, 30 lb × 10 About right → `Set 1 logged`, `Set 1 · 10 reps · 30
    lb`, Effort, Saved, rest beside it, no next form; reduced motion honoured in the dialog; Skip
    rest closes and returns focus; set 2's form opens only from Rest and Close log collapses it;
    exactly one set write (30 lb, 10, about_right); saved row still 25 with the same provenance and
    one set; a later refresh (record → increase 30), reload and Home's Resume keep `25 lb per hand`;
    Finish; `/history/:id` shows `25 lb per hand` in the row and `30 lb` only in the set table.
  - ENTRY-012 phone-320: no record → no weight and no action anywhere; Start saves the composed
    prescriptions with no provenance; the press's Log set focuses `Close log`, weight blank, reduced
    motion honoured; a refused write (503 once) → `Set 1 · 9 reps · 20 lb`, `On this device only`,
    never `Saved`; the existing retry (online) → Saved; Close log returns focus; saved set
    `20 lb × 9 too_hard`; reload keeps it and the row states no weight.

### Older tests updated or replaced (for Eric's UAT)

None skipped. Each rewritten case asserted the anchor-only Review path or behaviour this task's
approved criteria replace; each now asserts the V4 behaviour.

- `src/app/Review.test.tsx` — the describe "the suggested load, its confidence, and why" (11 cases)
  replaced by "the prepared target in the movement row (V4 TASK-014)" (10 cases): target in the row,
  the action's placement, no number unsupported, no target for no/pending record, the override
  dialog, the override accepted with provenance (anchors still never recomputed), the suggestion
  accepted with no override and the rep target kept, loading/error/retry of the new read. **Flag
  (behaviour):** "accepts exactly the composed workout when nothing was overridden" and "shows an
  existing rep increase before Start" asserted behaviour AC-V4-014-05 and the BRIEF's rep-band rule
  reverse. The swap case "does not carry the previous movement's manual load override into a swap"
  now starts from a prepared record (assertions unchanged).
- `src/ui/load-suggestion.test.tsx` — rewritten for the reworked action and dialog (confidence,
  session count, last-session list and rule paragraph cases removed with that content). **Look/
  wording.**
- `src/state/progression.test.ts` — "the next persisted prescription (REQ-016)" became "the anchor
  arithmetic with absent effort (REQ-016)": the two arithmetic cases call `suggestLoad` directly
  with the same inputs (same numbers); the case "persists no suggested number as a load the athlete
  did not choose" is removed (**flag, behaviour**: AC-V4-014-05 reverses it; covered by
  `v4-accepted-target.test.ts`).
- `src/test/generation-weight-fill.test.ts` — TASK-037's "existing rep progression reaches the next
  prescription" (9 cases: +1/+2 rep advance through accept and reload) replaced by "the rep target
  an accepted suggestion leaves as composed (V4 TASK-014)" (3 cases, same persistence round trip).
  **Flag (behaviour):** V4 removes the anchor rule's rep advance on Review.
- `src/data/v4-program-resolution.test.ts` (TASK-005) — "Review’s suggestions read the program, not a
  Goal" now over a prepared increase (legacy Goals identical, Recovery differs).
- `src/data/v4-intensity-separation.test.ts` (TASK-007) — Review's suggestions/acceptance identical at
  every intensity, now over prepared records; `v4-accepted-target.ts` added to the no-intensity scan.
- `src/state/refinement-load-guidance.test.ts` (TASK-036) — AC-R036-02 case rewritten: the circuit
  still has no Review weight change; **flag (behaviour, UAT):** EMOM, AMRAP and For Time no longer
  have one either (no prepared decision exists for conditioning formats). Source registry updated.
- `src/ui/block-panel.test.tsx` (TASK-003, same required case name) — AC-R003-04 over prepared
  records: the standard lift's target offers the override; the circuit has no target, action or
  field and shows its own load. The circuit's "Why this number" explanation is gone with the anchor
  path. Receipt regenerated (above).
- `src/ui/movement-list.test.tsx` (TASK-001) — AC-R001-01's "retains history data" now uses a
  prepared record holding the prescribed 100 kg; Start persists 100 kg absolute (now with
  provenance).
- `src/state/v4-contracts.test.ts` (TASK-002) — the producer guard names the third producer
  (`v4-accepted-target.ts` composes `load_recommendation`); the other files stay free of it.
- Not run here (not this task's checks; their receipts/specs read the old anchor path):
  `e2e/refinement/task-003.spec.ts` (TASK-003 check-02: "the verified circuit explains its
  suggestion" — the circuit no longer has one), and older refinement e2e specs that open the
  suggestion dialog. Their committed receipts (TASK-001, TASK-112, TASK-119, TASK-110) cover test
  files this task edited and are now stale; no `npm test` case verifies them (only TASK-003
  check-01, regenerated).

## Failures and corrections

- First lane try: `bicep-curls` is not in the Home-gym accessory candidates → fixture uses
  `three-point-row` (a one-arm dumbbell row, the gallery's own example movement).
- `formatFamilyOf` import from `v4-observation-evidence.ts` would close an import cycle
  (session-detail → accepted-target → observation-evidence → session-detail); the format family is
  the block's structure for a fixed rep scheme, so it is read directly.
- The transcribed session functions keep no `is_deload`; the evidence case states the session's own
  value beside the raw `session_as_performed` answer.
- Full `npm test` first run: 2 failures, both older tests on the removed anchor path
  (`block-panel.test.tsx` AC-R003-04, `movement-list.test.tsx` AC-R001-01) → rewritten as listed;
  TASK-036's receipt check then failed (stale TASK-003 receipt) → receipt regenerated.
- Lint: 4 unused-variable errors in a fixture helper → rewritten; `targetSummary` made private.
- The e2e Review screenshot was first taken mid-materialize/below the fold → the capture now
  centres the row and waits for running animations to end.
- `COMPONENTS.md` was already stale at base (other entries never regenerated); regenerating it would
  rewrite ~30 unrelated rows, so only this task's three rows were applied, exactly as generated.

## Verification (exact)

Candidate commit `62f4c803` (code and tests; this note is committed after it). No backend
credentials in this worktree: the e2e ran in its synthetic mode and the 37 skipped vitest cases are
the earlier tasks' backend cases — **neither is proof of the backend half**.

- `npm ci`: exit 0.
- `npx vitest run src/state/v4-accepted-target.test.ts --passWithNoTests=false`: 1 file, 15 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-014-targets.spec.ts
  --project=mobile`: 2 passed (synthetic mode; screenshots attached for Review/Workout/dialog/History
  at 390 and 320 and inspected).
- `npm run build`: exit 0. `npm run lint:ds`: exit 0. `npm run lint`: exit 0, 0 errors, 172 warnings
  (base 175; no new warning in a changed file). `npx tsc --noEmit`: exit 0.
  `npm run gen:types -- --check`: "src/data/database.types.ts is current".
- `npm test`: exit 0, 302 files (301 passed, 1 skipped), 6915 passed, 37 skipped.
- `node scripts/refinement/run-required-check.mjs --task TASK-003 --check check-01 -- npx vitest run
  src/ui/block-panel.test.tsx --passWithNoTests=false`: PASSED, 12/12 (receipt rewritten).

### Mutation checks (each restored; `cmp` identical)

- `acceptTargets` persists nothing without an override → 6 failed.
- Recovery ignored in `preparedTargets` → 2 failed.
- Held reference recorded under the engine's version → 1 failed.
- Non-fixed rep scheme not excluded → 1 failed.
- No "per hand" in `targetLoadText` → 5 failed.
- Review row reads `loadText` only (no accepted target) → 2 failed (unit).
- Review renders the briefing from the composition, not the accepted acceptance → 3 failed
  (`Review.test.tsx`).
- Start persists the composition, not the accepted acceptance → 2 failed (`Review.test.tsx`).
- The first set's weight not started at the accepted target → the e2e ENTRY-011 case failed at
  `toHaveValue('25')`.
- Equivalent mutant (survived, as expected): dropping the `weightUnit === null` guard — the context
  key carries the unit, so an unknown unit still matches no record.

During the mutation runs a backup collided on the case-insensitive filesystem (`review.orig` /
`Review.orig`) and overwrote `src/state/review.ts`; it was restored from `HEAD` and this task's three
edits reapplied before the candidate commit, and every check above ran after that.

## Open assumptions (for review / Eric)

- **"No number when unsupported" = no suggested weight [inferred].** A no-guidance row keeps the
  composed prescription's own non-weight guidance (`2 RIR`, `Match last session`, `Bodyweight`), as
  before; it shows no weight and no action. The gallery's no-guidance sample shows nothing in the
  slot — Eric to confirm whether the composed RIR should also be hidden.
- **The override stays where it was**, as the quiet action under the movement, now `Suggested` /
  `Your weight` with the load in its accessible name, and only for a supported target. A movement
  with no guidance offers no override (it had none before unless it had an anchor). Dialog title
  `Your weight · <movement>` (was "Why this number · …"); field `Your weight (lb per hand)`;
  helper "Changes this session only. Suggestions move from the sets you log, not from this number."
  (was "… Your load anchor is unchanged …"). Wording for UAT.
- **Per hand** follows the decision's `per_hand` (TASK-011's configured steps: dumbbells and
  kettlebells per hand while TASK-036's LOAD-PER-HAND is open), as AC-01's own example shows.
- **Held reference provenance**: recorded as a `hold` under `v4-prepared-guidance.1` [inferred]
  rather than the engine's version, since the engine did not make that hold.
- **First set's weight starts at the accepted target** (the gallery's behaviour and the contrast
  in AC-03's "with no guidance … starts blank"); the second set starts at the last set performed
  (existing rule). Nothing is recorded until Log set.
- **Unit**: only the profile's unit's contexts apply; while the profile is unread no target shows
  (and Start then accepts none).
- **No `accepted: null` document** is written for a movement without a supported target.
- **Conditioning formats** (EMOM/AMRAP/For Time) lost their anchor-based Review suggestion and
  override; ranges stay TASK-015's (owner decision 4: switched off).
- **Read bound**: one read of at most 500 movement records per user; past that, the oldest
  contexts show no number (never a wrong one).
- The e2e's backend half (insert/update of `training_contexts` as the athlete, real
  `persist_session`, `mutate_set_observation`, `complete_session_with_context`, `session_as_performed`)
  was not run here (no credentials); the controller's run is the proof.

## Repair round 1 (2026-12-07, test and harness only)

Verify `logs/TASK-014-a1-r0-de23cccf-…-verify.log`, run against the hosted backend: ENTRY-012 (320)
passed; ENTRY-011/013 (390) failed on all three tries at `task-014-targets.spec.ts:306`, the row's
load `2 RIR` where `25 lb per hand` was expected.

**Cause (from the trace and each try's `error-context.md`).** It was a timing problem in the spec,
not the product.
- The live `GET training_contexts?…&kind=eq.movement` returned both inserted rows: the ready
  `three-point-row` hold of 25 lb per hand (key
  `movement|three-point-row|dumbbells|accessory|standard|lb|range:8-12`, policy
  `v4-advisory-load.1`) and the pending `rdl` one. The profile unit was `lb`.
- The response took about 370 ms and landed after the spec's one-shot `targetRow` read, which ran as
  soon as the Review heading appeared.
- Until the read lands, Review shows each row's composed load ("Reading load history" is shown
  inline). That is the designed loading state.
- On all three tries the page snapshot taken at failure already shows `25 lb per hand` and the
  `Suggested 25 lb per hand` action in that row.
- Offline, the page route answered the read at once, so the race never showed.
- Nothing else diverged:
  - Rows, RLS, filters, `status`, `policy_version` and the context key all matched.
  - The hold has no date dependency.
  - No refresh was involved: the records were inserted directly as the athlete before Generate.

**Fix.**
- Harness (`e2e/support/v4-offline-generation.ts`): the synthetic `training_contexts` read now
  answers after `SYNTHETIC_CONTEXTS_LATENCY_MS` = 1,000 ms, longer than the hosted round trip. With
  only this change, the committed spec failed offline exactly as it did live: line 306, `2 RIR`.
- Spec (`e2e/v4/task-014-targets.spec.ts`): both cases register `preparedRead(page)` before Generate.
  Each then waits for that response and for the loading/error status to clear
  (`expectPreparedReadSettled`) before reading any Review row.
- ENTRY-011 then polls the row (15 s, which also covers the profile unit) for the unchanged exact
  assertion `{ prescription: '3 × 8–12 reps', load: '25 lb per hand' }`.
- ENTRY-012's absences are now read only after the read has answered, so they can no longer pass
  while it is still loading.
- No assertion was loosened. No product code changed.
- The same harness latency now also applies to `task-009`, `task-016` and `task-017`. Their Review
  shows the existing loading status about a second longer. They do not read targets, and I did not
  re-run them (they are earlier tasks' checks).

**Verification (exact, no backend credentials here; the spec ran in its synthetic mode).**
- Playwright `e2e/v4/task-014-targets.spec.ts --project=mobile` under the host lock:
  - harness latency only: 1 failed (ENTRY-011 at line 306, `2 RIR`), 1 passed;
  - with the spec fix: 2 passed.
- `npx vitest run src/state/v4-accepted-target.test.ts --passWithNoTests=false`: 15 passed.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 172 warnings.
- `npm run build`: exit 0.
- `npm test`: exit 0, 302 files (301 passed, 1 skipped), 6915 passed, 37 skipped.

## Repair round 2 (2026-12-08, test code only)

Review `reviews/TASK-014-a1-661fddcbea06.json` accepted all five criteria and JOURNEY-007. It found
one regression outside this task's own checks, which also run in CI's preview e2e workflow:
- `e2e/v4/task-007-intensity.spec.ts` passed 2/2 at base and failed 2/2 on the candidate.
- The ui-polish request guards were likely affected too.

**Cause.** Since this task, Review reads `training_contexts` instead of `load_anchors` /
`anchor_evidence`, and two kinds of older spec did not account for that:
- The TASK-007 spec still fed Review anchors and answered `training_contexts` with `[]`, so no
  "Suggested" action appeared.
- Synthetic specs with a strict GET allow-list that render `/review` answered the new read as
  unexpected (503, recorded). For `ui-polish-swap-selection` I confirmed this offline: without the
  guard change it reports `GET /rest/v1/training_contexts` among its unexpected requests.

**Every spec changed (no product change, no assertion loosened beyond allowing the new read):**
- `e2e/v4/task-007-intensity.spec.ts`:
  - Answers `training_contexts` with prepared records for the anchor (RDL, 50 lb per hand) and the
    first accessory (three point row, 40 lb per hand). The second accessory has no record and keeps
    its composed `2 RIR`.
  - The expected "Suggested" action count follows the records (2, was 3 anchored lifts).
  - The anchor row's suggested weight is now read from its target slot (`3 × 5 reps … 50 lb per hand`,
    plus the Suggested action) instead of `Suggested <n> lb` text.
  - Unchanged: "identical lifting at Intensity 3 and 9", `2 RIR`, Rest, the conditioning differences
    and the one budget.
- `src/test/v4-intensity-fixtures.ts`: new shared `intensityContexts(lifts?)`. The unit test
  `src/data/v4-intensity-separation.test.ts` now imports it instead of its local copy (same records).
- Strict GET allow-lists that render Review: `training_contexts` added beside `load_anchors`,
  answered `[]` (no records, as their anchors were):
  - `e2e/ui-polish-swap-selection.spec.ts`
  - `e2e/ui-polish-pwa-viewport.spec.ts`
  - `e2e/ui-polish-b05-structure-badges.spec.ts`
  - `e2e/ui-polish-b05-summary-facts.spec.ts`
  - `e2e/ui-polish-integrated.spec.ts`
  - `e2e/ui-polish-b05-scroll-boundaries.spec.ts`
  - `e2e/ui-polish-b05-swap.spec.ts`
- Searched and not changed:
  - Answer any GET by default (catch-all), so the new read is already covered:
    - every `e2e/refinement/*` spec and the parity specs;
    - `e2e/v4/task-006`, `e2e/v4/task-010`;
    - `e2e/effects/*`.
  - Already answer the new read:
    - `ui-polish-b05-shell` records any GET and replies `[]`; its one `/review` visit is the empty
      state, which never mounts Review.
    - `task-009`, `task-016` and `task-017` use the harness, which answers it.
  - Never render Review: `ui-polish-action-glow`, `ui-polish-b05-generate`, `ui-polish-home`.
  - Use the live backend: the `design-0143` specs and `core-loop`.

**Verification (exact, no credentials).**
- `node …/v2.mjs with-lock -- npx playwright test e2e/v4/task-007-intensity.spec.ts
  e2e/v4/task-014-targets.spec.ts --project=mobile`: 4 passed.
- The ui-polish specs fail at their first Home/Review heading without public Supabase values ("CLEAR"
  landing); they need the preview environment. Run instead under the host lock against a local Vite
  origin started with placeholder public values (`https://synthetic-task014.supabase.invalid`, no
  credentials, every request answered by each spec's own guard) via `E2E_BASE_URL`:
  - `ui-polish-swap-selection` + `ui-polish-pwa-viewport`: 9 passed. Swap-selection without the
    guard change: failed, its unexpected list holding `GET /rest/v1/training_contexts`.
  - `ui-polish-integrated` + `ui-polish-b05-scroll-boundaries` + `ui-polish-b05-swap`: 22 passed,
    10 failed. Nine b05-swap cases need `.evidence/…/source-08-B05-05-swap.jpg`, which is not in
    this worktree. One scroll-boundaries Home case
    ("page region: the header is the pinned head…") fails the same way at base `bd0233e3` when the
    whole file runs in parallel, and passes alone both at base and here. Not this change.
  - `ui-polish-b05-structure-badges` and `ui-polish-b05-summary-facts` cannot load locally: their
    reference images under `.evidence/…/sources/` are absent. Guard change only, not run here.
- `npx vitest run src/state/v4-accepted-target.test.ts --passWithNoTests=false`: 15 passed.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 172 warnings.
- `npm test`: exit 0, 302 files (301 passed, 1 skipped), 6915 passed, 37 skipped.

## Next action

Controller: run the brief's commands with the backend credentials (`e2e/v4/task-014-targets.spec.ts`
runs live then), then the independent review.
