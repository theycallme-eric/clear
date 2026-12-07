# TASK-006 — Generate Focus/Recovery/Anchor/Intensity integration on /generate (#770, UI-D03)

Body `clear-workout-v4-20261203`, attempt 1, base `4b5f25b7`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-006 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-006 / AC-V4-006-01 … 05, completion owner of JOURNEY-003 (`/generate` → `/review`). It adopts
gallery clear-workout-v4 @ `dbaacf3`, state UI-D03 (returning and first variants), on the real route:

- A returning athlete's existing interactive Focus value opens the shared focused dialog
  (`LoggingOverlay`, `src/ui/logging-overlay.tsx`). Its X is named **Close focus**.
  - Normal offers Upper body, Lower body, Full body and Power. Recovery offers only Upper body,
    Lower body and Full body.
  - Choosing a focus commits focus and mode together. Closing cancels a mode switch that was not
    committed.
  - There is no detached Change focus and no Power-Recovery combination.
- A first or no-history athlete still chooses the Anchor explicitly before Generate workout is
  enabled. A returning athlete keeps the collapsed recommended Focus with a one-workout override
  (REQ-024 / AC-R024-08).
- Intensity stays the 1–10 slider titled Intensity, with its value text and no helper or
  explanation. Place, Time available and Notes stay. The obsolete intensity-description code is
  removed along with the text.
- The request carries what is displayed (focus, recovery, intensity, place, time, notes) through the
  TASK-005 contract, and Review shows the same focus and recovery. Old records stay readable.
- Focus moves to Close focus when the dialog opens and back to the Focus value when it closes.
  Reduced motion is inherited from the shared dialog. A failed generation keeps the athlete on
  `/generate` with the existing error and their inputs.

## Changes

- `src/ui/logging-overlay.tsx` (shared owner): adds the gallery's optional `closeLabel`. The default
  is still `Close log`. Opening focus now finds the X by its place in the header
  (`.clr-logging-overlay__head button`) rather than by its name. No other consumer changes.
