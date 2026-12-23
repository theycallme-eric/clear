# TASK-013 · #819 · Save a staged day edit

Implement AC-033–035 through the Day EditSlot, authenticated activity adapter and AppDialog. Mobile only. The controller owns hosted checks and delivery. npm ci --no-audit --no-fund passed. Next, verify focused mobile tests fail before implementation.

## Worker verification

Added e2e/hyrox-day-edit.spec.ts before the editor. The first run timed out waiting for the host lock, so there is no pre-implementation test result. Implemented EditSlot, edit-plan.ts, EditPlanStrength and edit-plan.css within the assigned lane. The gallery's local FlexState commit cannot persist authenticated records. Reused its IconButton, AppDialog, Input, Chip and shared styles with the typed schedule and activity adapter. Edit opens AppDialog and dismissal inherits its exit, immediate under reduced motion. No shared registration, hosted, GitHub or workflow changes.

The first available offline mobile run failed both local cases. Native Tab passed the last enabled action into browser chrome, and the growing dialog pushed Save outside the viewport. Wrapped keyboard boundaries and contained the fields in FittedScrollRegion. With the V2 host lock and inert local browser configuration, npm run e2e -- --grep @hx-day-edit --workers=1 --timeout=15000 passed 2 local cases, skipped 1 hosted case without credentials. Added shared-occurrence, signed-out and matched outside coverage. npm run typecheck, node_modules/.bin/eslint src/app/hyrox/{EditSlot.tsx,EditPlanStrength.tsx,edit-plan.ts} e2e/hyrox-day-edit.spec.ts and git diff --check passed.

Migration 035 accepts only track-linked voids in an edit. As agreed with the controller, each unmatched undo is staged exclusively and saved via one revision-checked void. Combined linked undos and schedule changes use one edit. No sequential writes. Shared moves detach only the moved occurrence from its original anchor. A stale source or changed credit requires explicit cancel and reload. Unrelated revisions can be reviewed and retried in place. No prior tests changed.

The expanded run first timed out on the host lock. Retried unchanged via V2 with-lock and inert local configuration. npm run e2e -- --grep @hx-day-edit --workers=1 ran mobile only, 4 passed in 12.5s and 1 hosted case skipped because the worker has no test service. Next, controller verification of all five including owner, second user, atomic save, retained observations and reload against the dedicated test backend, then full checks and delivery.

## Repair 1

Controller verification reported all five focused mobile cases passed, then the standard design-system check rejected the direct scrollIntoView call in EditSlot. Added mobile assertions before the fix for visible, focused failure feedback, Tab to Review latest and reverse navigation from the review message. Focus the relevant message with tabIndex -1 inside FittedScrollRegion and wrap Shift+Tab from the first message. No shared contract or prior assertion changed.

npm test -- src/test/design-system-0.9.7.test.tsx passed 14/14. npm run typecheck, node_modules/.bin/eslint src/app/hyrox/EditSlot.tsx e2e/hyrox-day-edit.spec.ts and git diff --check passed. Under V2 with-lock with inert local browser configuration, npm run e2e -- --grep @hx-day-edit --workers=1 passed four mobile cases in 12.2s. The worker skipped the hosted case without credentials. Next, controller re-verification including the hosted case and full suite.

## Repair 2

Controller review d4c14788fe09 identified AC-035 focus loss after both queries reload. Added delayed track responses to confirm the old button unmounts. The pre-fix Save test failed with the replacement button inactive. The controller authorized only the day focus wrapper and import in Hyrox.tsx via edit-return-focus.json. EditPlanFocus and edit-plan-focus.ts retain a single track-specific request across loading views under the owner and date keys. EditSlot consumes it on mount if no other control has focus. Leaving the day drops the request.

The first rerun passed Save and navigation. The Review latest dismissal case timed out on a Save tap intercepted by the page. It passed with unchanged assertions on rerun, a possible flake. The initial context ref mutation was rejected by lint. Moved the request and consumption methods into the provider. npm run typecheck, node_modules/.bin/eslint src/app/Hyrox.tsx src/app/hyrox/{EditSlot.tsx,EditPlanFocus.tsx,edit-plan-focus.ts} e2e/hyrox-day-edit.spec.ts and git diff --check passed. V2 with-lock and inert browser configuration, npm run e2e -- --grep @hx-day-edit --workers=1 passed six mobile tests in 16.1s. One hosted case awaits controller verification. Account changes rely on the owner-keyed remount. Navigation away and return was exercised in the browser. Next, controller verification and review.
