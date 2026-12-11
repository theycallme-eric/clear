# TASK-017 — Truthful variable-section Review and Workout navigation (UI-D05) (#781)

Body `clear-workout-v4-20261203`, attempt 1, base `b54691d8`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-017 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-017 (AC-V4-017-01 … 04). Completion owner of JOURNEY-010 (ENTRY-016 `/review` → `/workout` →
`/summary`). Gallery clear-workout-v4 `dbaacf3` UI-D05 (`state=sections`, normal 5 / short 4 /
more accessories / core 6) is a look reference built from Round 7's components (owner decision 2);
the shared owners are reused, not rebuilt: `WorkoutNavigation` / `SectionHeader` /
`StructureBadge` (`src/ui/workout-chrome.tsx`), `MovementIdentity`
(`src/ui/movement-presentation.tsx`), `Screen`, `Card`, the design-system entry and the existing
tokens. No fixture controller.

## What I found

Most of REQ-017 was already true on the base after TASK-016:

- Review (`src/app/Review.tsx`) renders one unit per composed section in the composed order —
  a guide through `PreparationGuide`, a block section as its block cards — and the whole-workout
  Regenerate after all of them. Extra accessory work is a second block of the same accessory
  section (one `data-review-section`, each card headed by the section's label).
- `/workout` counts `snapshot.sections` (`sessionProgress`), so omitted conditioning or core leaves
  no section behind; the schema already refuses a non-guide section with no blocks
  (`workoutSectionSchema`), so an empty section cannot be composed or saved.
- Legal memberships are already enforced: GEN-02c check 1 refuses an exercise outside its
  section's candidate set, and candidate sets are read from the catalog's own section tags.

One real defect, in the JOURNEY-010 recovery path:

- **A reload lost a guide the athlete had moved past.** TASK-016 keeps "passed" guide sections in
  shell state only; a reload re-derives a guide's status from the work after it. So moving past
  the Warm-up and reloading before the Primary lift was saved turned "Section 2 of 6, 1 complete"
  into "Section 2 of 6, 0 complete" with the Warm-up chip back to "not started". Reproduced by the
  new route test before the fix (`Section 3 of 6 · 0/6` instead of `1/6`).

## What changed

- `src/state/workout-persistence.ts`:
  - `WorkoutShellState.passedSectionIds?` — the guide sections moved past, kept in the same
    `clear.workout-shell` record as the open section (one writer, so no read-modify-write race).
    Written only when there is one, so a session with no guide passed keeps the record it always
    had (the existing "nothing about completion" record-keys test is unchanged and passes).
  - The record guard rejects a malformed list (non-string or empty ids).
  - `restoredPassedSections(storage, sessionId)` reads it for that session only.
  - `usePersistedSection(…, passed)` takes the set as an optional fifth argument and writes it on
    change, on `visibilitychange` and on `pagehide`, as it does the index.
- `src/app/Workout.tsx`: the passed set starts from `restoredPassedSections` and is handed to
  `usePersistedSection`. Nothing else in the shell changed. A passed id only ever affects a
  block-less section (`guideStatus`); a section with blocks still reads from its rows and its
  `block_results`, so the record cannot claim saved work.
- `e2e/support/v4-offline-generation.ts` (test support, synthetic mode only): a `block_results`
  insert answered in the page is now also kept in the transcribed session store, so a reloaded
  workout's performed read finds the section saved, as the database does live. Checked by reading
  only (earlier tasks' checks are not re-run): TASK-009's spec never reaches `/workout`, and
  TASK-016's reloads before any section is saved, so neither depends on the old behaviour.

Nothing in Review, the navigator, the chrome, the prompt, the validator, the catalog, the seed,
the schema or any migration changed.

### Shared files touched (TASK-012 is running in parallel)

- Not touched: `src/data/sessions.ts`, `src/data/workout.ts`, `src/state/set-logging-provider.tsx`,
  any RPC or migration.
- Touched: `src/app/Workout.tsx` (two hunks around the passed-guide state),
  `src/state/workout-persistence.ts`, `e2e/support/v4-offline-generation.ts`.

## Tests

### `src/test/v4-section-fixtures.ts` (new, shared)

UI-D05's four examples as recorded model replies, built from TASK-016's sections:
`normal` (45 min, 5), `short` (25 min, 4: no Conditioning or Core), `accessories` (45 min, 5: a
second row/press-style grouping — goblet reverse lunge + Arnold press superset — as a second block
of the accessory section), `core` (60 min, 6: the second grouping plus standalone core after
Conditioning, as the model ordered it). The `core` case's first reply forces `lateral-raises`
(catalogued for accessory only) into core.

### `src/state/v4-variable-sections.test.ts` (new, 9 cases)

- Per variant: generated by the shipped pipeline (V4 Accept), `reviewBriefing` lists exactly the
  labels in order with the right group counts; saved through the real sessions client into the
  transcribed `persist_session` and read back: same types, `order_index` 0…n−1, blocks per section,
  every section has blocks or a guide; `sessionProgress` total/titles/0 complete/start 0; no
  phantom Core/Conditioning; one accessory section.
- AC-04: two provider calls, the second carrying `'lateral-raises' is not in the core candidate
  set`; final core = `dead-bugs` only; accessory = both groupings; the seed's tags as committed
  (`lateral-raises` → `['accessory']`); the section enum is the same ten values.
- Shell record: passed ids written beside the index only when present; read back only for the same
  session; a malformed list is refused; a passed id for a block section completes nothing.
- Route (`/workout`, 6 sections): Next from the guide, a jump and Previous write nothing
  (`recorded()`/`loggedSets()` empty); the Accessory section draws both groupings and nothing of
  another section; a reload (fresh shell, same storage) reads the same bar and chips.

### `e2e/v4/task-017-sections.spec.ts` (new, 4 cases; the brief's check)

Live on the disposable backend when `scripts/e2e/env.mjs` finds one (one namespaced athlete per
case, created by `complete_setup`, deleted after; only `generate-workout` answered offline);
otherwise the same walk synthetically.

- **normal, 390×844** (`page.clock`): Review units exactly Warm-up, Primary lift, Accessory,
  Conditioning, Cooldown with their names, every unit before Regenerate and none after; rows are
  `MovementIdentity` inside cards; no "Core". Start → `Section 1 of 5 · 0/5`, `1 / 5`, five chips,
  Previous disabled, no Finish. Saved snapshot types/blocks match. Guide timer started and run to
  00:00 ("Time reached"): no write, nothing completed. Next from the guide: `2/5 · 1 complete`, no
  write. Next from the Primary lift: one `block_results` insert with every measured column null.
  Jump to Cooldown (Finish shown, Next gone), Previous to Conditioning: no write, Accessory still
  not started. Navigation in the viewport; under reduced motion no element of the navigator or the
  section cards has a transition/animation longer than 0.01 ms and nothing is running, while the
  same elements do animate with `no-preference` (so the check is not vacuous). Reload → same bar,
  position, chips and open section; no write. Previous, Next ×2 (two bare inserts) → Cooldown
  `5/5 · 4 complete` → Finish → `/summary` ("Nice work"), `complete_session` called, no further
  block or set write; `session_as_performed`: completed, the same section order, every block result
  present with nothing measured, no set log.
- **short, 320×568**: four units, no Conditioning/Core; navigation and Next in the viewport; Next ×3
  with bar/position/chips each step; Finish only on the last; reload on the last restores
  `4 of 4 · 3/4`; Finish → `/summary`; performed record as above.
- **core, 390×844**: the forced-core reply corrected (2 provider calls, check-1 message); six units;
  Accessory names = both groupings; Core = dead bugs; no "lateral raises". Saved accessory section
  holds both blocks. Next from the guide then **reload before anything else** → still
  `Section 2 of 6 · 1/6` with the Warm-up complete (the defect above), no write. Accessory draws
  both groups as one section (`Accessory`, `Accessory`, four names); reload restores it; Next ×3
  (four bare inserts) → Finish → `/summary`.
- **accessories, 320×568**: five units, one Accessory with four names; `/workout` jump to Accessory
  → `3 / 5`, both groups in the one section; navigation in the viewport.

### Mutation checks (each restored and confirmed with `cmp`)

| Mutation | Result |
| --- | --- |
| Passed guides not restored on mount (`Workout.tsx`) | unit: 1 failed; e2e: 1 failed (the core case's reload past the guide) |
| `sessionProgress.total` counts only sections with blocks | unit: 5 failed; e2e: 4 failed |
| Review's Regenerate rendered before the sections | e2e: 4 failed |

### Older tests updated

None. No look or wording test was changed or deleted.

## Failures and corrections

- Movement-name readings: `/workout` rows carry the ordinal in the name span (`A1 `, `1. `) and an
  inline equipment span beside it; the readings now take the first span and strip the ordinal.
- Lint: `no-useless-assignment` on the write recorder's `let body = null`; fixed.
- Two mutation e2e runs waited out the host verification lock (another run held it) and did not
  run — environment, not a result; both were retried and ran (table above).

## Verification (exact, on the final tree)

No backend credentials here, and no paid model call, deployed function, migration or SQL.

- `npm ci`: exit 0.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test e2e/v4/task-017-sections.spec.ts --project=mobile`:
  4 passed (10.5 s).
  - **Synthetic** (no backend in this worktree): UI and contract proof only. The live
    disposable-backend run (real `persist_session`, `block_results`, reload, `complete_session`,
    `session_as_performed`) is the controller's.
- `npx vitest run src/state/v4-variable-sections.test.ts`: 9 passed.
- `npm test`: exit 0; 295 files; 6840 passed and 18 skipped (the skips are the backend cases of
  `v4-rls` / `v4-observation-reader`, with no credentials here — **not proof**).
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors and 175 warnings (base count; none in the files touched).
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: exit 0 ("database.types.ts is current").
- Screens looked at (synthetic, not committed): Review core 390, `/workout` Conditioning 4/5 at 390,
  Accessory 3/6 with both groupings at 390, Cooldown 4/4 at 320 with Finish. The session clock
  reads ~1835 h in synthetic screenshots (the session double's fixed `started_at`, as TASK-016
  noted), which also wraps the "Workout" title at 320 — a fixture artifact, not a product state.

## Open items and assumptions

1. **Next section still saves the section.** AC-03's "navigation never completes a section or
   writes actuals" is read as: Previous, the jump list and the guide timer complete nothing and
   write nothing; Next section is REQ-013's existing explicit section save, which writes one
   `block_results` row per block with nothing measured (no set log, no actual). Proved both ways.
   Precedent: TASK-016 kept the same reading.
2. **"Accessory", not "Accessories".** The app's section label (`sectionTypeLabel`) is "Accessory";
   the gallery fixture reads "Accessories". Kept (TASK-016 precedent) — for Eric's UAT.
3. **Two cards for two groupings.** On Review and `/workout` a second accessory grouping is a
   second card headed "Accessory" inside the one section (Round 7's one-card-per-block pattern);
   the gallery draws one "Accessories" card with four rows — for Eric's UAT.
4. **A repeated section type is not refused.** If a model returned two separate accessory sections
   they would be navigated truthfully as two sections (both real, neither empty). The prompt already
   asks for candidate-group order; refusing duplicates would be a new hard check with no database
   constraint behind it (the `HARD_CHECKS` table requires one), i.e. a migration and a generation
   change outside this task — not done; recorded for the owner.
5. **Order.** The accepted order is kept as composed (the core case puts Core after Conditioning,
   as the gallery does, though the prompt's candidate-group order would put it before); nothing
   re-sorts sections.
6. **Home's resume card** still derives a guide's status from the rows only (it has no shell
   record), so right after moving past a Warm-up it may still name the Warm-up. Not changed.
7. **Live run not done here.** No credentials in this worktree; the e2e runs live only under the
   controller. Live assumptions: the hosted catalog holds the committed seed's ids used here
   (TASK-016's list plus `goblet-reverse-lunges`, `arnold-press`, `dead-bugs`).

## Repair round 1 (2026-12-07)

- **Why:** verify passed this candidate's own checks (the 4 Playwright cases on the backend, the 9
  unit cases) but `npm test` failed on TASK-008's hosted reader cases (`pgCode 57014`, statement
  timeout). TASK-012 fixed that upstream (PR #798; serialized `backend-integration` vitest project,
  reader concurrency 2 with read retries, Finish through `complete_session_with_context`).
- **Merged** `origin/build/workout-v4-2026-12-03` at `fcbfa36e` (a merge, no rebase, no push). No
  conflicts. `e2e/support/v4-offline-generation.ts` auto-merged with both hunks kept: this task's
  synthetic `block_results` store write and TASK-012's `complete_session_with_context` →
  `complete_session` forward. TASK-012 changed nothing in `src/app/Workout.tsx`,
  `src/state/workout-persistence.ts` or `src/state/workout-progress.ts`; its Finish change lives in
  `src/data/sessions.ts` / `src/data/workout.ts` (the workout client's `complete` adds the prepared
  context), which the shell calls unchanged.
- **Spec change:** the normal case's Finish assertion named `POST /rpc/complete_session`; it now
  expects exactly one of `complete_session_with_context` or `complete_session` (the existing
  completion path either way, as `sessions.complete` falls back on a database without migration
  32). Nothing else in the tests changed.
- **Results on the merged tree:**
  - `node …/v2.mjs with-lock -- npx playwright test e2e/v4/task-017-sections.spec.ts --project=mobile`:
    4 passed (11.3 s), synthetic here (Finish offline through the new call).
  - `npx vitest run src/state/v4-variable-sections.test.ts`: 9 passed.
  - `npm test`: exit 0; 297 files; 6878 passed, 32 skipped (backend cases, no credentials here — not
    proof).
  - `npx tsc --noEmit`: exit 0. `npm run lint`: exit 0, 0 errors, 175 warnings (base count).
    `npm run build`: exit 0.

## Next action

Controller: commit, run the brief's commands with the backend env (the live mode of
`e2e/v4/task-017-sections.spec.ts`), and the independent review.
