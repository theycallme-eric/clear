# TASK-005 — Resolve the effective Balanced program and remove Experience from generation (#769)

Body `clear-workout-v4-20261203`, attempt 1, base `c14a3255`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-005 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-005, AC-V4-005-01 … 04. This is the first S2 (generation) edit in the chain
TASK-005 → TASK-009 → TASK-010 → TASK-007 → TASK-013.

- Full generation, section swaps and movement swaps resolve one effective Balanced program.
- A hidden legacy Goal, section toggle or Experience level cannot change or block that program.
- Equipment, limitations and movement eligibility stay enforced in SQL, as before.
- Goal-shaped and Experience instructions are removed where they are produced: prompt assembly,
  candidate selection and numeric filling.

## Design (what later tasks consume)

- **Resolver**: `src/state/program.ts`. It is pure and can be imported by both Deno and the browser.
  - `resolveProgram(recovery)` and `programFromGoal(goal)` give `{ program: 'balanced', recovery }`.
    Only `active_recovery` means Recovery. Every other goal value, including a legacy one sent by
    an old cached client, resolves to Balanced.
  - `programGoalOf(program)` gives the program in the legacy `goal_preset` vocabulary (`balanced` or
    `active_recovery`). The wire `goal`, the session `goal_preset` snapshot, the intensity range
    and the advisory load rules still read that vocabulary.
  - `programSectionsOf` gives the candidate pools: `PROGRAM_SECTIONS` (the six V4 setup-default
    sections) or Recovery's warmup, mobility and cooldown.
  - `resolveProgramContext(request)` is used for full generation. `sessionProgramContext(session,
    section)` and `programOfSession` are used for swaps; they read the session's `request_meaning`
    and fall back to its legacy `active_recovery` snapshot.
  - `programSourceOf` and `requestMeaningFor` map the program onto TASK-002's `request_meaning`
    contract. They are tested, but no producer emits them yet (see below).
- **The request contract is unchanged.** `generationRequestSchema` still carries `goal`. The client
  now always sends `balanced`, or `active_recovery` for an explicit Recovery session. The server
  resolves whatever arrives. Either way round, an old client or an old server still works.
- **Candidate pools without a migration**: `retrieveProgramCandidates` in `src/data/candidates.ts`.
  - It makes one `generation_candidate_sets_for_goal` read with the program's goal.
  - A pool missing from the profile's stored toggles is read on its own. It uses
    `generation_equipment`, then `generation_candidates`: strict first, then relaxed when under the
    floor. These are the same two functions the set read composes, with the same floor rule.
  - A pool the program does not use (mobility, skill_power, carries, stability_balance) is dropped.
  - The stored toggles therefore change only the number of round trips, never the answer.
  - Full generation (`generate.ts`), the generate-section swap (`swap.ts`, the slot's pool only) and
    Review's in-memory swap (`swap-provider.tsx`, the slot's pool only) all use it.
  - Zero set rows is still the `empty_profile` refusal, and an empty pool is still the GR-04
    refusal.
- **Prompt 5.5.0** (contract stays 4.2.0). The spec is `docs/specs/generation/PROMPT_v4.md`, and the
  byte-for-byte test still holds.
  - `GOAL SHAPES` is replaced at its source by `PROGRAM`: the old balanced shape plus the
    `recovery true:` line, which was the active_recovery shape.
  - PRIORITY 3, the LOAD GUIDANCE 9–10 clause, `SESSION DIRECTIVE normal` and DURATION now name the
    program.
  - The hypertrophy-goal rep-band preference is removed.
  - The request block states `program: balanced` and `recovery: true|false` instead of `goal:`, and
    has no `experience:` line.
  - `PromptInput` has no `experience` field, and the generation reader no longer reads `profiles`.
- **Numeric filling**:
  - `weight-fill.ts` (`fillSuggestedLoads`) and Review's `load-suggestions.ts` give the advisory
    rules `programGoalOf(...)`, never a stored Goal.
  - `validate.ts` ratio observation no longer names a Goal-dominant section; it records the largest
    section.
  - `persist.ts` snapshots `goal_preset` as the resolved program value.
