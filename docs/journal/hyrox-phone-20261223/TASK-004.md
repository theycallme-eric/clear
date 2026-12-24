# TASK-004 · Civil date field · #854

On `v2/clear-hyrox-phone-20261223/task-004-a1` provide an inline controlled date picker that separates performed dates from schedule and race bounds. This task-owned record satisfies the daily journal requirement.

The existing DayPicker opens AppDialog and MonthCalendar describes training sessions. Neither supplies inline form bounds. Use ReviewDate's CLEAR trigger and frames, with the existing plan-local today supplied by the consumer. No route adoption or service writes here.

`npm ci` installed 262 packages with 22 audit findings. No dependency changes. Added the named test first. `npm test -- hyrox-civil-grid.test.tsx` initially failed to collect because CivilDateField did not exist yet. Next implement the shared owner and gallery examples, then verify.

## Implementation and handoff

- Added `src/ui/CivilDateField.tsx` and its CSS. The controlled value is an ISO day or empty string. Pass label, kind (performed, schedule or race), today, value and onChange. Optional min/max are inclusive. Optional inputRef targets the trigger. Consumers supply the plan-local today from useTrackDate. Performed dates stop at the earlier of max and today. Arrow keys move focus without changing the value. Escape, Cancel and selection return focus. Opening and closing are immediate in all motion modes.
- Added isolated performed and race examples in `src/dev/gallery-hyrox-date.tsx` through the shared barrel and registry at `/gallery/app?component=CivilDateField`. `node scripts/gallery-index.mjs` regenerated 84 entries. No existing tests changed. No external changes.
- The next focused run passed five of six. jsdom resolved the CSS test URL to an HTTP URL. Read the stylesheet from import.meta.dirname and add a second plan zone and invalid-value case. `npm test -- hyrox-civil-grid.test.tsx` passed 7/7. Tests cover leap and year boundaries, local today on either side of UTC, touch simulation in AppDialog, keyboard movement, CSS focus rule, cancellation, selection, bounded navigation, impossible ranges and the controlled gallery.
- `npm run typecheck` passed. `npm run lint` passed with 172 warnings and zero errors. No open product decisions. Controller to verify the full candidate including suite and build. DOM and stylesheet checks leave actual phone rendering, focus appearance and touch sizing for owner UAT. Consumer wiring belongs to the downstream tasks.
