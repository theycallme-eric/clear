# TASK-003 · Shared segmented choice C · #853

Expose the reviewed two- and three-option control in app-owned UI and the gallery on build/hyrox-2026-12-22. This task-owned note satisfies the daily journal requirement for this body. The base supplies ChamferedFrame, Check and the reviewed timing tokens. ChoiceGroup uses separate chips and TabBar navigates panels. Neither supplies C’s single moving fill.

`npm ci` installed 262 packages and reported 22 audit findings. No dependency changes. Added the focused test first for touch, pressed states, focus, keyboard, disabled controls and all skins. Next, verify the missing owner and add it to the gallery.

## Result

- Added `src/ui/SegmentedChoice.tsx` and its CSS using the public selection frame and Check. Pass a group label, controlled string or number value, two or three distinct value/label options, onChange and optional disabled. The same fill travels one segment per index in four steps over 150 ms. The newly selected check cuts in over 100 ms in two steps. With reduced motion both settle immediately.
- Registered `src/dev/gallery-hyrox-choice.tsx` through the HYROX barrel and gallery register. See `/gallery/app?component=SegmentedChoice` for activity, narrow duration and trend activity, weigh-in units and a locked duration. No changes to calendar A, global tabs, routes, services, GitHub or existing tests.
- The first `npm test -- hyrox-choice.test.tsx` failed to collect because the component did not exist. After implementation five tests passed and the motion test found no CSS rules through the test runner’s CSS import. Reading the stylesheet from disk before parsing it restored the motion assertion. Typecheck then caught the gallery’s zero-argument render contract. A dedicated duration specimen now wraps the shared duration example. The narrow example uses the reviewed 30/45/60 min labels.
- Final `npm test -- hyrox-choice.test.tsx` passed 6/6, including CLEAR, vapour, signal and mono, simulated touch, keyboard focus, pressed and disabled states, equal columns, selection tokens and the motion media query. `npm run typecheck` and `git diff --check` passed. `node scripts/gallery-index.mjs` generated 83 entries and `node scripts/gallery-index.mjs --check` verified 83.
- Assumption for this foundation task is that downstream route owners adopt the exported component. DOM and stylesheet assertions do not establish rendered phone fit, actual animation timing or visual acceptance. Controller to run independent full verification. Owner to review the phone gallery at UAT.