- **Carry-over from TASK-004 (goal gate), resolved here.** AC-01 covers it: a missing or legacy
  stored Goal no longer stops or redirects anything.
  - `generation-form.ts` has no `needs-settings` state, and `GenerationContext` is `{ history }`.
  - `Generate.tsx` no longer has the "Set your goal in Settings" correction state, and its Goal
    summary shows `Balanced`, not the stored Goal.
  - `quickStartPlan` in `home.ts` always sends the Balanced program and no longer takes a stored
    Goal. No screen renders it.
  - The rest of the UI-D03 adoption on `/generate` stays with TASK-006: the focus dialog, removing
    the intensity note, and so on.

### Not done here, deliberately

- **`request_meaning` is not emitted.** The v1 document only allows
  `intensity_meaning: 'conditioning_demand'`. That is not yet true: the prompt still scales lifting
  by intensity until TASK-007. Emitting it now would record a false meaning, and emitting it also
  needs the client to send `GENERATION_V4_ACCEPT` (TASK-002 release order: server first).
  TASK-002's "no producer emits a V4 shape" guard is untouched. Wiring `requestMeaningFor`
  emission, gated by `readerContract`, is left to TASK-007, the task that makes the meaning true.
  **Flag for the controller and reviewer.**
- No migration was added. `progression.ts` keeps its per-Goal lever table: TASK-011 owns the
  advisory engine, and generation callers now only ever pass `balanced` or `active_recovery`.

## Changes

- New: `src/state/program.ts`, `src/data/v4-program-resolution.test.ts`.
- Generation (S2):
  - `supabase/functions/_shared/generate.ts`: program resolution, no Experience read, program
    pools, resolved-program logging.
  - `prompt.ts`: 5.5.0, `EffectiveRequest` carries `program`/`recovery` and no `goal`, no
    `experience`.
  - `swap.ts`: session program and the slot's pool.
  - `persist.ts`, `validate.ts`, `weight-fill.ts`.
- Client:
  - `src/data/candidates.ts`: `retrieveProgramCandidates`, plus an optional `sections` on
    `CandidateRequest`.
  - `src/state/generation-form.ts`, `src/app/Generate.tsx`, `src/state/home.ts`,
    `src/state/swap-provider.tsx`, `src/state/load-suggestions.ts`.
- Docs:
  - `docs/specs/generation/PROMPT_v4.md`: 5.5.0, the system prompt, §1, §3 and §5.
  - `docs/specs/generation/GENERATION_CONTRACT.md`: a V4 note in §4.
  - `src/state/README.md`, `src/data/README.md`.
- Test doubles: `src/test/candidates-double.ts` now answers `generation_equipment` and
  `generation_candidates` with its existing SQL transcriptions.
  `src/test/generation-reliability/composition-lane.ts` routes those two through it.

## Tests

`src/data/v4-program-resolution.test.ts` (new) has 22 offline cases. It drives the real generation
and swap readers, the composer and the client candidate reader over a stubbed PostgREST that answers
like the candidate SQL. A profile's toggles decide the set read; `generation_candidates` filters by
the given equipment and the athlete's exclusions.

- **AC-01**:
  - The resolver output.
  - Four stored-profile shapes × four wire goals give identical program pools, and `p_goal` is
    always `balanced`.
  - The exact top-up and drop calls.
  - Recovery's fixed pools.
  - Full end-to-end acceptances are identical across goals and profiles.
  - The swap and section paths: `swapEffectiveRequest`, `createSwapDatabase` and Review's
    `createCandidatesClient`.
  - Generate's `requestFrom` and Quick Start send `balanced` or `active_recovery`.
  - Legacy values stay stored and readable, and generation makes no profile read.
  - The `request_meaning` mapping and its provenance.
- **AC-02**:
  - Each stored `experience_level` (`new`, `some`, `confident`, `null`) × V4 and legacy profiles ×
    normal and Recovery gives identical PostgREST calls, model messages, prompt inputs, candidate
    sets and results.
  - The reader has no `experience` read.
  - No level appears anywhere: not in the calls, the messages, the inputs, the acceptance or the
    swap prompt.
