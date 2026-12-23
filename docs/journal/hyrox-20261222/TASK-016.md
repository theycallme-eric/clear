# TASK-016 · #822 · Record an outside activity

AC-042 and AC-043 on v2/clear-hyrox-20261222/task-016-a1. Connect the Day slot to owner-scoped records and explicit strength credit. Reviewed the brief, Day contracts and migration 035. npm ci --offline --no-audit --no-fund succeeded. No hosted operations. Next, add mobile checks before implementation.

Wrote the mobile spec before implementing the Day consumer and measurement conversion. The hosted owner and peer case now withholds a committed response to prove idempotent replay. The slot reuses Card, Input, Select, Button and the authenticated completion refresh. No shared owner or gallery changes. npm run typecheck, scoped ESLint and git diff --check passed before the response simulation was added. Waiting on the browser lock.

## Worker results

V2 with-lock, CI and inert synthetic public config ran `npm run e2e -- --grep @hx-outside --project=mobile --retries=0 --reporter=line`. First run passed 4, skipped hosted and failed the end-state fixture because advancing three days expired the synthetic one-hour session. Split pause and end into isolated starts. Rerun passed all 6 offline mobile tests in 15.3s and skipped the one hosted case. `npm run typecheck`, `node_modules/.bin/eslint src/app/hyrox/{OutsideActivitySlot.tsx,outside-activity.ts} e2e/hyrox-outside.spec.ts` and `git diff --check` passed on the updated code.

Day readOnly governs new entries during pause or after race day. Outside credit follows 035 and only accepts strength, other or external against an open strength component. No new motion, shared edits or wording test changes. UAT should check keyboard reach, optional measurement units and match labels on short phones. Controller to run the dedicated backend case, full checks and delivery. No hosted results claimed.
