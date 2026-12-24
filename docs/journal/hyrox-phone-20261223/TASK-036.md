# TASK-036 · #886 · Home training week

Branch `v2/clear-hyrox-phone-20261223/task-036-a1` on 312c9ad1. This task-owned note satisfies the daily journal rule. AC-069 and AC-070 require a single trained indicator per eligible performed date on protected Home, recovery from incomplete reads, and reliable changes across weeks.

Confirmed Home currently uses the first History page. Reuse the TASK-026 projection, WeekStrip, rest controls, existing motion and lifecycle date boundary. No new gallery entry. Wrote mobile tests first. `npm ci` installed 276 packages and reported 22 audit findings. No external account or repository changes.

## Changes and assumptions

- Home uses the current owner's `useTrainingRead` and `weekFromDates` for the Monday-first strip. The existing device zone and lifecycle hook refresh the date at local midnight and on wake. CLEAR instants and literal HYROX dates use the TASK-026 eligibility rules. A performed day supersedes a saved rest reason. Both inputs must load before showing the strip or offering a new rest mark. Rest-day saves retain existing focus behavior.
- The app uses the existing authenticated reader by default. The shared test provider injects its in-memory workout client for the merged read. The Home presentation fixture now accepts the activity read, and Home.test.tsx and home-screen.test.tsx give today's sessions actual completion timestamps instead of unrelated fixed or future instants. No assertions removed or relaxed. The existing WeekStrip, retry and dialog owners retain their motion and reduced-motion behavior.
- StreakCount remains independent for TASK-037. Home has a current-week view only, so the hosted test revisits both weeks using the phone clock and reloads. It creates isolated hx36 accounts via the provision helper, with a linked Both, a weight-only date before activation, cross-week correction, void, restore, peer isolation and fresh sign-in. Preserve hx29 when integrating concurrent helper edits.

## Verification and next action

- All browser invocations used the V2 host lock. The first `node_modules/.bin/playwright test --project=mobile hyrox-home-week.spec.ts` lacked Vite backend configuration in the worker. Four local cases failed to enter signed-in Home and one hosted case skipped. Reran with the intercepted harness's synthetic invalid origin and placeholder public configuration. Four local cases passed and one hosted case skipped. After adding the CLEAR-only day and hosted weight fixture, the same synthetic command passed four with one hosted skip. No worker backend access. These checks include touch, keyboard, focus return, accessible text and axe, 320 × 480 with 125% text, bottom inset, reduced motion, retry, both New York DST transitions and year rollover.
- `npm test -- src/app/Home.test.tsx src/app/home-screen.test.tsx src/state/home.test.ts src/test/design-system-097-deprecations.test.ts` passed 77/77. Adding `src/dev/gallery-registry.test.tsx src/gallery/public-gallery.test.tsx` to that command passed 96/96. `node scripts/gallery-index.mjs --check` verified 88 entries. `npm run typecheck` and `git diff --check` passed. `npm run lint` reported 0 errors and 172 warnings.
- Next action is controller verification of all five mobile tests without skips on the approved test target, full suite, build and independent review. Hosted persistence and real-device visual acceptance remain unverified locally.

## Integration refresh

At the controller's request, committed TASK-036 locally as `332e6e32` and merged `6b47f394f26a1c6502cafa46af8c982f366458c6` into this isolated task branch only. The sole conflict was the provision helper's task union. Preserved hx15, hx16, hx17, hx27, hx18 and hx29 and added hx36. Compared the staged files against the new base. Only the ten TASK-036 paths differ. `git diff --cached --check 6b47f394f26a1c6502cafa46af8c982f366458c6` and `npm run typecheck` passed. Prior mobile and unit results predate this merge. No push or hosted operation. Controller verification remains next.
