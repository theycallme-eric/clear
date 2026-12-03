# TASK-004 — Hide ineffective Settings training controls on the actual Settings route (#768, UI-D02)

Body `clear-workout-v4-20261203`, attempt 1, base `a6b5c7e0`, integration branch
`build/workout-v4-2026-12-03`. This is the task-owned progress note: the owner-approved exception that
satisfies the shared daily journal for this body. Only TASK-004 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-004 / AC-V4-004-01..03, completion owner of JOURNEY-002, on the real `/settings` route (TASK-001
baseline: Settings `/settings`; "Training places" is the existing Places and equipment card linking to
`/settings/locations`):

- the Goal chooser, the individual section toggles and the Experience selector are no longer rendered;
- Limitations, Places and equipment, Appearance, Workout formats and Session stay as they were;
- opening Settings and editing limitations never writes the stored goal, sections or experience;
- focus order and names hold, reduced motion is respected, a failed save keeps the edit with the
  existing error.

## Changes

- `src/app/Settings.tsx`: removed the Training card (`PreferencesSection`) and the imports only it used.
  The screen no longer calls `updatePreferences`, so it cannot write `profiles`. The legacy-goal
  correction sentences went with the card, so nothing points at a control that is not there. No
  data-layer, schema, state-helper or style change. `src/state/settings.ts` is unchanged; Home still
  reads `goalCorrection`/`goalOptions` from it.
- `e2e/v4/task-004-settings.spec.ts` (new, the task check): JOURNEY-002 against the disposable backend.
  It provisions one namespaced user through `complete_onboarding` with these legacy values: goal
  hypertrophy, experience confident, sections warmup/primary_lift/accessory/cooldown, and a `power`
  exclusion with a note. The spec then:
  - opens Settings and checks that AC-01 holds and the stored limitations are shown;
  - ticks Hard conditioning, edits the note, reloads and checks the screen;
  - reads the profile and `user_constraints` back as the user. It expects the profile unchanged, the
    constraints changed only by the edit, and no profile write attempted from the browser;
  - calls `generation_candidate_sets` as the user for every focus. It expects no candidate with a
    limited pattern and a non-empty offer. No model call.
  - Recovery case: a 503 on the note PATCH shows the existing toast ("…Try again…") with a Dismiss
    button. The draft stays in the field and the database is unchanged. A retry then saves the draft.
  - AC-03 case: Tab order runs Back → 7 limitation boxes → note → selected skin → Visual effects →
    Reduce motion → Manage places → Preview formats → Sign out. It never reaches a later control
    first or wraps around, and every stop has an accessible name. Under `reducedMotion: 'reduce'`
    nothing is running, nothing is blanked, and Reduce motion is checked, disabled and described.
- Gallery adoption: the UI-D02 source and captures were reachable read-only under the requirements run.
  The look was adopted by removing the Training card and reusing the existing `Screen`, `Card`,
  `CheckboxGroup`/`Checkbox` and `Input` owners and the existing tokens. No fixture controller or
  gallery code was copied.
  - The gallery's Limitations/places excerpt uses source-shaped labels: "Movements to exclude",
    "Context", "Training places", and a place name with a framed Manage places button. The gallery's
    own baseline view uses the same labels, so they are not a V4 change. COVERAGE.json says "Existing
    limitations/places excerpt remains; unrelated Settings not redesigned", and the issue says keep
    Limitations/Training places unchanged. The product's existing labels and card order were kept.
  - Local captures at 390×844 and 320×568 show Settings opening on the Limitations card, as in the
    gallery proposal.

### Old tests updated or deleted (for Eric's UAT)

These tests break only because the three hidden controls are no longer rendered. The underlying
behaviour (writing goal, sections or experience from Settings) was removed by the approved REQ-004. No
saved-data protection was weakened. Each case below is replaced by a check that the values survive.

`src/app/Settings.test.tsx`

- Rewritten:
  - "offers the goal, experience, section and pattern vocabularies…" → "offers the limitation
    vocabulary and no Goal, Experience or section control".
  - "shows what is stored rather than an empty form" → "shows the stored limitations, and keeps stored
    training preferences off the screen".
  - "is six headed cards…" → "is five headed cards…".
  - "keeps each group, its refusal and its save line…" → "keeps each group and its save line…".
  - "says a save happened in the card that made it…" now saves a limitation.
  - The limitations loading/error card count changed from 6 to 5.
  - "a failed constraints read costs no preference" → "…costs no other card".
  - "never writes onboarding’s own commit" now saves a limitation and also asserts no preference write.
  - "shows the error state with a retry…" now ends on a limitation box.
- Deleted (each drove a removed control):
  - writes the goal and the sections it presets
  - writes the experience level on its own
  - writes a section toggle
  - rolls the optimistic change back when the write fails (Goal radio)
  - refuses to untick the last section, and says why
  - fixes the sections active recovery composes from
  - lists exactly the four goals for a strength profile
  - corrects an active_recovery goal by choosing one of the four
  - corrects a null goal by choosing one of the four
  - puts the correction back when the write fails
- Added:
  - "stored training preferences survive opening and saving Settings (AC-V4-004-02)": 5 cases. Opening
    writes nothing; a limitation edit plus reload keeps every stored value; legacy active_recovery, null
    goal and null experience each get no hidden-required sentence, and their limitations still save.
  - "focus order and names stay intact (AC-V4-004-03)".