- **AC-03**:
  - Exclusions apply in both the read and the top-up paths.
  - A place that cannot equip an anchor pool gets the typed refusal before any model call.
  - `checkReferences` and `swapValidator` reject out-of-pool and out-of-equipment output.
  - Review swap offers come only from the eligible pool.
  - No migration was added.
- **AC-04**:
  - The system prompt has no Goal, hypertrophy or experience text and exactly one PROGRAM section,
    with nothing appended after it.
  - The request block reads `program`/`recovery`, with no `goal:` and no override text.
  - No stored or sent Goal reaches the candidate query.
  - `fillSuggestedLoads` and `reviewLoadSuggestions` give the same result for every legacy Goal as
    for Balanced. Recovery still differs, so the comparison is not vacuous.
  - Soft validation is the same for every Goal.

Mutation checks, each restored and confirmed with `cmp`:

- Disabling the top-up and drop in `retrieveProgramCandidates` fails 7 cases.
- Restoring `acceptance.goal_preset` in `load-suggestions.ts` fails the numeric-filling case.

### Older tests updated or deleted (for Eric's UAT)

These tests asserted behaviour that the approved REQ-005 removes: a stored Goal deciding the program,
a missing Goal sending the athlete to Settings, Experience sent to the model, or stored section
toggles adding or removing pools. Each was rewritten to assert the V4 behaviour; nothing was
skipped. Where noted, a whole block was replaced.

- **`src/state/generation-form.test.ts`**:
  - Every stored Goal now resolves to `balanced` at the program's start. This covers the resolver,
    intensity, Recovery, URL intent, resolver sources and payload tests.
  - The "needs Settings" block became "resolves the Balanced program … never sends to Settings".
  - "refuses a profile that needs Settings" and "says a missing Goal is Settings' to fix" were
    replaced by "sends the Balanced program for a profile with a missing or legacy Goal" and "says
    nothing about Settings in any refusal".
  - The purity import list gains `./program`.
  - `FIELD_REFUSALS` lost the unreachable `goal` sentence. The `requested_intensity` sentence no
    longer points at Settings; that was a copy change.
- **`src/app/Generate.test.tsx`**:
  - The Goal shown is `Balanced` and requests send `balanced`.
  - The per-Goal intensity notes and starts became the program's.
  - The REQ-002 correction-state cases (2) were replaced by "a missing or legacy stored Goal stops
    nothing" (2).
  - The U26 label cases now state Balanced.
  - The AC-R024-04 Screen-title count went from 5 to 4, because the correction-state Screen is gone.
- **`src/state/home.test.ts`**:
  - The quickStartPlan cases were rewritten for the new signature `(rows, options)`.
  - "answers a plan with no request when the standing Goal is missing or legacy" was deleted and
    replaced by "always carries a request, with no Settings refusal".
  - The `QUICK_START_*` refusal constants were removed from `home.ts`.
- **`src/app/Home.test.tsx`**: two request expectations now expect `balanced`; one was renamed.
- **`src/app/Review.test.tsx`** ("shows an existing rep increase …") and
  **`src/test/generation-weight-fill.test.ts`** ("existing rep progression …"): the fixture's rep
  lever came from a stored `hypertrophy` Goal on a primary lift. It is now Balanced on an accessory.
  The same rep progression is asserted through accept and reload.
- **`src/test/generation-prompt.test.ts`**:
  - The heading list has PROGRAM in place of GOAL SHAPES.
  - The version is 5.5.0.
  - Effective intensity is per program.
  - The "available parts" cases use the program pools and the program and Recovery lines.
  - The customized-parts case now asserts that stored extras are absent.
  - The experience cases (4) were replaced by "carries no athlete Experience and invents no level".
  - The goal/focus isolation cases now read `program`/`recovery`.
  - **Size check:** in describe "reviewed V3 budget and request isolation", the case "does not
    materially grow the fixture prompt with experience %s" became the single case "does not
    materially grow the fixture prompt". The bound is unchanged (14,661 + 256 + ladder allowance).
    The fixture prompt is now 14,659 bytes; at base it was 15,626, or 15,648 with `confident`.
    TASK-009 and TASK-013 should find the check by its describe.
