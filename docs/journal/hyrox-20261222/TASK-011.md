# TASK-011 · #817 · Plan to training date

Connect the shared calendar and picker to scheduled dates, owner activity
credit and the protected Day route. Cover AC-027 through AC-029 and JOURNEY-011.
Worker branch v2/clear-hyrox-20261222/task-011-a1. Read the V2 brief, running
summary, product and gallery instructions, earlier interfaces and C6 evidence.
Controller authorized five Day slot entry points in day-slots.json. No external
changes or hosted access. npm ci passed, with 22 existing audit findings.
Next add tests first, then wire the shared components and run mobile checks.

## First verification

Unit tests first failed to collect because the new calendar adapter was
absent. Added the mobile tests before implementation. Controller confirmed
day-return.json for navigation.ts. Added owner activity access, date and
credit projection, Plan, Day and five typed Day slots. No shared UI changes.
npm test -- src/test/hyrox-calendar.test.tsx passed 3/3. Typecheck passed.
ESLint found five unused slot parameters. Converted the no-op entry points
to typed components. V2 host-locked CI=true npm run e2e -- --grep @hx-calendar
--project=mobile --retries=0 with inert public config passed 3 local cases
in 18.1 seconds. One real account case skipped without the designated backend.
Next verify mixed optional labels, direct Day return and narrow Month.

## Handoff

Plan uses the gallery SessionRow summary and PlanCalendar, including its
MonthCalendar. The shared Today effect needs a current button inside the
week. Supply aria-current and missing weekly status and optional descriptions
before focus. The shared month names optional-only dates. The route adds a
description on mixed required and optional days, including after changing
the month inside DayPicker. Preserve the existing URL parameters for other
tabs. Header Back to Plan uses the opened date. Browser history retains
the previous entries. Day composes the picker and flexible session card
slots without enabling the gallery's in-memory forms or writers.

Use src/app/hyrox/DaySlots.ts. TASK-012 owns AssignmentSlot, TASK-013
EditSlot, TASK-014 CheckoffSlot, TASK-015 DetailsSlot, TASK-016
OutsideActivitySlot. Each has its own matching .tsx file. DaySlotProps
includes day, readOnly, Workspace, presentation state, all activity heads
including voids, and reloadActivities. SessionSlotProps adds the original
component, presentation session and any current credit. Check credit.planned
for the source before interpreting matched outside activity. Use
withActivities(owner, activities => activities.save(request)) from
activity-access.ts for live owner checks. Read via useActivities(owner)
and refetch after a successful save. Reload the track too after an edit.

Playwright rejected the unsupported --screenshot=on option before discovery.
Added explicit phone captures to the focused spec. The next locked run
passed 4 local cases in 18.9 seconds with 1 hosted skip. Screenshot inspection
revealed the foundation role tint overrode the shared requested surface.
Mapped the frame role tokens to the requested surface inside these routes
only and checked actual computed paint as well as glyph and role. No gallery,
foundation or historical test changed.

- V2 host-locked CI=true npm run e2e -- --grep @hx-calendar --project=mobile
  --retries=0 with inert public config passed all 4 local cases in 19.1
  seconds. The separate authenticated two-owner test skipped. Inspected
  Clear 390×844 and Mono 320×480 phone captures. Client tests include
  touch, keyboard, accessibility scans, larger text, reduced motion,
  December to January, local Today and recovery. Afterwards moved the
  stylesheet import alongside the other imports and added an owner test.
- npm test -- src/test/hyrox-calendar.test.tsx passed 4/4, including owner
  change and signed-out rejection. npm run build (tsc and Vite), changed
  file npx eslint, npm run lint:ds and git diff --check passed.
  Earlier npm run lint passed with 172 warnings and no errors.

Controller to verify the exact candidate, full suite, hosted account
isolation and delivery. No hosted reads, credentials or remote changes by
the worker. Owner UAT should compare selected day, completion fill and
weekly focus across the two phone skins.
