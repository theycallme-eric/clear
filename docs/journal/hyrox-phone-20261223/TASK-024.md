# TASK-024 · Labeled run measurements · #874

Attempt 2 on v2/clear-hyrox-phone-20261223/task-024-a2 at d7ecb3bf. AC-045 and AC-046 require a synchronous in-memory parser for TASK-023. No storage, UI enablement or service writes. This task record fulfills the journal requirement.

Reviewed the prior failures, restored the 173 earlier synthetic tests first and added metadata, modality and ambiguous crop cases. The prior parser searched all text for dates and missed SkiErg. npm ci --no-audit --no-fund installed 276 packages. Next apply the earlier manual validation extraction and tighten section, activity and date handling.

## Implementation and corrections

The focused suite initially failed to collect because run-fields.ts did not exist in this attempt. Restored the earlier extraction and moved the unchanged private ActivityLogDialog validation to log-time.logIssue for both consumers. The scheduled manual editor uses editedSeconds, draftOf, parseDetails and derivedPace. extractRunFields(text, today) shares those checks and returns mismatch or review with observations and optional date and calculatedPace. The calculated display value stays outside observations. Pass track-local today via the synchronous readRunScreenshot callback. No screenshot, recognized text, unrelated fields or identifying label leaves this parser.

Accept complete performed-date fields and summary headers. Require context for standalone dates and exclude unrelated metadata. Added workout-title and wrapped HYROX station detection, strict complete measurement cells and conflicts across rows. Test inputs are synthetic English labels. An unfamiliar crop may have missing suggestions. A missing title alone cannot identify a modality.

npm test -- hyrox-run-fields.test.ts passed 255/255. The next 28 cases exposed 21 failures involving wrapped qualifiers, repeated heart-rate labels, inline boundaries and additional workout titles. Preserved complete values at those boundaries and matched the wrapped qualifiers and titles. Passed 283/283. Added unknown metadata labels, other workouts and consecutive date conflicts. Passed 293/293 then 295/295 without skips. Includes all prior permutation tests. No existing checks removed or wording changed.

## Handoff

npm run typecheck, node_modules/.bin/eslint src/app/hyrox/{ActivityLogDialog.tsx,log-time.ts,run-fields.ts,hyrox-run-fields.test.ts} and git diff --check passed on the final source. No external changes. The controller owns the clean install, full suite, lint, build, independent review and delivery. No product question outstanding. This foundation does not enable scanning. JOURNEY-025 route integration and real iPhone Safari recognition, privacy and telemetry checks remain with downstream work.

## Attempt 2 · Repair round 1

Independent review of a452b8d2 found a missing performed date after an explicit run title, a target distance entering calculated pace, and conflicting wrapped full unit names entering the draft. Added synthetic cases first in hyrox-run-fields.test.ts. npm test -- hyrox-run-fields.test.ts failed 37 of 336. In run-fields.ts shared the title pattern across modality, date and field parsing. Shared distance-unit spellings across both measurements and continuation checks. Reused measurement formats to identify preceding readings when evaluating a date header. The first qualifier fix passed 336 tests, then 15 failed after expanding the table with separately wrapped dates and HR values. Keeping qualifiers attached to the complete heading before processing readings prevents standalone values being mistaken for actuals.

npm test -- hyrox-run-fields.test.ts passed 336/336, zero skips, including full variant tables for date contexts, planned fields and conflicting full units. npm run typecheck, node_modules/.bin/eslint src/app/hyrox/{run-fields.ts,hyrox-run-fields.test.ts} and git diff --check passed. After extending the table with wrapped Total Distance and Workout Time and normalizing those headings before qualifiers, repeated the focused suite (336/336), npm run typecheck, npm run lint (0 errors, 172 warnings) and git diff --check successfully. No changes outside the parser, its tests and this journal. Controller to verify and review the updated candidate. The earlier physical-device and integration limits still apply.