- **`src/test/generation-recent-history.test.ts`**: the block "saved experience reader and real prompt
  wiring" (21 cases) was deleted. It was replaced by "no saved experience reader; real prompt wiring
  (V4 REQ-005)" (7 cases), which keeps the real-reader history wiring check.
- **`src/test/generation-intent-contract.test.ts`**:
  - The four-seam contract is now the request's resolved program.
  - The double serves the top-up reads.
  - The log expectations are `program`/`recovery`, 6 sections and 14 candidates.
- **`src/test/goal-focus-journeys.test.tsx`**: journeys 1–6 expect `balanced` and the Balanced
  label. Journeys 3 and 6 were renamed.
- **Other single updates**:
  - `src/test/generation-persistence.test.ts` (2), `src/test/generation-integration.test.ts` (1):
    the snapshot is `balanced`.
  - `src/test/generation-validation.test.ts`: the ratio summary is the largest section (0.4); two
    fixtures set `recovery: true`.
  - `src/test/generation-training-history.test.ts`: the hypertrophy rep-band clause is now
    asserted absent.
  - `src/test/generation-swap.test.ts`: the candidate request shape.
  - `src/test/generation-reliability/release-gate.test.ts`: one anchor string in `core-loop.spec.ts`.
- **`src/test/generation-reliability/composition-lane.test.ts`**:
  - The customized recording's repaired sections (`skill_power`, `carries`, `stability_balance`)
    are now hidden toggles. They reach no prompt and are not stored, and a response composing them
    is refused as not enabled.
  - The rest of the recording plays through as `programWorkoutOf`.
  - The out-of-candidate case uses the conditioning pool.
  - The goal_preset expectation is `balanced`.
  - **Flag for UAT:** GR-02's repaired optional sections are no longer composable in V4.
- **`src/test/generation-reliability/eligibility-failure-classes.test.ts`**: the doubles answer the
  top-up reads, and the prompt marker in SENSITIVE is `program: balanced`.
- **`src/test/generation-reliability/legal-state-matrix.test.ts`** (2): the program's intensity
  range. The customized profile's stored Goal is ignored.
- **E2E specs** (not run here: backend, paid or preview lanes):
  - `e2e/core-loop.spec.ts`: the reader has no `experience`.
  - `e2e/design-0143/entry-forms.spec.ts`: the `goal-correction` shot now asserts the form opens.
    The state id is kept for the 0.14.3 records, so that screenshot name is now misleading.
  - `e2e/generation-browser-new-user.spec.ts` and `e2e/generation-deployed-matrix.spec.ts`: the
    Goal shows Balanced.
  - `e2e/generation-persistence.spec.ts`: `goal_preset` is `balanced`.
  - `e2e/ui-polish-swap-selection.spec.ts` and `e2e/ui-polish-pwa-viewport.spec.ts`: the stubbed
    `p_goal` is `balanced`.

## Failures and corrections

- The first full `npm test` had 247 failures in 19 files, all of them the tests above.
- 66 of the composition-lane failures came from its double not answering the new top-up RPCs.
  Fixed by teaching `candidates-double.ts` the two functions it already transcribes. The other 23
  were the customized-section expectations.
- A comment between `case` labels tripped `no-fallthrough` in `composition-lane.ts`. The comment
  was moved above the labels.
- The new test's AC-02 case at first expected success for a Recovery request answered by a
  Balanced-shaped stub response. Recovery correctly refuses it, so the case now asserts that every
  run ends the same way.
- I first planned to emit `request_meaning`. I dropped that because its `intensity_meaning` would
  be untrue before TASK-007; see above.

## Verification (exact)

- `npm ci`: exit 0. It was run first in the worktree.
- `npx vitest run src/data/v4-program-resolution.test.ts --passWithNoTests=false`: 22 passed.
- `npm test` (`vitest run`): exit 0. 282 files; 6567 passed and 10 skipped. The skips are
  TASK-002's backend cases, which have no credentials here.
