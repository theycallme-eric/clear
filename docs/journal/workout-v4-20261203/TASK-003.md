# TASK-003 — Equipment-centered onboarding on the actual Setup route (#767, UI-D01)

Body `clear-workout-v4-20261203`, attempt 1, base `c14a3255`, integration branch
`build/workout-v4-2026-12-03`. This is the task-owned progress note: the owner-approved exception that
satisfies the shared daily journal for this body. Only TASK-003 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-003 / AC-V4-003-01..05, completion owner of JOURNEY-001, on the real Setup route `/onboarding`
(TASK-001 baseline):

- a new athlete sees only Equipment (place name, gym setup, equipment) and Review your setup, under the
  existing pinned title "Set up CLEAR" with Step 1 of 2 then Step 2 of 2; Back keeps every edit; no Goal,
  Experience or Limitations question and no hidden required answer;
- Save setup commits through TASK-002's `complete_setup` with the place, its equipment and
  `V4_SETUP_DEFAULTS` (goal `balanced`, six sections, version `v4-setup-defaults.1`) and no Experience,
  then lands on Home with Generate available; a reload stays Home;
- a completed athlete is never routed through Setup, and their stored values are unchanged;
- a failed commit stays on Review your setup with the existing error and the edits, and nothing is
  marked complete;
- the primary action stays reachable, focus follows the visible controls, reduced motion is respected.

## Changes

- `src/state/onboarding.ts`: the wizard is now `ONBOARDING_STEPS = ['location', 'confirm']`, titled
  "Equipment" and "Review your setup". The draft holds only `tier`, `name` and `equipment` (actions
  `tier`, `name`, `equipment`), so no Goal, Experience, section or limitation can be held or committed.
  The place takes its gym setup's name until the athlete types one; a typed name is never overwritten.
  `blockedReason` asks only for a gym setup (`CHOOSE_SETUP_REASON`) and a non-blank name
  (`NAME_PLACE_REASON`). `toAnswers` is replaced by `toSetupCommit` (strict `SetupCommit` with the
  defaults and their version). New `setupRefusalMessage`: the REQ-011 sentence with only the remedy setup
  has ("Add equipment to your setup."), never "turn off a section" or "work around less".
  `viabilityRefusalMessage` and every vocabulary (Goals, Experience levels, sections, patterns, the
  limitations copy Settings uses) are unchanged.
- `src/data/user-data.ts`: `completeSetup(commit)` → RPC `complete_setup` with exactly its six
  arguments, parsed with `setupCommitSchema` on the way out, refusal mapped with `setupRefusalMessage`,
  answer parsed with `onboardingCommitSchema`. `completeOnboarding` is kept (older clients, its tests).
  `src/app/auth-client.ts`: the unconfigured client gains `completeSetup`.
- `src/app/Onboarding.tsx`: two steps on the existing owners — `Screen` with TASK-025's pinned
  `clr-setup-header` + `clr-setup-progress`, one `Card` per step, design-system `Input` (Place name),
  `ChoiceGroup` (Gym setup), `Checkbox` in the shared `CheckboxGroup` (Equipment), `Progress` and
  `Button` in the pinned footer (Continue; Save setup / Try again with Back). The review is the existing
  `ListFrame` list: Place name, Gym setup, Equipment. A blank name is reported on the field itself
  (`errorText`). Committing/failed/refused states and the cache hand-off are unchanged, now through
  `completeSetup`. The goal section preview, Experience and Limitations steps and their copy are gone.
  No fixture controller or gallery code was copied.
