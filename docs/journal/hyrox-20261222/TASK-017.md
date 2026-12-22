# #823 · TASK-017 · Inline written workouts

In v2/clear-hyrox-20261222/task-017-a1 connect the existing Workouts slot to
all 27 current strength recipes. Keep family, variation and minutes in the
overview URL and preserve the assigned plan and recorded credit. Read the
brief, handoffs, project instructions and referenced gallery behavior.
npm ci --no-audit --no-fund installed 262 packages. No external changes.
Next check recovery and navigation on the real guarded route before wiring
the shared picker.

Added route tests first. npm test -- src/test/hyrox-library.test.tsx failed
11/11 as expected against the Scheduled count placeholder. Added mobile
@hx-library checks for the catalog matrix, navigation and guarded owner
isolation. The authenticated case needs controller verification.

Library.tsx now uses the current catalog and assignedWorkout without any
track dose or data writer. The shared selector controls the overview query.
A local focus handler and inert collapsed region support keyboard use.
The 11 route tests, npm run typecheck, changed-file ESLint, npm run lint:ds
and git diff --check passed. Locked CI mobile run with inert public config
passed five, skipped the hosted case and failed the short phone appearance
assertion. The in-card separators deliberately extend into the padding
(src/styles/shell.css). The screenshot showed readable, inset content.
Corrected this new appearance measurement to check each movement and dose
inside the recipe bounds and the page against the phone width. No pre-existing
tests changed. Next repeat mobile verification.

The second locked run passed five, skipped the hosted case and failed the
collapsed-group lookup. The trace showed inert on the hidden region while
the role query still matched the controls. Mirror the collapsed state to
aria-hidden and also check that Tab skips those controls. The shared owners,
their expansion and reduced-motion behavior are unchanged.

Final local checks on the edited files passed.

- V2 with-lock, CI=true and process-only inert public configuration,
  npm run e2e -- --grep @hx-library --project=mobile --retries=0 passed
  all six local cases in 25.6s. One hosted case skipped without a backend.
  Clear 390×844 and Mono 320×480 cover touch, keyboard, scrolling, larger
  labels, reduced motion and axe. All 27 current IDs, revisions and ordered
  movement and dose rows matched the bench source. Browser Back and Forward,
  explicit tab return, reload, duplicate-minute recovery and signed-out
  protection passed.
- npm test -- src/test/hyrox-library.test.tsx passed 11/11.
- npm run typecheck, npx eslint src/app/hyrox/Library.tsx src/test/hyrox-library.test.tsx
  e2e/hyrox-library.spec.ts, npm run lint:ds and git diff --check passed.

An empty child value denotes the picker's reset state. Duplicates and invalid
descendants never pick a default recipe. No service access or external writes.
Next the controller should run the two-owner case on the designated backend
to verify policy and unchanged saved track and activity rows, full verification,
review and delivery. Owner UAT should check Full body C 60 min and reopening
the collapsed selector on a short phone.