- `src/app/Generate.tsx`:
  - The Goal/Focus summary is now one composition. The non-presentation branch, with its detached
    `Change focus` button and paired Recovery chip, is gone; the product always mounts the Round 7
    presentation.
  - The Focus value (`TextAction.clr-v4-focus-value`) has `aria-haspopup="dialog"` and opens the
    `LoggingOverlay`. The overlay's title is `Focus`, or `Recovery focus` while Recovery is switched
    on in it. `closeLabel` is `Close focus`.
  - Inside the overlay:
    - a `ChoiceGroup` of the focuses Normal or Recovery allows;
    - the Round 7 Recovery chip, which switches the dialog's own mode (uncommitted);
    - while an override is in force, `Use the recommended focus` (REQ-007's way back).
  - A choice commits `withRecovery` and `withOverride` together. Choosing the recommended focus
    clears the override.
  - Closing (X or Escape) leaves the draft unchanged. `onAfterClose` returns focus to the Focus
    value by id.
  - A committed Recovery is said in the Focus value itself (`Lower body · Recovery`). Its accessible
    name is `Lower body · Recovery, change focus` (label in name). The existing Recovery note (U29)
    stays under the summary.
  - With nothing to recommend, the Anchor field is unchanged except that under Recovery it draws only
    the three body anchors. Power was drawn disabled before.
  - The intensity note paragraph, `intensityHint`, `intensityNoted` and the `clampIntensity` and
    `intensityNote` imports are removed. The slider keeps no description, as before.
- `src/state/generation-form.ts`: `intensityNote` is removed (the "… works at …, so … is composed as
  …" text). The `POWER_REFUSAL` doc is updated.
  - `clampIntensity` stays, because Home uses it.
  - The request contract, `requestFrom`, `withRecovery`, `withOverride`, `intentFrom` and
    `draftFromRequest` are unchanged.

## Tests

- New `src/app/generate-v4.test.tsx` (22 cases, AC-V4-006-01 … 05):
  - The dialog: its name, its X, the 4/3 choices, and the commit and cancel paths, including X and
    the native `cancel`.
  - Switching a committed Recovery back.
  - The recommended Power under Recovery.
  - Source-level reuse of the shared owners.
  - First and stale explicit Anchor.
  - The first-workout Recovery Anchors.
  - Override and restore.
  - The bare Intensity block, before and under Recovery.
  - The obsolete-code removal.
  - The exact request body, then Review's Anchor, Goal and Intensity.
  - A Power request matrix (histories × addresses × edits never yield Power with `active_recovery`).
  - Every legacy goal × focus record readable by `reviewBriefing`, and `draftFromRequest`'s
    drop of an old Recovery Power.
  - Focus moves to Close focus and back on close and on a choice.
  - No own motion.
  - A failed run keeps `/generate` and every input.
- New `src/ui/logging-overlay-close-label.test.tsx` (2 cases): the default `Close log`; a custom
  `Close focus` that gets the opening focus, closes, and returns focus to the opener.
- New `e2e/v4/task-006-generate.spec.ts` (the task check; 6 cases, mobile project). It is
  synthetic and contained, on the real routes:
  - The session, profile, places and history are intercepted.
  - The generation test double answers `generate-workout` from the request itself, or refuses it.
    Nothing is forwarded or metered, and nothing is written.
  - Without public Supabase env it serves its own Vite with placeholders, as the refinement specs
    do. With the controller's env, the same interception answers every request.
  - The cases:
    - ENTRY-004 at 390 and 320: the dialog and its focus, the cancelled switch, the commit, the
      slider by keyboard, place, time and notes. The request body is exact, and Review reads
      Anchor `Lower body`, Goal `Active recovery`, Intensity `8`. axe runs with the dialog open
      and on Review.
    - ENTRY-005: the explicit Anchor, and Recovery's three Anchors, ending on Review.
    - A recommended Power under Recovery, with a real Escape cancelling.
    - Keyboard and reduced motion: at rest at once, nothing blanked, focus return.
    - A failed generation at 320, with Cancel returning every input.
- Mutation checks, each restored and confirmed with `cmp`:
  - Committing the dialog's mode on close fails the two cancellation cases.
  - Offering Power under Recovery fails the two Recovery-choice cases.

### Older tests updated or deleted (for Eric's UAT)

Each asserted the inline disclosure, the Power chip disabled under Recovery, or the intensity
sentence, which REQ-006 / UI-D03 replace. Each was rewritten to the dialog; nothing was skipped.

- `src/app/Generate.test.tsx`:
  - Composition "puts Goal and Focus first …" now expects Recovery inside the Focus dialog, not the
    card.
  - REQ-004 "opens on the recommended Focus …" and "takes no Focus from the URL …", and REQ-006
    "reads again on Retry …" and "keeps a Focus already chosen by hand …", read the Focus value
    instead of a bare text or an inline override chip. The closed dialog also names the focuses.
  - REQ-005 "recommends on the next visit …" checks `aria-haspopup` and a closed dialog, where it
    checked `aria-expanded=false`.
  - REQ-007 block:
    - "reveals the four choices under Change focus …" became "opens the four choices in the Focus
      dialog …".
    - "restores the recommendation on dismissing the choices with the Focus control" became "… on
      choosing the recommended Focus again". Closing no longer drops a committed override.
    - Added "keeps the override when the Focus dialog is closed without a choice".
    - The reload case now expects the dialog collapsed; before, the choices reopened.
  - REQ-008 block:
    - "… says it is composed at 1–3" became "… and no intensity explanation".
    - "keeps Power visible and disabled, with the refusal in text" became "offers no Power under
      Recovery …".
    - "clears a recommended Power rather than substituting it …" became "never substitutes for a
      recommended Power …", in the dialog.
    - Added "asks for another Anchor when a Recovery address meets a recommended Power".
    - The cancel, switch-off and fresh-visit cases use the dialog. Switching off now needs a
      choice.
  - REQ-009: `composeRecoveryOverride` goes through the dialog. Recovery is read from the Focus
    value text.
  - U26 "guides again when Recovery clears a chosen Power …": Power is no longer drawn under
    Recovery.
  - U29 block: "Recovery works at 1 to 3, so 7 is composed as 3." is asserted absent (it was asserted
    visible). The disabled-Power check is removed. Switching off goes through the dialog.
  - TASK-024 block:
    - AC-C51-01 and AC-R024-01 read the dialog's radio group and commit Recovery with the focus.
    - AC-R024-02 was renamed "… a keyboard control that opens the Focus dialog …". It checks
      `aria-haspopup`, where it checked `aria-expanded`/`aria-controls`. Space reopens the dialog,
      and the way back is the dialog's button.
    - AC-R024-08 checks "collapsed" as no dialog and no radio.
  - TASK-119 decision-4 block was renamed "a committed Recovery stays in view". Recovery is now
    in view as the Focus value text plus its note, where before a pressed Recovery chip stayed on
    the closed card.
- `src/test/goal-focus-journeys.test.tsx`: journeys 2, 5 and 6 use the dialog. Journey 6 asserts
  Power is not offered under Recovery; before, pressing a disabled Power chip changed nothing.
- `src/state/generation-form.test.ts`: "says what the Goal makes of the choice, Recovery's gentle
  ceiling included" (`intensityNote`) is deleted. It is replaced by "describes nothing about the
  choice: no intensity-description function remains".
- `src/app/Home.test.tsx`: "states the last request once …" reads the Focus value, not
  `getByText('Upper body')`. "recovery: says the last one was Recovery …" reads `aria-haspopup`
  and the dialog's Recovery chip.
- E2E:
  - `e2e/refinement/task-024.spec.ts` (local-only refinement proof; run here, 6 passed): the
    returning, keyboard/reopen and failure journeys drive the Focus dialog. Recovery stays in view
    as the Focus value, and the intensity note is asserted absent.
  - `e2e/design-0143/entry-forms.spec.ts` (backend capture lane, **not run here**):
    - The `recovery-override` shot now expects no slider description and no Power under Recovery.
      Before, it expected the composed-as description and a disabled Power with a `not-allowed`
      cursor.
    - The `focus-override` shot uses the dialog.
  - **Not updated, flagged:**
    - `e2e/refinement/task-119-parity.spec.ts`, case `screens`. It reads Round 7's inline
      disclosure and the pressed Recovery chip. It already disagreed with the route after TASK-005:
      its intent expects the Goal `Strength`, and the route reads `Balanced`. Running it rewrites
      A3 TASK-119's committed evidence receipts, so it was neither run nor edited. Retire or redo
      it against UI-D03.
    - `e2e/design-0143/task-040-entry-settings.spec.ts` is 0.9.7 BEFORE evidence and is excluded
      on 0.14.3, as TASK-004 left it.

## Look and behaviour items for Eric's UAT

- The Recovery switch inside the dialog is the Round 7 Recovery chip ("Recovery session", pressed
  with a tick). The gallery shows a quiet text button that flips between "Recovery session" and
  "Normal session".
- First-workout athletes keep the inline Recovery chip beside the Anchor chips. The gallery opens the
  Recovery focus dialog from a quiet "Recovery session" button. Under Recovery, the Power Anchor is
  not drawn.
- The U29 note "A lighter workout, for today only. Power isn't offered for recovery." stays under the
  summary while Recovery is committed. The gallery shows no note.
- "Use the recommended focus" stays inside the dialog while an override is in force, as REQ-007's
  way back. The gallery has no such button. Choosing the recommended focus again does the same.
- "Lower body · Recovery" wraps to two lines at 390 wide.
- Review states Recovery as "Goal: Active recovery" (its existing label), while Generate says
  "· Recovery".
- In the dialog, arrow keys in the radio group select, so they commit and close at once. This is the
  shared ChoiceGroup's selection-follows-focus, as in the gallery. Tab then Enter commits a chosen
  one.
- Generate no longer says that Recovery composes a requested intensity at 1–3. Review's Intensity is
  the effective number.
- No gallery specimen was added to `src/dev/gallery-registry.tsx` for `closeLabel` (this repo has
  no V4 gallery; the accepted V4 gallery source used it). Its only consumer is `/generate`, and its
  two cases are in `src/ui/logging-overlay-close-label.test.tsx`.

## Failures and corrections

- After the change, 37 older unit cases failed, all listed above, plus 2 in `Home.test.tsx` that
  surfaced in the first full `npm test`. All were rewritten to the dialog.
- The first `closeLabel` test expected the dialog gone immediately. The shared Dialog plays its 200 ms
  exit first, so the test now waits for it.
- jsdom has no Escape-to-`cancel`. The unit test dispatches the native `cancel`, and the real Escape
  key is pressed in the e2e spec.
- `IconButton` wraps its `<button>` in a span, so the opening-focus selector is a descendant
  selector.
- The scratchpad is shared with the parallel TASK-008 worker. Later logs were prefixed `t006-` to
  avoid clobbering.

## Verification (exact)

- `npm ci`: exit 0.
- `npx vitest run src/app/generate-v4.test.tsx src/ui/logging-overlay-close-label.test.tsx`:
  17 failed and 7 passed before the implementation; 24 passed after.
- `npx vitest run src/app/Generate.test.tsx`: 131 passed. With `generate-v4.test.tsx`: 153
  passed.
- `npx vitest run src/test/goal-focus-journeys.test.tsx src/state/generation-form.test.ts
  src/app/generate-echo.test.tsx`: 145 passed. `src/app/Home.test.tsx`: 43 passed.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-006-generate.spec.ts
  --project=mobile`: 6 passed, run three times. The last run was on the final tree. These are
  synthetic, not skipped.
- `node …/v2.mjs with-lock -- npx playwright test e2e/refinement/task-024.spec.ts --project=mobile`:
  6 passed. This was run only to check the edits to that spec.
- `npm test`: exit 0, 285 files, 6615 passed and 10 skipped (TASK-002's backend cases). The first
  run had 2 failures in `Home.test.tsx`, which were then fixed.
- `npm run typecheck`: exit 0. `npm run lint`: exit 0, 0 errors and 175 warnings (base count; none
  in touched files). `npm run lint:ds`: exit 0. `npm run build`: exit 0.
  `npm run gen:types -- --check`: exit 0, types current.
- Captures from the e2e run were inspected locally at 390 and 320: Generate returning, the Focus
  and Recovery focus dialogs, the composed Recovery draft, the first workout and Review. They match
  the UI-D03 captures' composition. They are not committed.
- Not run: the backend e2e lanes, `entry-forms.spec.ts`, `task-119-parity.spec.ts`, any paid
  generation, and any deployed function.

## Open assumptions

- The first-workout flow keeps the delivered inline Anchor + Recovery chips. Only the returning
  Focus value opens the dialog, as AC-V4-006-01 words it [inferred from "a returning athlete opens
  …"].
- The `?recovery=1` address meeting a recommended Power is a Recovery draft with no focus. It falls
  back to the Anchor field with the three body anchors, as before (no substitution).

## Next action

The controller runs the brief's commands and the independent review. The UAT items above go to Eric.
