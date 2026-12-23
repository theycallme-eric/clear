# TASK-018 · #824 · History and performed workouts

Connect AC-046 and AC-047 through Progress and the read-only workout slot on
TASK-018-a1. Use owner-scoped activity heads and exact snapshot resolution.
npm ci passed. Next exercise mobile routes, including old and unavailable
snapshots and a controller-only policy case. No external changes.

## Result

Added e2e/hyrox-history.spec.ts first, then composed History.tsx from
CollapsibleSection, Card, ListFrame and owner-scoped activity heads. Show
observations, actual dates and scheduled credit separately, including undone
records. Open the credited day for correction or the actual day if unmatched.
Workout.tsx uses WrittenWorkout and performedWorkout. The gallery reference
uses activity, back=progress and from. Keep tab/date/view and history=open
for the return. Outside matches never establish a performed recipe.
No generation, new motion, external writes or changes to existing tests.

Adjusted the synthetic ended case before execution to use an earlier race
instead of expiring the test session. No failing runs. npm run typecheck,
npx eslint src/app/hyrox/{History,Workout}.tsx e2e/hyrox-history.spec.ts
and git diff --check passed. Under the V2 host lock with inert browser
configuration, npm run e2e -- --grep @hx-history --project=mobile passed
two cases (short-phone synthetic and signed-out), skipped the dedicated
two-owner case. Archived, unavailable and outside snapshots used simulated
responses. Next the controller verifies real owner and peer access, the
current dose and standard checks. UAT should check long histories and
the return to the expanded section.
