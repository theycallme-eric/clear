# TASK-006 · Scheduled day · #856

Base 8bebbe26. Use the existing month, summary and week on Plan to reach Day with independent required credit. Preserve the track clock, explicit URL context, Home and the Day picker. This task-owned note satisfies the daily journal requirement. No external writes.

npm ci installed 262 packages with 22 audit findings. Updated e2e/hyrox-calendar.spec.ts first with action A, key placement, focus, track-local date and checkoff reversals. Next verify and wire the shared owners.

## Shared calendar and checks

- AC-011 and JOURNEY-006 keep the protected account screen, track clock, URL selection and attached tabs. PlanCalendar owns action A, its persistent native focus target and full-width SessionRow. The date action changes views immediately in every motion setting. The same gallery-hyrox-plan module renders these owners through the existing barrel. Kept the picker's own navigation. Removed the obsolete Today taps and Month chip selector from the calendar spec. No change to the Home heading.
- AC-012 uses the existing occurrence projection and required-only dayStatus. SessionRow supplies its descriptions directly. MonthCalendar distinguishes the track-local numeral from selection and groups the keys under the grid. Existing frames, skin roles and glyphs remain. The synthetic route test changes credit through real Day controls in both directions and verifies Rest has no checkbox.
- node scripts/gallery-index.mjs and node scripts/gallery-index.mjs --check generated and verified 85 entries. npm test -- src/test/design-system-0.9.7.test.tsx src/dev/gallery-registry.test.tsx passed 24/24 in two files. npm run typecheck passed. npm run lint passed with 172 warnings and zero errors.
- Browser checks use the V2 with-lock wrapper with dummy Vite configuration for an invalid origin and intercepted fixtures. The first node_modules/.bin/playwright test --project=mobile hyrox-calendar.spec.ts --max-failures=1 started after the implementation due to lock contention. Five passed in 9.9s and the hosted owner check skipped without backend access. Its 390 screenshot showed Previous wrapping because the shared Button sets inline padding. Used the public style prop and added equal-height, keyboard traversal and simulated shell inset checks. Next rerun the focused check.

## Handoff

After the Button correction, npm run typecheck and npm run build passed. A 120s host lock timeout ran no tests. Retried node_modules/.bin/playwright test --project=mobile hyrox-calendar.spec.ts under the lock. Five passed in 8.4s, one hosted test skipped without backend access. The 390×844 screenshot now shows Previous on one line with equal side controls. The 320×480 reduced-motion test checked keyboard traversal, a 32px bottom gap, scaled labels and direct day navigation. git diff --check passed.

The initial selection uses the existing track-local date, retaining explicit dates and off-plan browsing. No changes to account data, routing, the tab focus owner or the design-system import. Controller to verify the whole candidate including the isolated backend owner test without skips. Physical phone rendering and visual acceptance remain with Eric.

## Repair 1

The controller's hosted run passed five cases including owner isolation. The weekly test measured 12px of scrolling content padding instead of 32px on all three attempts. The earlier local pass could sample the loading screen [inferred]. Screen.tsx and shell.css move inset ownership to the pinned bottom edge when the loaded week overflows. The previous padding check did not establish that the loaded week reserved the inset.

Changed only e2e/hyrox-calendar.spec.ts and this note. Wait for the actual selected weekly row before applying the same shell inset simulation as the assignment spec. Require a 32px shell inset, a rendered 32px pinned edge and full visibility of that edge. No product CSS changes. The first lock request timed out after 120 seconds without running tests. Retrying under the same lock.

Locked node_modules/.bin/playwright test --project=mobile hyrox-calendar.spec.ts with intercepted synthetic configuration passed five cases in 8.6s, including weekly navigation in 7.4s. One hosted owner check skipped locally. git diff --check passed. Controller to repeat hosted verification on the repaired candidate. No open product decision.
