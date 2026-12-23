# TASK-019 · #825 · Read weekly and comparable progress

AC-048–050 and JOURNEY-019 on v2/clear-hyrox-20261222/task-019-a1.
Use CalendarData for owner activity and weekly credit, then project active
measurements onto TrainingProgress. Distinguish conventions by exact exercise
labels, the only convention information recorded. No external changes.
npm ci installed 262 packages with 22 audit findings. Next add mobile proofs.

Added the local paused and hosted mobile specs first. The Progress slot uses
CalendarData, TrainingProgress and a scoped replacement for its broad picker.
Exact purpose and inclusive actual dates filter observations independently of
scheduled credit. Manual pace takes precedence, with conversion to min/mi.
First typecheck caught a case-insensitive import collision between Progress.tsx
and progress.ts. Renamed the helper progress-observations.ts. Typecheck and
changed-file ESLint then passed. Browser proof awaits the V2 lock.

## Worker results

First locked mobile run failed because a pace assertion targeted all three
chart tables. Scoped it to min/mi. The rerun passed 1 offline case and skipped
1 hosted case. Reconciled each measurement with its calendar credit by ID,
retaining out-of-range credit once, and expanded date and navigation checks.
Final npm run typecheck, node_modules/.bin/eslint src/app/hyrox/Progress.tsx
src/app/hyrox/progress-observations.ts e2e/hyrox-progress.spec.ts and git diff
--check passed. V2 with-lock with inert synthetic public inputs and CI=true
ran npm run e2e -- --grep @hx-progress --project=mobile --retries=0 --reporter=line
with 1 passed and 1 hosted skipped in 6.0s. The 320×480 test covers retry,
touch, keyboard, comparable pace, distinct load labels, gaps and axe.
No earlier tests or shared owners changed. No new motion.

The shared picker suppression depends on the TrainingProgress card structure,
guarded by an assertion that no second run picker is exposed. The schema has
no independent per-hand flag. Use distinct labels for different conventions.
Controller to verify the real synthetic owner, goal edit, correction and void
against the dedicated backend, plus full checks and independent review.