- `npm run typecheck` (`tsc --noEmit`): exit 0.
- `npm run lint`: exit 0, with 0 errors and 175 warnings, the same count as base. The changed
  source files linted directly are clean.
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0, types current.
- No Playwright, Deno, backend or model call was run. Deno is not installed here, so the edge
  imports were checked only through `tsc` and Vitest.

## Open assumptions and items for review

- **Program pools are V4's six setup defaults for every athlete.**
  - A legacy athlete whose stored toggles omitted a pool now gets that pool. A strength preset had
    no conditioning; a conditioning preset had no anchor or accessory.
  - If their place cannot equip it, they now get the existing typed refusal (`missing_equipment`)
    where before they generated. V4 setup checks viability for all six pools; legacy onboarding
    checked only the athlete's own toggles.
  - Legacy extras (mobility, skill_power, carries, stability_balance) are dropped.
  - I read this as what "hidden section preferences cannot contradict the program" requires
    [inferred]. The reviewer should confirm.
- `programSourceOf`: `profile` only when a stored Goal of `balanced` was not stamped by the V4
  setup defaults; otherwise `default`. This is unused until emission.
- **Release order.** The server behaviour needs the functions redeployed.
  - New client with an old server: the client sends `balanced`, so the old server composes its
    balanced shape from the profile toggles and still sends Experience.
  - Old client with the new server: a legacy Goal is resolved to Balanced.
- The TASK-001 baseline's anchors (for example `deps.db.experience?.(userId)`) are read from base
  `59defda5` by its checker, so this change does not affect them. Its record of the size-check
  test name is now historical.
- `e2e/core-loop.spec.ts` is also likely to be edited by TASK-003 (onboarding steps). My change is
  one line near "Home".

## Repair round 1 (2026-12-07): merge of the integration branch after TASK-003

- Merged `origin/build/workout-v4-2026-12-03` at `8817e49d` (TASK-003, PR #789) into this branch.
  This was a merge, not a rebase, and nothing was pushed.
- There were three conflicts, each resolved keeping both sides:
  - `e2e/core-loop.spec.ts`: TASK-003's two-step Setup (`Continue`, `Review your setup`,
    `Save setup`, `complete_setup`) is kept. TASK-003's old line checked the reader's
    `experience` for `null`. That reader no longer exists, so its intent ("Setup stores no
    Experience") is now a service read of the profile: `experience_level` is `null`. It follows my
    `expect('experience' in contextReader).toBe(false)`.
  - `src/test/generation-reliability/release-gate.test.ts`: the anchors are TASK-003's `Save setup`
    and my reader check, with the new stored-`null` check ordered between that check and the
    history check.
  - `e2e/generation-browser-new-user.spec.ts`: both sides expect `Balanced`, so I kept one combined
    comment.
- Non-conflicting interactions I checked:
  - `e2e/generation-deployed-matrix.spec.ts` merged TASK-003's setup flow with my Balanced Goal
    assertion.
  - TASK-003's `e2e/v4/task-003-setup.spec.ts` asserts no goal correction on `/generate`, which my
    change makes true for every athlete.
  - Nothing of mine expects the old onboarding answers or `complete_onboarding` from new users.
- Verification on the merged tree:
  - `npx vitest run src/data/v4-program-resolution.test.ts --passWithNoTests=false`: 22 passed.
  - `npm test`: exit 0, 283 files, 6589 passed and 10 skipped (TASK-002's backend cases).
  - `tsc --noEmit`: exit 0.
  - `npm run lint`: exit 0, 0 errors and 175 warnings, the same as base.
  - `npm run build`: exit 0.
  - No Playwright or backend run.

## Next action

The controller runs the brief's commands and the independent review. TASK-007 wires `request_meaning`
emission (`requestMeaningFor`, gated on `readerContract`) when it makes Intensity conditioning-only.
TASK-009 replaces `PROGRAM` with the full composition policy, building on 5.5.0.
