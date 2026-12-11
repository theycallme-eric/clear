# TASK-015 — Optional conditioning load ranges through generation, Review, Workout and logging (#779, UI-D04)

Body `clear-workout-v4-20261203`, attempt 1, base `24cc7327`, integration branch
`build/workout-v4-2026-12-03`. This is the task-owned progress note. It is the owner-approved
exception that replaces the shared daily journal for this body, and only TASK-015 writes it. The
issue body names an older path, `docs/progress/clear-v4-workout-20261109/`; this notes directory
supersedes it.

## Intended outcome

REQ-015, AC-V4-015-01 … 05. Completion owner of JOURNEY-008 (ENTRY-014 `/review` → `/workout`).
S2 and S3, after TASK-014.

- Owner decision 4 (2026-12-02): ranges ship switched off until Eric sets the range rule
  (`LOAD-RANGE-RULE`, still open in Round 7's TASK-036). No path emits a range.
- The readers, the validation and the target-row display ship anyway, and the display shows nothing
  when there is no range.
- A range a composition carries reads in the ordinary conditioning target row, per gallery
  clear-workout-v4 @ `dbaacf3`, state UI-D04 (`/gallery/workout-v4?state=targets&view=proposed`),
  for example `db thruster` · `8 reps` · `20–25 lb per hand`.
- The range persists through TASK-002's `load_range` contract and survives Start, reload and resume.
- Actuals stay one optional scalar weight.

## Design

### One module: `src/state/v4-load-range.ts` (pure, Deno-importable)

- **The switch.** `LOAD_RANGE_RULE: LoadRangeRule | null = null`. A rule names the reviewed source
  version a stored range must carry (`load_range.source_version`). The module never derives a bound.
- **The gate.** `conditioningRangeFor(request, rule = LOAD_RANGE_RULE)` decides whether a range may
  stand for one conditioning prescription, and returns either the range or a named omission.
  - It checks, in order: the rule is set (else `rule_unset`, the shipped state); conditioning section
    (`not_conditioning`); not bodyweight (`bodyweight`); no stated weight or percentage
    (`stated_load`); equipment available with configured steps (`equipment_unavailable`); unit known
    (`unit_unknown`).
  - It then needs a ready, readable prepared record for the same movement, equipment, conditioning
    role and format (`no_source`). That record must rest on confirmed observations (`ungrounded`) and
    store a range under the rule's source version (`unsupported`). The range must be in the athlete's
    unit with the implement's per-hand meaning (`inconsistent`).
  - Only then does it return the record's own stored range, unchanged.
- **Output validation.** `outputRangeViolations(workout)` flags every `load_range` a reply carries.
  Each is run through the gate with what the server has: no conditioning source, because TASK-013's
  lookup reads only the numeric-guidance sections, and no unit. So each one is refused.
  - `validate.ts` adds them as check 7 (`LOAD_RANGE_CHECK`), `generation.malformed_prescription`.
  - Refusal uses the existing bounded correction (one corrected retry), then the typed
    `GENERATION_FAILED`.
  - `validateComposition` serves full generation, single and unit swap, and section regeneration.
  - Malformed bounds (non-finite, ≤ 0, unordered, unknown unit, unstated per-hand, a range beside a
    scalar) fail `generationOutputSchema` first, on the same correction path.
- **Readers.**
  - `loadRangeText(range)` gives `20–25 lb per hand` or `40–50 kg`; equal bounds read as one load.
    There is never a midpoint.
  - `prescribedRangeText(source)` returns that text, or null when there is no range or the range is
    unreadable.

### The surfaces (no new component, CSS or token)

- `src/state/review.ts` gains `targetRowLoad(prescription, unit)`, the target row's one reading:
  range, else TASK-014's accepted target, else `loadText`.
  - Review's row uses it, and so do `/workout`'s `set-logger.tsx` and `circuit-block.tsx`. Those two
    previously repeated TASK-014's expression.
  - All draw into the existing `MovementIdentity` load slot.
- `/history/:id` shows the same range in the same slot: `session-detail.ts` `target` is
  `prescribedRangeText ?? acceptedTargetText`. The set table keeps the actual.
- The EMOM/AMRAP/For Time and ladder live views read through TASK-036's `prescribedLoad`, via
  `liveMovementReadings`. It now reads the optional `load_range` column: `range` is the stored
  document or null, and `text` is the range text.
  - The `LOAD_GUIDANCE_SOURCES` registry gains `target.range`.
  - `rangeDependency: 'LOAD-RANGE-RULE'` stays, because the producer rule is still open.
- **No Review weight action for the circuit.** It needed no change. TASK-014's `targetContext`
  already excludes ranged and conditioning prescriptions, so there is no target, override or field.
- **Logging.** It needed no change, and the tests prove it. The first set's weight starts blank for
  a ranged row, because `acceptedTargetPrefill` is null with no accepted target, so no bound is
  prefilled. The logged weight is the set's one `weight`.
- **Review's in-memory swap** (`swap.ts` `swapInComposition`, called from `swap-provider.tsx`).
  - Before this task it spread the slot's prescription, so a replacement inherited the old
    movement's range.
  - Now a range is carried only for the movement and equipment it was composed for. The new optional
    `original` argument is what generation composed, so an undo restores the range.
  - A replacement carries none while the rule is off: `load_type` stays `none`, so the row shows no
    number.

### Prompt-size impact

None. `prompt.ts`, `PROMPT_v4.md` and the output contract are untouched. The validator's message
appears only in a retry correction, never in the measured first request. Both size checks pass
unchanged (`v4-assembled-prompt-size.test.ts` and `v4-generation-context-size.test.ts`: 13 passed).
Worst-case headroom stays TASK-013's 45 bytes.

## Changes

- New:
  - `src/state/v4-load-range.ts`
  - `src/state/v4-load-range.test.ts`
  - `src/test/v4-range-fixtures.ts`
  - `e2e/v4/task-015-ranges.spec.ts`
- Product:
  - `supabase/functions/_shared/validate.ts` (check 7 hook)
  - `src/state/review.ts` (`targetRowLoad`)
  - `src/state/session-detail.ts`
  - `src/state/refinement-load-guidance.ts`
  - `src/ui/refinements/movement-readings.ts` (column type only)
  - `src/ui/set-logger.tsx`
  - `src/ui/circuit-block.tsx`
  - `src/state/swap.ts`
  - `src/state/swap-provider.tsx`
- Docs:
  - `docs/specs/V4_ADDITIVE_CONTRACTS.md` (§3 consumer)
  - `docs/specs/LOAD_GUIDANCE_CONTRACT.md` (§2 `target.range` row, §3 note)
  - `docs/specs/generation/GENERATION_CONTRACT.md` (§6 V4 note)
  - `src/state/README.md`
- Not changed:
  - No migration, SQL or edge-function wiring beyond the validator.
  - No prompt, CSS, token or gallery change.
  - The e2e harness `e2e/support/v4-offline-generation.ts` is untouched; TASK-019 works in parallel.

## Tests

### `src/state/v4-load-range.test.ts` (the brief's first check, 47 cases)

Generation is the offline composition lane: the shipped pipelines over the committed seed with
recorded replies. Saving uses the transcribed session functions.

- **AC-01**
  - The rule is null, and TASK-036 still lists `LOAD-RANGE-RULE`. The gate omits a fully supported
    case (`rule_unset`), and that same case is supported under a test-only rule, so the omission
    comes from the switch.
  - The shipped full pipeline emits no range for any movement. The row shows no load (the
    no-guidance variant).
  - Under a test rule, the gate returns the source's stored range exactly.
  - 22 omission cases, each with its reason: bodyweight (equipment and guidance), stated weight or
    percentage, accessory, unavailable or unconfigured equipment, unknown unit, missing record,
    record for another movement, equipment, format or role, pending, failed, invalidated, unreadable,
    ungrounded history, no range, another source version, another unit, another per-hand meaning.
  - A reference load or decision never becomes a range.
  - A comment-stripped source scan finds no arithmetic on a load in the module.
- **AC-02**
  - A full-generation reply with a range is corrected once, and the correction names the path and
    "switched off". The accepted workout carries none.
  - Two replies with a range end in `GENERATION_FAILED` after exactly two calls, with nothing saved.
  - Schema bounds: NaN, Infinity, 0, negative, unordered, unknown unit, null per-hand, blank source,
    v2, extra key. A range beside `absolute` or `rir` is refused. Parsing an unordered range or
    `1e999` gives MALFORMED with the path.
  - A malformed reply is corrected, then accepted without a range.
  - Section regeneration of the accessory keeps the conditioning range byte-identical.
    Regenerating the conditioning section with a ranged reply is corrected, and the result has none.
  - Swap: the single-swap validator refuses a ranged replacement and accepts it plain. `performSwap`
    with ranged replies makes two calls with a correction and zero writes. The unit-swap validator
    refuses too.
  - Review swap: a replacement and another-equipment variant carry no range, and the row shows no
    number. Undo restores the range, another slot's swap leaves it alone, and the provider passes
    `original` on both paths.
  - A 4.2.0 Accept gets `GENERATION_FAILED` with no range in the body. The 4.3.0 Accept gets the
    same answer with the range. A pre-V4 row reader shows no number.
- **AC-03**
  - Review's row reads `8 reps` · `20–25 lb per hand`. Burpees show nothing, and an unreadable
    (v2) range shows nothing.
  - There is no prepared target for the ranged thruster even with a stored record (an increase to
    30). `acceptTargets` leaves it unchanged, and the row file has no field or picker.
  - The saved row is `none`/null/range. `targetRowLoad`, `liveMovementReadings` and
    `prescribedLoad` all read `20–25 lb per hand`, and the three UI consumers use `targetRowLoad`.
  - Start, two resume reads and a reload keep the range, with no midpoint and a blank prefill. A
    later record with another range is not applied.
  - History's target is the range; burpees have none.
- **AC-04**
  - The weight starts blank. A logged 30 lb (outside 20–25) is the one actual. The row keeps its
    range after reload, and History shows the range as target with `30 lb` in the set table.
  - TASK-008 evidence gives the prescription load as `{ kind: 'range' }`, with set loads 30 and null
    (a set logged without weight). TASK-011 excludes the attempt (`conditioning_range`), and no 20,
    22.5 or 25 appears as a load.
  - Bodyweight has no load field and refuses a weight. A blank timed entry is not recorded, and a
    typed 30 is the one weight.
  - `3 × 8–12 reps` and `20–25 lb per hand` stay separate.
- **AC-05**
  - The lift's override is accepted with provenance, and the ranged thruster takes none. The schema
    refuses a range beside an accepted target.
  - A legacy single weight reads `25 lb`, with no range and no prefill.
  - An offline pending mutation's values are one scalar weight and nothing of the range.
  - A corrected set (revision 2) reads `35 lb`, with `corrected: true` and the range unchanged.
  - The fallback gate, the client Accept and the validator wiring are checked. Under a rule, a reply
    is still refused.

### `e2e/v4/task-015-ranges.spec.ts` (the brief's second check, 2 cases)

The spec runs live against the disposable backend when the controller supplies it, and
synthetically otherwise.

- **ENTRY-014 phone-390 (JOURNEY-008)**
  - Generation is the shipped lane. Its answer gets the thruster's range added, as a source-supported
    producer would deliver it, because production emits none.
  - Review shows `8 reps` · `20–25 lb per hand`. Burpees show no weight. There is no
    Suggested/Your weight/Change weight button, no spinbutton or slider, no midpoint, and no range
    from the stored record (15–18). The client sends `GENERATION_V4_ACCEPT`. Axe is clean.
  - Start saves `none`/null plus the range.
  - `/workout` shows the same row.
  - `Rest for db thruster` opens `Log set 1`, with focus on Close log and one blank Weight field. The
    athlete logs 30 lb × 8 with About right.
  - The network refuses the write, so `Logged sets` shows `Set 1 · 8 reps · 30 lb` and `On this
    device only`, never Saved. The row is unchanged.
  - Once released (online), it shows Saved. Every write is the same observation, insert set 1,
    weight 30 lb, reps 8, with no range keys. Saved: range kept, one set `[1, 30, lb, 8]`.
  - A later refresh of the stored record gives a 30–35 range. After reload, the row still shows
    `20–25 lb per hand`, `1 set logged`, no 30–35 and no 22.5.
  - Home → Resume shows the same, and the saved row is unchanged.
- **Recovery phone-320**
  - Shipped pipeline only. The first reply carries a malformed range (30–25) and is corrected once
    (`load_range.upper: upper must not be below lower`).
  - The row shows `8 reps` with no load and no weight action. Start saves no range.
  - The Log set weight is blank. After reload there is still no weight.
- Screenshots are attached for Review, Workout, the blank-weight entry, the held set, after reload,
  and the 320 no-range states. I inspected them; they match UI-D04's conditioning row.

### Older tests updated or deleted

None. No existing test was edited, skipped or removed.

## Failures and corrections

- First unit run: 4 of 47 failed, all on my own test expectations.
  - The output-parse path format uses `sections[3]` rather than `sections.3`.
  - A brittle regex on `swap-provider.tsx` was replaced with exact text.
  - The envelope body has no `details` for a 4.2.0 refusal. The test now pairs it with the 4.3.0
    success to show the refusal is the reader gate.
  - The validator under a rule omits with `equipment_unavailable` (the server has no configured
    steps), not `unit_unknown`. The test now asserts only that it is still refused.
- Typecheck: weak-type error for `{ load_range?: unknown }`. Added the `LoadRangeSource` type,
  because `review.ts` may not name `load_range` under TASK-002's producer guard.
- Lint: an unused destructured `_dropped` in `swap.ts` was rewritten with `delete`.
- First e2e run: ENTRY-014 failed waiting for `On this device only` in the dialog.
  - A circuit's logger closes after the set, and the queue retried the single 503 after about 2 s,
    so the row read `Saving` and then `Saved`.
  - The spec now refuses writes until released, and reads the card's `Logged sets` list. That is the
    same behaviour, made deterministic. No assertion was loosened.

## Verification (exact)

Run in the worktree after `npm ci` (exit 0). There are no backend credentials here: the e2e ran in
synthetic mode, and the 37 skipped vitest cases are earlier tasks' backend cases. **Neither is proof
of the backend half.**

- `npx vitest run src/state/v4-load-range.test.ts --passWithNoTests=false`: 1 file, 47 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-015-ranges.spec.ts
  --project=mobile`: 2 passed (12.1 s, synthetic).
- `npm test`: exit 0. 303 files (302 passed, 1 skipped); 6962 passed, 37 skipped.
- `npx vitest run src/data/v4-assembled-prompt-size.test.ts src/data/v4-generation-context-size.test.ts`:
  13 passed.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 172 warnings (TASK-014's count).
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: "src/data/database.types.ts is current".

### Mutation checks (each restored; `cmp` identical)

| Mutation | `v4-load-range.test.ts` |
| --- | --- |
| validator hook off | 5 failed |
| Review swap carries the slot's range onto a replacement | 1 failed |
| target row ignores the range | 7 failed |
| ungrounded-history check off | 1 failed |
| bodyweight check off | 2 failed |
| rule switched on (`LOAD_RANGE_RULE` set) | 4 failed |
| midpoint shown instead of the bounds | 9 failed |
| History ignores the range | 2 failed |
| timed live views (`prescribedLoad`) ignore the range | 1 failed |

## Gallery disposition

UI-D04's conditioning row ("Thruster 8 reps · 20–25 lb per hand", and the no-guidance variant with
nothing in the slot) maps to the existing `MovementIdentity` load slot on Review, the circuit and set
loggers and History. No markup, CSS or token changed. The app keeps its own equipment wording
(`dumbbells`) and CSS sentence-casing of names, as in TASK-014.

## Open assumptions and items for review / Eric (UAT)

1. **Production emits no range (owner decision 4).**
   - When Eric sets `LOAD-RANGE-RULE`, a follow-up must do three things. TASK-012's producer must
     write `conditioning_range` under the rule's source version; today it always writes `null`.
     Something must read conditioning records: TASK-013's lookup and Review's read exclude them from
     use today. And a producer step must attach `conditioningRangeFor`'s range on the full, section
     and swap paths.
   - The gate's shape is my reading of what "reviewed same-context source" requires [inferred]: one
     rule naming a source version, records by movement, equipment, role and format, confirmed
     observations, configured steps, and the athlete's unit.
2. **ENTRY-014's range is placed by the spec, not produced.** The route stand-in adds it to the
   shipped pipeline's answer. Everything after that answer is the real client path, and live it is
   the real database.
3. **Model-emitted ranges are refused, not stripped.** A refusal costs a retry. The prompt never
   names `load_range`, so this should be rare. I followed the codebase's "refuse, never rewrite"
   rule (TASK-010).
4. **History shows the range** in the target slot. AC-03 names only Review and Workout, but History
   reads the same saved row through the same reader.
5. **`stated_load`.** A prescription with an explicit weight or percentage gets no range, so the
   override or scalar keeps one meaning [inferred].
6. **Per-hand.** The range's `per_hand` must equal TASK-011's configured steps for the implement
   (dumbbells and kettlebells per hand) while TASK-036's `LOAD-PER-HAND` is open.
7. **For TASK-018** (observed, not changed): `swapInComposition` still carries a composition's
   `load_recommendation` (TASK-014's provenance) onto a replacement movement. Only a restarted
   favorite or repeat could hold one on Review.
8. **The circuit logger's counter reads `Extra set 2`** after set 1 (existing behaviour, seen in the
   e2e snapshot). It is unrelated to ranges.

## Next action

Controller: run the brief's commands with the backend credentials, so `task-015-ranges.spec.ts` runs
live and persists the range through the hosted `persist_session`. Then run the independent review.
