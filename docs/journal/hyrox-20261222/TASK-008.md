# TASK-008 · #814 · Guarded HYROX workspace

Open a separate workspace from Home, keep explicit overview navigation across nested routes,
and protect every entry with the existing guards and authenticated owner read. Worktree
v2/clear-hyrox-20261222/task-008-a1. No hosted access or delivery by the worker.

Read the approved brief, source packet, implementation journals and current owners. The
route inventory is coupled to historical captures. Requested an additive inventory change
and preservation of their original scope. npm ci installed 262 packages with 22 audit
findings. Next add entry checks first, then implement in the approved lane.

## Integration

Added checks first. The initial unit run failed before collection on the missing access
module. Added the This week link, guarded routes, typed overview, feature components and
owner-bound access. Controller approved entry-inventory.json. The original IA inventory
now supplies the three historical design audits, preserving every prior screen and assertion.
The live inventory extends it with HYROX and all subpaths. Added route pattern checks.

First unit pass had 244/246. The wildcard also answered the removed root. Requiring one
unknown segment fixed that ambiguity. The shared tab focuses on the next animation frame,
so the disabled test now waits for it. All 246 checks then passed. Typecheck and lint:ds
passed, changed-file ESLint had one pre-existing Home rows warning. No older appearance
assertions were removed. Playwright collection initially failed on a JSON import reached
through the recipe module. Seeded its exact revision directly. Advancing the synthetic clock
after installing the auth fixture expired its session. Moved clock setup before the fixture.
Next verify both phone skins, including focus on history traversal and after scrolling.

First complete mobile run passed 3, failed 3 (fixture time) and skipped the hosted
case without credentials. A queued retry timed out on the shared lock without running.
Browser Back and Forward now also follow focus when a tab already has it. The next
246-test run, typecheck and git diff --check passed. Changed-file lint repeated the
one Home warning. npm run build passed. The AppRuntime chunk included the route, Home
link and panel prefix and excluded the tested example controls and fixture markers.
Unknown route recovery now defers date repair until the owner time zone is known.

## Feature entry points

The router and Screen framing remain in TASK-008. Replace the matching named
components inside src/app/hyrox/ as each feature arrives. Setup.tsx receives
SetupProps with nullable track. Lifecycle.tsx owns the summary and settings entry.
Plan.tsx and Day.tsx own the calendar and day, with a separate day path value on Day.
Library.tsx occupies Workouts. Progress.tsx and History.tsx share Progress. Workout.tsx
receives the path id and currently gives a safe unavailable response. These are shell
states. No import, schedule editor, workout resolution or activity writer is included.

navigation.ts supplies Workspace with owner, validated track, today, date, view, tab,
reload, overview(changes), openSetup(), openDay(date) and openWorkout(id, changes).
Query changes merge, preserving unrelated feature keys. Keep the Home return state.
Use access.ts withTracks(owner, operation) for authenticated track operations. TASK-009
must bind the trusted practice and simulation catalog there for both import and reload.
No permissive fallback for unknown revisions or hybrid IDs.

## Verification handoff

A past leap day also makes synthetic expiry independent of script order. Follow-up mobile
runs passed 2, 3 then 4 of the six local cases. The Welcome scan intermittently flagged
the skip link while the guard replaced its Screen. After recurrence the signed-out
fixture now waits for Welcome and calls the original axe scan in every visit. The two
skin checks now use a longer synthetic goal and wait for the Screen edge before scrolling
the actual region. Waiting for touch focus alone did not prove a committed selection
before Back. Wait for the requested panel too, and align existing tab focus after the
history change. A focused rerun passed that full traversal. No scan or assertion removed.

Final V2 host-locked CI=true npm run e2e -- --grep @hx-entry --project=mobile --retries=0
with process-only inert public config passed all six local cases in 29.6 seconds, including
390×844 and 320×480, Clear and Mono, touch and keyboard, larger type, scrolling and reduced
motion. The one hosted two-owner case skipped without backend credentials and requires
controller verification. No external writes or hosted activity by the worker.

Final npm run build (including tsc --noEmit), npm run lint:ds and git diff --check passed.
Changed-file ESLint had zero errors and one existing Home rows dependency warning.
npm test -- src/test/hyrox-entry.test.tsx src/test/required-routes.test.ts src/test/e2e-harness.test.ts
src/app/router.test.tsx src/app/Home.test.tsx src/app/home-screen.test.tsx
src/test/design-0143-intake-baseline.test.ts src/test/design-0143-evidence-harness.test.ts
src/test/design-0143-final-audit.test.ts passed 246/246. Next controller checks the whole
tree, authenticated mobile case and delivery gates. Eric's visual UAT should check the
This week link and folder alignment across the three selections.
