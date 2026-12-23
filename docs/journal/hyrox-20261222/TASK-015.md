# TASK-015 · #821 · Correct actual details

AC-039–041, JOURNEY-015 on v2/clear-hyrox-20261222/task-015-a1.
Connect Day’s existing Log trigger to versioned corrections without changing
the planned snapshot. Read runner and project instructions, Day handoffs,
gallery and persisted observations. npm ci --no-audit --no-fund installed
262 packages. No external writes. Next add tests before wiring the editor.

Added mobile and unit checks first. npm test -- src/test/hyrox-details.test.tsx
failed before collection because details.ts did not exist. Added parsing and
reconciliation using hyroxActualSchema. Keep calculated pace display-only.

## Result

DetailsSlot.tsx opens a still inline editor using shared Input, Select and
Button. It corrects only the saved ID and revision through withActivities,
reuses retry IDs, refreshes completion heads, keeps a draft on errors and
merges untouched observations after a conflict. A changed completion blocks
saving. Elapsed time uses seconds. Users supply exercise names and choose
units explicitly. Recheck keyboard, conversion and long notes during UAT.

npm test -- src/test/hyrox-details.test.tsx passed 2. npm run typecheck
passed. npm run lint passed with 172 warnings, zero errors. Final scoped
ESLint on the four TS/TSX files passed. Locked npm run e2e -- --grep
@hx-details (mobile, inert synthetic configuration) first passed 3, failed
1 and skipped 1 because the ended test advanced the clock beyond the
synthetic session expiry. Set the clock before session creation. Two reruns
passed 4 including active, paused, ended and signed-out, and skipped the
dedicated backend test each time. No existing checks changed.
Next the controller verifies the two-owner hosted journey and standard gates.
No remote actions by this worker.
