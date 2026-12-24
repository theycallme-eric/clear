# TASK-009 · #859 · Edit a training day

On `v2/clear-hyrox-phone-20261223/task-009-a1` stage schedule changes from the protected Day screen with the shared calendar and duration choice. Preserve locks, dose, originals and retry behavior. This task-owned record satisfies the journal requirement for this body.

The authenticated editor is EditSlot with EditPlanStrength. DayEditDialog is the gallery demo. Added mobile tests first for the calendar, future dates, insets, scaled text, keyboard focus and preserved caps. npm ci installed 262 packages and reported 22 audit findings. No dependency or external service changes. Next verify the baseline and wire the controls.

## Integration and checks

- The Day pencil now has the accessible name Edit day. The dialog uses CivilDateField with the track's local today, activation date through the day before the race, and the existing draft validation for occupied or unavailable destinations. EditPlanStrength keeps the inline catalog choices and uses SegmentedChoice for duration. The shared fill and check follow selection, resolving immediately in reduced motion. AppDialog retains entrance, dismissal and focus return. The FittedScrollRegion body shrinks inside the safe visual viewport.
- Changed hyrox-day-edit.spec.ts for the Edit day label and calendar buttons in place of native date inputs. Race day is disabled before selection. Occupied and away dates still produce validation alerts. Added blocked Save for invalid minutes, conflict review of entered minutes, calendar Escape and Cancel, dose caps and action bounds. No other test or gallery edits.
- All browser checks use `node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock --`. PRE-003's exact executable check and Chromium launch/close passed. Local Playwright uses the synthetic CRT harness public placeholder and invalid origin via process variables. No service credentials.
- The initial `node_modules/.bin/playwright test --project=mobile hyrox-day-edit.spec.ts --grep 'split previews' --timeout 10000` waited on the lock and ran against the first implementation. One failure at the bottom inset check. The test's simulation lost to the open dialog selector, measuring 452 instead of at most 446. Matched specificity and added an assertion that a rejected calendar edit keeps the trigger in view beside its error. The next check is the whole mobile file.

## Result

- One full-file command waited 120 seconds for the shared lock and exited without tests. Retried unchanged after the other run. Five passed, one hosted skip and one failure with the same 452 reading. Equal specificity still depended on when the route CSS loaded. Set explicit test-only overrides and verify computed 18px button text and the 34px bottom inset before testing action positions. Scale the actual label tokens since root font scaling alone leaves those fixed sizes unchanged.
- `node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock -- env VITE_SUPABASE_URL=https://synthetic-crt-field.supabase.invalid VITE_SUPABASE_ANON_KEY=synthetic-crt-field-public-placeholder node_modules/.bin/playwright test --project=mobile hyrox-day-edit.spec.ts` passed 6 in 6.7 seconds, zero failures. The hosted account isolation, completion undo and performed observations test skipped without the controller backend. `npm run typecheck`, `npm run lint -- --quiet` and `git diff --check` passed on the candidate.
- No open product decisions. Preserved rest-day additions, shared occurrence rules and the independent undo path. No schema or GitHub changes by this worker. Controller to verify the hosted case with zero skips and run the remaining gates. Simulated insets and mobile Chromium leave physical Safari keyboard behavior and visual acceptance for owner UAT.

## Repair 1

The controller reported 7/7 mobile passes including the hosted case on the first candidate. Its full suite caught the app-side scrollIntoView in EditSlot at src/test/design-system-0.9.7.test.tsx:214. Removed that layout effect and alert ref. CivilDateField returns focus to the date trigger next to the alert inside FittedScrollRegion. No tests changed. `npm test -- src/test/design-system-0.9.7.test.tsx` passed 14/14. `npm run typecheck` and `git diff --check` passed. The first locked mobile rerun timed out waiting for the host after 120 seconds. Retried without edits.

The same locked `node_modules/.bin/playwright test --project=mobile hyrox-day-edit.spec.ts` command with the synthetic environment above passed all 6 local tests in 6.8 seconds, including the narrow-phone alert and focus checks. The hosted case skipped without controller credentials. Next the controller should reverify the repaired candidate including that case and the full suite.
