# #807 · TASK-001 · Shared gallery adoption

Bring the bound month and attached tabs into the real gallery before product consumers.
Verified all 53 SHA-256 values from SNAPSHOT.json and all 17 from gallery-reference
(c6-8c9d50a0ed9c-tabs-811179bae04d). Existing named sources match pinned main
14a9d7496b5cab507113cd183dcc8a4edcc4db6d. Added mobile checks first.

## Integration and verification

The canonical source is the controller's verified TASK-001 commit adding this
record on the HYROX integration body. Resolve its exact hash after commit with
`git log -1 --diff-filter=A --format=%H -- docs/journal/hyrox-20261222/TASK-001.md`.
Record that hash at integration before downstream reuse. Block reuse if any
presentation difference remains unresolved. No remote changes or product routing.

- Adopted FolderTabCard and its stylesheet, MonthCalendar and the connected
  planner owners indexed by SNAPSHOT.json. Retained the base foundation,
  Heading, Card, Select, AppDialog and composition. The tab CSS is unchanged.
  The tab implementation infers item types and guards missing layout APIs.
- Removed unused prototype imports (including WorkoutChoice), effects resetting
  draft state and unused overview state after TS and hooks checks caught them.
  Keyed day content and reset edit state on opening. Kept local edit transforms,
  removed sample initialization and storage metadata, and supplied recipe data
  through inputs. All sample sessions, choices and recipes live in the gallery.
  No loader, clock, persistence or product schedule is installed.
- Combined the relevant review.css rules with the owner stylesheet and mapped
  48, 56 and 64 CSS pixels to equivalent foundation spacing. The first mobile
  run passed 2/7. Setting larger type after measurement did not exercise the
  intended case, so the test now applies it before mounting. A more specific
  foundation entrance rule played under reduced motion. Scoped its suppression
  to the planner dialogs. Ordinary open and Escape use the existing phosphor
  entrance and exit. Both modes restore focus after native dismissal.
- Registered two interactive states per owner. The index includes pre-existing
  drift on main. No older tests changed.

`npm ci` installed 262 packages and reported 22 audit findings, unchanged.
Locked `npm run e2e -- --grep @hx-gallery` passed 7/7 mobile tests twice,
including the final multi-state register. `node scripts/gallery-index.mjs`
and `node scripts/gallery-index.mjs --check` generated and verified 82 entries.
`npm run typecheck`, `npm run lint:ds`, changed-file ESLint (136 registry
Fast Refresh warnings, zero errors) and `git diff --check` passed.
`npm test -- src/dev/gallery-registry.test.tsx src/dev/gallery-route.test.tsx src/gallery/public-gallery.test.tsx`
passed 28/28 on unchanged rerun after one public-gallery navigation timeout
(27/28 first run, timing flake). Controller still owns committed index diff,
full checks, canonical SHA recording and independent review. Owner visual UAT
remains separate. No backend or downstream journey was verified here.

## Repair round 1

Controller verification at 11f4b23cc08e294c17eb9570dd494c65aa85b471
found four guards missed by the initial focused checks. The day form, cancel,
save and calendar Today action now rely on native focus for scrolling. Run
facts and anchors use the current data font role. The folder bleed selects
its own attached body without targeting the vendor Card class. The frame,
angle and clip geometry are unchanged. Replaced every direct browser
navigation in the gallery spec with the project's axe-scanning visit fixture.

`npm test -- src/test/design-system-0.9.7.test.tsx src/test/design-system-097-deprecations.test.ts src/test/e2e-harness.test.ts`
passed all 68 checks. Typecheck, lint:ds, index --check (82) and git diff --check
passed. First locked browser retry timed out acquiring the host lock before
running tests.

The acquired lock run passed 6/7. Axe found duplicate Choose focus landmarks
when both workout library states rendered together. Changed the related
choice sets to named control groups, retaining labels, controls and layout.
Locked `npm run e2e -- --grep @hx-gallery` passed 7/7 with all visit scans
after that correction. Typecheck, guards and lint:ds above preceded the
grouping change. Controller to repeat full verification and pin the repaired
commit (the earlier add-only journal lookup identifies initial adoption only).

## Repair round 2

CI at 86c647223e108f05fb6928de986e8a5b660bd04f caught heading-order
three times at PlanCalendar, despite the earlier non-CI pass. The fixed h2
in the first month interrupted the component h3 / specimen h4 outline before
the next specimen h4. MonthCalendar now inherits Heading. Gallery sections
place the planner, strength, progress and tab panel headings under their
specimen at h5. Calendar and panel typography retain foundation classes.
Picker and edit contents inherit h3 below the vendor dialog's h2 title.

Two host-locked CI=true runs of `npm run e2e -- --grep @hx-gallery` passed
7/7 each without retries (28.5s, 30.4s). The final run includes visit scans
and explicit h4/h5 assertions for both states of MonthCalendar and PlanCalendar
and h2/h3 assertions for both dialogs. Typecheck, lint:ds, index --check (82)
and git diff --check passed. Controller still owns full verification and the
repaired commit identity. No changes to shared tests or accessibility policy.
