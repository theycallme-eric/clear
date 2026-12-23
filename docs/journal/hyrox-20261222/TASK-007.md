# #813 · TASK-007 · Home workout tabs

Use TASK-001's attached FolderTabCard on Home without changing the two
destinations or their URL state. Checked the shared owner against canonical
5592f16951bd04ad4c3bcdd4ae33237c5b1bf19e. No presentation drift.
Added mobile route checks and updated two obsolete appearance assertions
in Home.test.tsx (empty daily entry and populated tabs) before implementation.
No external changes. Next step is integrating the shared owner and verifying.

Home now imports FolderTabCard and TabPanel from the shared owner. Existing
Cards inside the panels become ruled groups through card containment. Kept
the URL selection, stable IDs, headings, links, query ownership and callbacks.
Selection inherits TabPanel's entrance and immediate reduced-motion end state.
Both current destinations remain enabled. A test supplies a disabled item
at the shared owner boundary to exercise click and arrow recovery on Home.
The HYROX destination remains for TASK-008.

- npm ci installed 262 packages, reporting 22 audit findings.
- npm test -- src/app/Home.test.tsx -t 'keeps the tabs' failed as expected
  before wiring because the tablist had no folder frame.
- npm test -- src/app/Home.test.tsx src/app/home-screen.test.tsx src/test/e2e-harness.test.ts
  passed 99/99, then 100/100 with disabled coverage. npm run typecheck passed
  after both. Changed-file ESLint reported one existing Home rows dependency
  warning, no errors. git diff --check passed.
- Mobile check uses the real Home route, intercepted synthetic session and
  local responses. Waiting for the shared host lock. The B05 Home band look
  check also expects the former scroller. Awaiting its narrow scope amendment.

## Mobile verification and handoff

The amended home-b05-scope allowed one further look update for UAT.
In e2e/ui-polish-b05-scroll-boundaries.spec.ts the Home narrow-phone check
now locates the folder owner and expects visible overflow instead of the
old automatic horizontal scroller. Retained fit, cue, active bounds, vertical
ownership, capture and no-write checks. No separate B05 run or capture.

Host-locked npm run e2e -- --grep @hx-home-tabs first failed 0/2 because
without public client configuration the app remained at sign-in. Used
process-only synthetic public configuration with an inert .invalid origin
for the intercepted app fixture. No real backend, hosted identity or model.
Passed 2/2 mobile with axe scans, then 2/2 after adding explicit measurements
of full diagonal height, equal widths and focus tracking on scroll. The
serial CI=true repeat passed 2/2 with no retries. Both clear and mono ran
at 390×844 then 320×520 with larger text. Disabled recovery was verified
in the unit test because neither live Home tab is disabled.

npm run lint:ds, final npm run typecheck and git diff --check passed.
Final changed-file ESLint had the same single existing Home warning.
Controller owns full verification, authenticated gates, review and delivery.
Eric's visual UAT should compare both attached tab states with the accepted
folder cuts and verify the existing heading and history action placement.
