# TASK-007 · Manual lift correction in the phone sample

Issue #932 on `v2/clear-mobile-preview-20261224/task-007-a1` covers AC-071,
AC-072 and JOURNEY-007. Verify correction, reopen and reset through Previous
workouts in the existing standalone sample. No app, shared fixture or external
changes. No existing tests changed.

`npm ci --no-fund --no-audit` installed 276 packages. The host-locked PRE-001
probe verified both executables and launched Chromium. Added two local-only
cases in `e2e/clear-p2-sample-lift.spec.ts` using the TASK-002 build and the
TASK-008 correction values. Next run the focused selection. Reduced viewport
height models keyboard space. Physical keyboard observations remain pending.

## Verification checkpoint

The first host-locked `npx playwright test --project=mobile --grep "@clear-p2-sample-lift" --trace=off`
run failed both cases. Multiple catalog movements say “Per hand”, so the
assertion now checks that label on the strict press itself. The next run failed
both cases. Control+A moved the caret before the time on this host, and the
short phone partially clipped that input after resize. Selecting the text with
Playwright before typing fixed replacement. With scrollIntoViewIfNeeded the
390 × 844 case passed, but the 320 × 568 case still showed a 0.993 visibility
ratio. Center the field before tapping and retain full visibility checks.
`npm run typecheck` and `./node_modules/.bin/eslint e2e/clear-p2-sample-lift.spec.ts`
passed before this centering adjustment. Next verify both phone cases again.

## Result

Centering before focus still left the short phone at 1/2 cases passing.
A second diagnostic run also passed only 390 × 844. Measuring the field and
scroll region located 0.28125 CSS pixels of the time input below the bottom
edge. The test now waits for the resized dialog to fit and centers each field
after tapping it. The full visibility assertion remains in place.

The same locked `npx playwright test --project=mobile --grep "@clear-p2-sample-lift" --trace=off`
passed 2/2 in 7.3 seconds without skips. At 390 × 844 and 320 × 568 the cases
used 636 and 360 pixels of remaining height respectively. Both proved touch
scroll movement, keyboard input, numeric and decimal hints, independent
weights, units and set counts, time, effort, average HR, save, reopen and
refresh reset. No reader request, scanner control or worker was observed.
Axe passed on entry, during correction, on reopen and after reset.
`npm run typecheck` and `./node_modules/.bin/eslint e2e/clear-p2-sample-lift.spec.ts`
passed again. No open product questions. Next, controller checks and
independent review. Native phone keyboards and Safari remain unverified.