- `src/dev/gallery-refinement-runtime.tsx`: the review app's sample draft is a full gym only.
- Test doubles: `src/test/user-data-double.ts` (`completeSetup` option, `setupCalls`,
  `committedForSetup`); `src/test/onboarding-double.ts` (`completeSetup`, a transcription of migration
  31's `complete_setup`, served at `/rpc/complete_setup`).
- `scripts/generation-reliability/release-evidence.mjs`: `buildUatPlan` takes an optional
  `setupDefaults`; given them, the sign-up `new_user` entry saves the setup defaults on a full gym.
  Without them the plan is unchanged (the committed release record was made with it).
- `PROJECT_MAP.md`: one paragraph on the setup commit's data flow.

### Tests added

- `src/state/v4-onboarding.test.ts` (the task check, 26 offline cases): AC-01 steps/titles/draft keys,
  name-follows-setup rule, what Continue requires, the rendered Equipment and Review steps under the
  pinned head with no retired question or hidden control, Back keeps edits, source uses only the shared
  owners; AC-02 strict commit without Experience, the six RPC arguments over the transcribed
  `complete_setup`, refusal of an Experience/blank payload before any request, every tier commits, Save
  setup → Home with Generate enabled and the cache onboarded, a fresh open stays Home; AC-03 a legacy
  profile at `/` and `/onboarding` lands Home with no write, a setup commit for a completed profile keeps
  every stored value, the transcription held to migration 31; AC-04 failed commit keeps Review, error and
  edits and retries the same payload, a refusal stores nothing and names only the equipment remedy;
  AC-05 primary in the pinned footer, Tab order place name → chosen setup → 16 equipment → Continue, step
  entrance uses the route motion that `motion.css` turns off under reduced motion.
- `e2e/v4/task-003-setup.spec.ts` (the backend task check, 4 cases, one namespaced user each, all deleted
  afterwards, generation refused at the network edge and counted zero):
  - JOURNEY-001 ENTRY-001: `/` sends the new athlete to Setup; Equipment then Review (Step 1/2, 2/2);
    Back keeps edits; the `complete_setup` request body has exactly the six arguments; the database read
    back as the athlete holds the place, its equipment, the defaults with their version,
    `experience_level` NULL and no limitation; Home with Generate enabled; reload and a direct
    `/onboarding` stay Home; Generate opens with no goal correction.
  - Recovery: a 503 on `complete_setup` keeps Review your setup with "Your setup didn’t save", the
    message and Try again; the database is unchanged and not onboarded; Back keeps edits; the retry saves.
  - AC-05 at 390×844 and 320×568: focus order, the gym setup as one radio stop, Continue/Save setup
    on screen and unobscured (also with the equipment scrolled to the end), keyboard Enter moves the
    steps, and under `reducedMotion: 'reduce'` nothing runs and nothing is blank.
  - ENTRY-002: a legacy athlete (via `complete_onboarding`: hypertrophy, confident, four sections, a
    `power` exclusion with a note, a place) opens `/`, `/onboarding` directly and reloads — Home every
    time, no Setup step ever drawn, Generate opens without a goal correction, no write attempted, and
    profile, limitations, places and equipment read back exactly as before.

### Old tests updated or deleted (for Eric's UAT)

They change because the approved REQ-003 removes the Goal, Experience and Limitations steps. No
saved-data or behaviour protection that still applies was weakened.

`src/app/Onboarding.test.tsx`

- Rewritten for two steps: "walks the five declared steps…" → "walks the two declared steps in order, and
  says why Continue is held"; "keeps every entered value when stepping back" (two steps, place name);
  "commits toAnswers(draft) once through completeOnboarding…" → "commits toSetupCommit(draft) once through
  completeSetup…"; the committing, failed-commit and refusal cases now use `completeSetup` and Save setup
  (the refusal is now an equipment refusal; it was a Pulling exclusion); U09 keeps the equipment half;
  TASK-025's cases read Step n of 2 and use Review as step 2; TASK-113's "every one of the five steps" →
  "both of its steps", review rows Place name / Gym setup / Equipment.
- Deleted (each drove a removed step): REQ-004 "is information, not a control…" and "lists the goal’s
  actual sections, follows a goal change…"; U17 "asks about ongoing limitations…", "says the note travels
  with a ticked movement…", "commits ticks as hard exclusions…"; the limitations half of U09. Settings'
  own tests still cover the limitations wording and checkbox behaviour.

Other unit tests

- `src/state/onboarding.test.ts`: "the draft a refusal leaves behind" (3 cases) uses the setup draft;
  "produce a payload for every tier and every Goal" → "produce a setup commit for every tier".
- `src/test/generation-reliability/onboarding-viability.test.ts`: sections 2–4 (the `complete_onboarding`
  RPC, still deployed for older clients) build the five answers directly instead of through the removed
  wizard reducer — same assertions; section 5 (the screen) now walks Setup over `complete_setup`.
- `src/test/generation-reliability/catalog-viability.test.ts`: "is not offered by onboarding" → onboarding
  offers no section at all.
- `src/test/generation-reliability/release-gate.test.ts`: the core-loop structure check reads Save setup
  and `experience: null`.
- `src/test/generation-reliability/release-evidence.test.ts`: one case added for the V4 `new_user` entry.

E2E specs

- Run here against a stub origin (not backend proof): `uat-batch-01` onboarding case; refinement
  `task-025` (5), `task-029` Setup equipment (6), `task-113-parity` screens (2; its intended-difference
  list now names Step 1 of 2, the Equipment/Place name/Gym setup labels and Continue), `task-118-parity`
  assets (2). The parity runs rewrote committed receipts under `evidence/refinement/task-113/` and
  `task-118/`; those were restored with `git checkout` and are not part of the candidate.
- Updated, not run here (they need the backend): `auth-boundaries`, `contained-shell` (heights now
  measured on Review's Save setup/Back and Equipment's Continue), `settings-locations` ENTRY-013 (renamed
  "onboarding equipment: box, label, Space, Save setup, reload"; its limitations half moved out of setup,
  and it now asserts setup stored no limitation), `core-loop` (paid canary: walk, `experience` NULL, pool
  = setup defaults; asserts the owner mirror's goal is the defaults' Balanced), `generation-browser-new-user`
  (goal Balanced, setup-default sections), `generation-deployed-matrix` (walk; plan given
  `setupDefaults`), `design-0143/accessibility` (both steps), `design-0143/entry-forms` (the two onboarding
  evidence cases: Experience/Goal/Limitations shots removed, the checkbox-mark probe now on an equipment
  box, the place name probed as a framed field, progress 10 of 20 segments per step).
- Left unchanged: `e2e/design-0143/task-040-entry-settings.spec.ts` (0.9.7 BEFORE evidence excluded from
  every run on 0.14.3; TASK-004 precedent).

### UAT items

- Title kept "Set up CLEAR" (the AC's "existing pinned title"); the gallery fixture says "Setup" in both
  its baseline and proposal.
- Equipment kept as the shipped checkbox rows (U09; same as Settings' place editor and A3 TASK-113's
  labelled parity) where the gallery draws ticked chips.
- Place name starts empty and takes the gym setup's name when one is chosen, until the athlete types
  (the gallery fixture prefilled "Building gym").
- Labels: Continue, Save setup, Try again (existing retry), Back; review rows Place name, Gym setup,
  Equipment. No header back button (the gallery's was "Back to gallery").
- The removed goal step took the outdated "Change them later in Settings." copy (TASK-004 UAT item).
- Round 7's static gallery Setup part now reads "Step 1 of 2 · Equipment" (it counts
  `ONBOARDING_STEPS`).
- Generate shows "Goal / Balanced" for a new athlete; Generate is TASK-005/006's.

## Failures and corrections

- First task-test run: reading checkbox labels with `closest('label')` gave `undefined`; compared the
  checkboxes by accessible name instead.
- Typecheck: a test fixture used a non-existent `IncompatibleChoice` kind; an unused import.
- `onboarding-viability`: the direct legacy-answers builder sorted every preset into enum order; the old
  reducer kept a preset's own order (`conditioning`). Fixed to keep the preset order unless a section is
  added.
- `release-evidence`: making `setupDefaults` required broke the committed-record check (that record was
  made with the pre-V4 plan). Made it optional; the V4 entry is tested on its own.
- The backend spec cannot run here, so a temporary synthetic harness ran its four flows in a real browser
  against stubbed REST routes on its own Vite server with placeholder public env, under the host lock.
  Run 1: 3 of 4 passed; the reduced-motion "nothing blank" check flagged the native checkbox inputs,
  which are transparent by design (U09) — excluded as TASK-004 does. Then 4/4, and 8/8 with
  `--repeat-each=2` after hardening: a direct-open helper that waits for the new document's load (a URL
  check could otherwise read the old address), the "Setup shown" flag kept in `sessionStorage` across
  documents, equipment readback sorted in JS. The harness and its results were deleted.
- Mutation checks on `v4-onboarding.test.ts` (each restored and confirmed with `cmp`): commit carrying an
  Experience → 8 failed; a hidden third step → 10 failed; setup refusal offering "turn off" → 3 failed;
  a setup change overwriting a typed name → 1 failed; a failed commit marking the cache onboarded → 2
  failed.

## Verification (exact)

- `npm ci` — exit 0 (first, in the worktree).
- `npx vitest run src/state/v4-onboarding.test.ts --passWithNoTests=false` — 26 passed.
- `node …/v2.mjs with-lock -- npx playwright test e2e/v4/task-003-setup.spec.ts --project=mobile` — exit 0,
  4 skipped (no backend here). Not completion evidence; the controller's run with `.env.runner.local` is.
- `npm test` — exit 0: 282 files, 6582 passed, 10 skipped (TASK-002's backend cases).
- `npm run typecheck` — exit 0. `npm run lint` — exit 0, 0 errors, 175 warnings (base 175; the only touched
  file with warnings, `src/dev/gallery-refinement-runtime.tsx`, has the same 9 as base).
- `npm run lint:ds` — exit 0. `npm run build` — exit 0. `npm run gen:types -- --check` — exit 0, types
  current.

## Open assumptions and cross-task notes

- The backend spec needs migration 31 (`complete_setup`), which the running summary records as applied
  on the hosted test backend.
- `completeOnboarding` (client) and `complete_onboarding` (RPC) remain for older clients; the product
  screen no longer calls them.
- A future deployed-matrix run against a V4 deployment produces a `new_user` entry with the setup
  defaults; committing that record will need the committed-record test to build its plan with
  `setupDefaults`.
- The legacy `src/state/settings.ts` Goal correction (Home quick start, Generate) is untouched; a V4
  athlete always has goal `balanced`, so it does not reach them.

## Next action

Controller: run the brief's commands with the disposable backend (the e2e spec is the real proof), then
the independent review. Eric's UAT covers the items and updated tests above.
