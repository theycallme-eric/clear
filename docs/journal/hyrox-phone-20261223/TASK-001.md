# TASK-001 · Shared presentation baseline · #851

Reconcile the phone gallery with shipped owners on build/hyrox-2026-12-22. This task-owned note satisfies the daily journal requirement for this body.

The reviewed bb904e95 and candidate base 896ea27f have identical Git trees. The accepted foundation, skin, Card and Select files match byte for byte. Keep the live tab measurement guards, inferred types and broader bleed selector. The older C6 proposal is presentation evidence only. The five HYROX router paths remain under Protected. The private schedule, ordinary workouts and recipe resolver remain untouched.

The first focused run exposed missing empty-plan coverage and stale three-tab labels across four skins (8 failures, 1 pass). Split gallery-only examples by area, align the labels with Hyrox.tsx, reuse the route calendar styling, and start the empty month with no dates, sessions or activities. Verify the updated register and generated index next.

## Verification and handoff

- `npm ci` installed 262 packages. npm reported 22 audit findings. No dependencies changed.
- `npm test -- hyrox-owners.test.tsx` passed 9/9 after the correction. CLEAR, vapour, signal and mono use the registered calendar and attached tabs. Browsing from the empty January to December yields 31 unplanned dates. Selecting the assigned date in the other example opens both prescriptions. All 27 live assignments resolve by identity and choice.
- `node scripts/gallery-index.mjs` generated 82 entries and `node scripts/gallery-index.mjs --check` verified 82. `git diff --check` passed.
- `npm run typecheck` and `npm run build` passed. `npm run lint` passed with 172 warnings and zero errors. Searching the built JS found hx-gallery, Team coordination, Assigned dates and Empty plan only in PublicGalleryApp. No PreviewMenu match. The public library remains a separate lazy entry from AppRuntime.
- The existing gallery paths are `/gallery/app?component=MonthCalendar` (hyrox-month-c6) and `/gallery/app?component=FolderTabCard` (clear-attached-folder-tabs). The register imports `src/dev/gallery-hyrox.tsx`, which exports separate tabs, plan, workouts and progress modules. Synthetic data stays in `gallery-hyrox-data.ts`. No review app, mock clock, control alternatives, production routes or service changes. No external writes.
- Assumption: production isolation refers to the working app while retaining the established public gallery. This DOM check exercises skin selection and semantics, with no visual approval or backend verification. No existing tests changed. Controller to verify the candidate independently, including the full suite. Recipe changes belong to REQ-007.
