# TASK-008 · Trusted lift correction readback

Issue #933 on `v2/clear-mobile-preview-20261224/task-008-a1`. Exercise AC-081 and
AC-082 on Previous workouts at 390 × 844 and 320 × 568. Use TASK-004 for normal
sessions, scoped setup, access denial checks and verified cleanup. No shared
fixture, application, GitHub or service changes by the worker.

Added the two trusted cases in `e2e/clear-p2-trusted-lift.spec.ts`. Start with
TASK-001’s bench press at 60 kg for 5 sets and dumbbell strict press at 15 lb
per hand for 2 sets, 45:00, About right, 132 bpm. Correct to 135 lb for 4 sets
and 8 kg per hand for 3 sets, 47:30, Too hard, 141 bpm. Compare the complete
owner row and reopen the form after reload and a session switch. Check for
scanner controls, worker creation and reader traffic without saving raw artifacts.

`npm ci --no-audit --no-fund` installed 276 packages. Next run the mobile
selection without credentials and check types and lint. Live verification
requires the controller’s isolated target.

## Worker verification

The PRE-001 Node launch probe under `v2.mjs with-lock` succeeded for Chromium
and both executables. Under the same lock,
`npx playwright test --project=mobile --grep "@clear-p2-trusted-lift" --trace=off`
selected both phone cases and skipped both because this worker has no trusted
credentials. Zero passed. `npm run typecheck` and
`./node_modules/.bin/eslint e2e/clear-p2-trusted-lift.spec.ts` passed.

No worker check failed or needed a correction. No open product decisions.
The controller must run both cases against the approved isolated service and
check the candidate independently. Owner readback, access denial, scanner
absence and cleanup remain unverified here. No physical device claim.
