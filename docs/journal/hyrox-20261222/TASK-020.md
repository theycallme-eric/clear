# TASK-020 · #826 · Connected planner

On v2/clear-hyrox-20261222/task-020-a1, exercise JOURNEY-020 from Home
through saved Day, Month, inline Workouts and Progress on two touch phones.
Use a fresh onboarded athlete and an independent peer per case. AC-051 needs
the controller's authenticated run. AC-052 also needs protected preview proof
for the exact candidate. Missing credentials or skipped cases are blocked proof.
No external changes. Installed 262 packages with npm ci --offline --no-audit --no-fund.

## Worker handoff

Added two @hx-connected cases and their target guard. Each follows Home,
Plan in Month, a scheduled 60 to 30 minute lift, offline checkoff, Retry,
load details, reload, completed calendar day, a different inline recipe,
then Progress and its history. Compare owner rows before and after browsing,
check an independent peer cannot read them and delete only the two test users.
No application code, existing tests or workflow changed. No simulated response.
The browser allowlist limits real requests to CLEAR and the pinned project.
External runs require a protected immutable CLEAR preview and its normal
automation credential. The controller must verify its candidate binding.

Worker checks passed with no failures or corrections.

- `npm run typecheck`
- `node_modules/.bin/eslint e2e/hyrox-connected.spec.ts e2e/hyrox-connected/target.ts`
- V2 `with-lock -- npm run e2e -- --grep @hx-connected --list` collected two
  mobile cases in one file. Discovery only. Zero journeys executed by worker.

Controller to run both with authorized isolated fixtures and preserve the
adjusted-day.png, month.png, inline-recipe.png and progress.png attachments
from each 390×844 and 320×480 result.
For UAT inspect the completed date, tab fit and readability of the logged load.
No views observed by worker. No candidate preview link, revision, hosted test
count or preview views verified. AC-052 remains blocked pending separate access
and authorization for that exact protected deployment.

## Capture repair 1

Controller verification on 608b1969f2581f2d314fcd838b32d13fe29f8992
passed both authenticated phone journeys (17.9s) and 7,307 unit tests.
Review TASK-020-a1-f2bc0bb4a0e9 accepted AC-051 but found the 390 Month
view dim during transition and the saved load below both Progress captures.
These were evidence failures despite passing data assertions.

Wait for fonts and finite running animations, center the completed cell and
saved load after any accessibility scan, require full viewport intersection
and disable animation during capture. Added weekly.png for the credit totals.
No fixture, route or product changes. No fixed delays.
Worker passed git diff --check, node_modules/.bin/eslint e2e/hyrox-connected.spec.ts,
npm run typecheck and V2 with-lock -- npm run e2e -- --grep @hx-connected --list
(two mobile cases discovered, zero executed). Controller to repeat authenticated
verification and visually inspect all five images per phone. Protected preview
evidence remains independently blocked under AC-052.