Other unit tests

- `src/test/goal-focus-journeys.test.tsx`:
  - Journey 2's last check: Settings now shows no Goal control and no profile write is made (it
    previously expected the Strength radio to be checked).
  - Journey 3 was "a Goal changed in Settings is the Goal Generate uses". It is now "Settings leaves the
    stored Goal alone, and it is the Goal Generate uses", and it expects zero profile writes.
- `src/app/Onboarding.test.tsx`: "leaves Settings’ section toggles editable" → "leaves the stored
  sections alone in Settings, which no longer shows section toggles".
- `src/test/generation-reliability/catalog-viability.test.ts`: "is not offered by Settings" now expects
  no section toggle at all.
- `src/test/generation-reliability/settings-viability.test.ts`:
  - "unticks the refused section…" → "offers no section toggle to refuse, and leaves the stored profile
    as it was".
  - "keeps a viable change, shown and stored" now uses a viable limitation (found in the seed) instead
    of a section toggle.
  - The database-guard cases are unchanged.

E2E specs (not run here: they need the backend or are preview-lane stub specs)

- `e2e/settings-appearance.spec.ts` (CI backend job on main): Training dropped from the card list. The
  "saved choice survives the reload under a chosen skin" step now uses a limitation instead of
  Experience.
- `e2e/focus-ownership.spec.ts` and `e2e/uat-batch-01.spec.ts` (preview lane): Settings card count 6→5,
  Training dropped; uat-batch-01 now asserts the Training heading is absent.
- `e2e/contained-shell.spec.ts`: the Settings readiness heading changed from Training to Limitations.
- `e2e/design-0143/format-preview.spec.ts`: `settings-training` dropped from the readiness headings.
- `e2e/design-0143/collections-settings.spec.ts`: Training dropped from the lists. The held,
  settings_not_viable-refused save is now a limitation POST (was an Experience PATCH). After the reload
  it asserts `experience_level` is still `some`.
- `e2e/design-0143/accessibility.spec.ts`: the toast test's controlled failure is now a limitation POST
  (was an Experience PATCH).
- Left unchanged: the Settings case in `e2e/design-0143/task-040-entry-settings.spec.ts`. It is 0.9.7
  BEFORE evidence that `playwright.config.ts` excludes from every run on 0.14.3.

## Failures and corrections

- Typecheck failed on the new spec at first: `ElementHandle` arrays are typed `HTMLElement | SVGElement`,
  so `indexOf(Element)` did not compile. Fixed by casting to `Element[]`.
- The backend spec cannot run here (no credentials), so a temporary synthetic harness checked its UI
  steps in a real browser. It used the same helpers against stubbed REST routes and its own Vite server
  with placeholder public env, under the host lock. Its first run failed because the stub mishandled
  PostgREST's array insert body. That was a stub bug, not a product or spec bug. After the fix, all 3
  flows passed: journey, recovery, focus and reduced motion. The harness and its results were deleted.
  It is not part of the candidate.
- I piped one early single-file vitest run into `tail`, against the brief's rule. Every later run wrote
  to a log file instead.

## Verification (exact)

- New Settings tests run against the old `Settings.tsx` (stashed): 11 fail, 38 pass. Against the new
  `Settings.tsx`: 49 pass.
- `npx vitest run` on the 4 touched unit files: 117 pass.
- `npm test`: exit 0, 279 files, 6512 tests passed. The first full run, before the follow-on test
  updates, had 4 failures, listed above.
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0, 0 errors, 175 warnings. Base also has 175 warnings, and none are in a touched
  file.
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0, types current.
- `node …/v2.mjs with-lock -- npx playwright test e2e/v4/task-004-settings.spec.ts --project=mobile`:
  exit 0, 3 skipped. There is no backend here. This is not completion evidence; the controller's run
  with `.env.runner.local` is.
- `npm ci` was run first in the worktree: exit 0.

## Open assumptions and cross-task findings

- **Cross-task (needs the controller's attention):** a profile with no goal or a legacy
  `active_recovery` goal can reach a dead end.
  - Generate shows a correction state ("Set your goal in Settings" / "Open Settings",
    `src/app/Generate.tsx`).
  - Home quick start says "Set one in Settings first" / "Choose a goal in Settings first"
    (`src/state/home.ts`).
  - Settings no longer has a Goal chooser, so those athletes cannot clear the correction there.
  - This task only changes the rendered Settings screen and does not touch Generate or Home. REQ-005's
    "hidden legacy Goal … cannot contradict the resolved program" (TASK-005, then TASK-006 on
    `/generate`) is the expected resolution [inferred].
- Hosted viability: the edited limitation is `conditioning` at a bodyweight+dumbbells place with
  warmup/primary_lift/accessory/cooldown. Existing specs added the same exclusion to a similar profile
  without a `settings_not_viable` refusal. That the hosted catalog still accepts it is unverified here.
- Gallery wording, place name and framed Manage places were not adopted (reasons under Changes).

## Next action

The controller runs the task check with the disposable backend, then the standard checks and review.
Eric's UAT covers the updated or deleted tests listed above.
