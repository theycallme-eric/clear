# TASK-019 — Real disposable end-to-end adaptive loop proof (#783)

Body `clear-workout-v4-20261203`, attempt 1, base `24cc7327`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-019 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-019, AC-V4-019-01 … 04; completion owner of JOURNEY-012 (ENTRY-018, `/workout`). One central
proof, on the disposable backend, of the loop the earlier tasks built: `/workout` logging with
Effort → clear and correction → Finish → the in-call refresh (TASK-012), with the tab closed right
after the save and the save replayed → the bounded lookup (TASK-013) → `/generate` → `/review`'s one
supported recommendation → acceptance and Start (TASK-014) → the target stable through reload and
separate from a newly logged explicit actual. Pending, failed and stale context; a second athlete
for isolation; the History/reconstruction consumers. Refresh, lookup and generation time recorded
separately. No report screen. No metered call (the offline recorded-response path).

## Design

### The proof: `e2e/v4/task-019-adaptive-loop.spec.ts` (the task check)

Two describes.

**Offline groundwork (always runs; not proof of the loop):**

1. The fixture history decides what the live proof expects — TASK-008's derivation and TASK-011's
   engine (`preparedContextRecords`) over the same plan the live proof writes.
2. The lane's prepared-context lookup reads the backend as the athlete (the harness transport, below)
   — one query, the athlete's id/token/anon key, only the athlete's rows translated, a foreign row
   dropped by the shipped lookup's own defence; the unwired lane still reads nothing.
3. The request block the live proof expects: the plan's own computed records through the shipped
   lookup, the 600-byte bound and the serializer. The row's `increase` line is never cut, S4's
   share is stated, and no load appears.
4. No dedicated report screen: `src/app/router.tsx` serves exactly the routes it served before.

**On the disposable backend (serial; skips without credentials, saying why):** two namespaced
throwaway users (`clear-e2e-<namespace>-v4t019-<random>-a/b@example.com`), set up with the real
`complete_setup` (Home gym) and deleted in `afterAll` (asserted gone).

- *ENTRY-018 phone-390* (A):
  - History S1–S4 written through the product's own writers (`createWorkoutClients` with the
    prepared-context client: `persist_session`, `start_session`, `mutate_set_observation`,
    `block_results`, `complete_session_with_context` carrying the app's refresh).
  - Stored decisions asserted after S4: row hold 25 lb per hand (the date gap reassessed the
    reference), kettlebell goblet squat increase 26 → 35 (the next kettlebell, not +5), kg barbell
    bench hold 40 kg (a total), its superset partner and the partial/zero/unmeasured press no
    number, no record for any conditioning movement.
  - S4's save (conditioning only) wrote only the summary: every lifting record is identical before
    and after it, and the summary carries S4's measured share (0.6667).
  - S5 accepted as Review accepts (`preparedTargets` + `acceptTargets`: 25 lb per hand with
    provenance) and started — the journey's guard.
  - Browser `/workout`: set 1 logged at 45 lb with Effort, cleared (confirmation), logged again at
    25; set 2 at 20; set 3 at 25; set 2 corrected to 25. The correction's first send reaches the
    database but its answer is dropped; the set reads "On this device only"; the durable queue
    resends on `online` and the database answers `replayed`.
  - Finish: the saving call is passed to the database and the tab is closed before the app reads
    the answer.
  - Node (fresh client): every record ready; exactly one record for the row; it is the increase to
    30 lb per hand, valid through S5 + 14 days.
  - The exact save replayed: `invalid_transition`/completed, refresh `written: 0`, every record
    byte-identical. The correction replayed again: `replayed`.
  - A correction sent after Finish is refused (`invalid_transition`, migration 28) and changes
    nothing. The confirmed actuals: three sets of 12 at 25, set 2 at revision 2, the cleared
    observation gone.
  - AC-03: TASK-008's reader (history page + `session_as_performed`) → `preparedContextRecords`
    gives the same keys, policy versions, digests and payloads (minus the stamped revision) as the
    stored records.
  - Reopened tab: `/history/<S5>` shows the corrected actuals and the accepted 25 lb per hand
    target; `/history/<S1>` still shows 35 lb.
  - `/generate`: the lane's lookup reads A's rows as A once; the request block states
    `three-point-row | dumbbells | accessory | 8-12 | increase` and S4's `66.7% substantial` line,
    no load.
  - `/review`: `3 × 8–12 reps · 30 lb per hand`, exactly one `Suggested` action, no number on the
    press or anchor.
  - Start: the saved row is absolute 30 with the stored decision as provenance. Reload keeps 30. A
    35 lb × 10 set is its own single actual; reload keeps both apart.
  - S1–S4's `session_as_performed` and S5's accepted target are unchanged.
- *isolation phone-390* (B):
  - B's own Generate/Review: the lookup reads 0 rows, `PREPARED CONTEXT none`, no number.
  - As B: A's records read as `[]`; update/delete/forged insert are denied; both saving calls on
    A's session or prescription answer `not_found`; the shared refresh body refuses alone.
  - B's own refresh under the same context key is B's record (hold 20). A's records are identical
    throughout.
- *recovery phone-390* (A):
  - S6 finished in the browser while the refresh's window read answers 503 (retried, then a
    `failed` document). The save completes; the row and summary are `failed`, payload unchanged.
    Review and the request show the still-valid 25 lb reference / `hold`, never 30 or 35. Start
    accepts 25 under `v4-prepared-guidance.1`.
  - S7: rdl and row sets logged; the refresh is computed; the row set is then corrected under it;
    the save with the stale document completes as `stale`. The row and summary are `invalidated`,
    the new rdl context `pending`. Review shows no number and the request no row for them.

### JOURNEY-012's "Finish, correct one set"

Migration 28 accepts a correction or clear only while the workout is active (also in the
RUNNING-SUMMARY UAT list). The brief does not ask for a new late-edit privilege, so the supported
path is used and recorded:

- the athlete clears and corrects in `/workout`, then finishes, and the completion's refresh reads
  the final revisions;
- a correction sent after Finish is shown to be refused and to change nothing;
- a correction that lands under the refresh's computation invalidates the records — the
  late-correction case.

No product code was changed for it.

### Timings (AC-04)

Recorded by the live case. They are printed on one line (`TASK-019 adaptive loop timings {…}`, with
the commit) and attached as `adaptive-loop-timings.json`. Each is a separate figure:

- **refresh** — `computeMs` (the window read to the saving call) and `savingCallMs` (the one
  `complete_session_with_context` round trip, refresh inside), plus Finish-tap-to-saved;
- **lookup** — TASK-013's `preparedContextCost.lookupMs`, the hosted round trip and `addedBytes`;
- **generation** — the pipeline's `elapsedMs` and Generate-tap-to-Review. This is offline recorded
  reply time: there is no model inference, and it says so.

The figures exist only after the controller's run. None were measured here.

## Changes

- New `e2e/v4/task-019-adaptive-loop.spec.ts` (above).
- New `src/test/v4-adaptive-loop-fixtures.ts`: the fixture plan (S1–S5, B1). It gives the
  acceptances `persist_session` saves, each set's `mutate_set_observation` values, and the same
  sessions as `session_as_performed` payloads for the offline reading.
- `src/test/generation-reliability/composition-lane.ts`: optional third argument
  `LaneOptions.trainingContexts`, the transport the lookup's `GET /training_contexts` is sent
  through. Absent, it is the empty answer it always was; no existing caller passes it.
- `e2e/support/v4-offline-generation.ts`: `liveContexts` option (live only) and
  `liveContextLookup`. It sends the shipped query to the disposable backend with the athlete's
  id, token and anon key, and answers the lane with the athlete's own rows under the lane's user
  id, the same translation the harness already makes for the place id. Foreign rows pass through
  untranslated, so the lookup drops them, and they are counted. `installOfflineApp` returns
  `lookups`. Without the option, nothing changes.
- `e2e/support/backend.ts`: `client({ fetch })` (optional transport; global fetch when omitted)
  and `publicProject()` (URL and anon key only, for the product's own clients run as the athlete).
- No product code, migration, SQL, route, screen, prompt, gallery state or token changed. No older
  test was changed or deleted.

## Coverage map (AC-V4-019-02 items → where proven)

| Item | New proof (this task) | Existing tests reused unchanged |
| --- | --- | --- |
| Tab closure right after the save | ENTRY-018: save passed through, tab closed before the answer, records ready | TASK-012 backend "tab close" |
| Retry, duplicate replay, no double increment | Correction answer dropped → resend `replayed` (rev 2); completion replay `written: 0`, records identical | TASK-012 backend replay cases |
| Late correction invalidation | recovery: correction under the computation → `stale`, `invalidated` | TASK-012 backend stale case |
| Pending / failed / stale | recovery: failed (window 503) → reference 25; stale → invalidated; new context pending → defaults | TASK-013 guidance table, TASK-012 failed cases |
| Second user | isolation: reads, writes, saving calls, own refresh | TASK-012/013 RLS cases, `rls.spec.ts` |
| Null / zero / partial / unmeasured | press history → `none`, no number on Review | TASK-008 reader cases |
| Date gaps | row S1 → 28-day gap → reference reassessed to 25 | TASK-011 engine cases |
| Unit / equipment steps | dumbbell 25 → 30 per hand; kettlebell 26 → 35; kg barbell total | TASK-011 engine cases |
| Superset partner weights/Effort, omitted partner | bench hold 40 kg; partner (too hard, omitted) `none`, own record | TASK-008 superset case |
| Conditioning alone vs lifting | S4 save rewrote only the summary; no conditioning record; summary line in the request | TASK-009/012 summary cases |

## Verification (exact)

No backend credentials in this worktree, so the live describe skipped here. **The live half is not
proven by this run.** The controller's verify run is the evidence.

- `npm ci`: exit 0.
- `node …/agent-runner-v2/bin/v2.mjs with-lock -- npx playwright test
  e2e/v4/task-019-adaptive-loop.spec.ts --project=mobile`: exit 0, 4 passed (the offline
  groundwork), 3 skipped (the live cases: no credentials here). The offline request block for the
  plan's own records is 523 bytes, within the 600-byte bound. It carries both movement lines
  (`goblet-squat … increase`, `three-point-row … increase`) and S4's `66.7% substantial` line.
- Local rehearsal of the browser choreography (a scratch spec in synthetic mode, deleted, not
  committed). It ran under the host lock and passed. It covered:
  - log, clear and log again, correct with the dropped answer, `On this device only`, then the
    `online` resend answered `replayed`;
  - Finish's saving call;
  - `/history/:id` table and target;
  - returning-athlete Focus → Full body → Generate → Review `30 lb per hand` → Start → Accessory
    → reload → 35 lb actual → reload, then Cooldown → Finish.

  Findings folded into the spec: History reps read `12 reps`; the Focus value's `innerText` is
  CSS-capitalised (compare `textContent`); after a correction the standard movement's log stays open
  on its next entry, so it is closed.
- Fixture expectations checked offline first (scratch, then the spec's offline case):
  - after S4: row hold 25, goblet increase 35, bench hold 40 kg, partner none, press none, S4
    share 0.6667;
  - after S5 as finished: row increase 30, valid through S5 + 14;
  - S5 uncleared, uncorrected, or either one alone: hold 25.
- A local real-stack rehearsal (Supabase containers) was not possible: the session's permissions
  refused the Docker / Supabase CLI commands.
- `npm test`: exit 0, 302 files (301 passed, 1 skipped), 6915 passed, 37 skipped. The skipped
  cases are TASK-002/008/012/013's backend cases, as at base.
- Re-run after the last spec edit (the vitest files that read `e2e/` or the lane):
  `npx vitest run src/test/e2e-harness.test.ts src/test/e2e-otp-isolation.test.ts
  src/test/design-0143-evidence-harness.test.ts src/test/generation-reliability/release-gate.test.ts
  src/test/generation-reliability/composition-lane.test.ts`: 5 files, 185 passed.
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0, 0 errors, 172 warnings (base 172), none in a changed file.
- `npm run lint:ds`: exit 0.
- `npm run build`: exit 0.
- `npm run gen:types -- --check`: "src/data/database.types.ts is current".

## Open assumptions (for review / Eric)

- **"Finish, correct one set"** is read as described above: correct while active, then Finish.
  Corrections after Finish stay refused (migration 28). A post-Finish correction privilege would be
  a product decision.
- **The lane's lookup user id is translated** at the harness boundary. The lane composes as its
  own user over the committed seed's candidates, so a live lookup must be re-addressed. RLS on the
  real backend is still the authority: the athlete's token is used and foreign rows are counted,
  never translated.
- **The S5 session is created through the product writers**, not through a Generate → Review →
  Start in the browser. ENTRY-018's guard is "an accepted active session exists". It is accepted
  with Review's own `preparedTargets`/`acceptTargets`, so it carries the 25 lb per hand target as
  Review would.
- **UTC throughout.** The browser runs in UTC and the fixture dates count back from the UTC day. A
  run that crosses UTC midnight between collection and the Generate step would mismatch the
  request date [inferred: rare].
- **Generation time is offline.** The recorded reply has no model inference, so it is not a real
  end-to-end Generate time. TASK-021's one live call is the place for that.
- The superset is at a "travel gym" logged in kg with barbell movements. That keeps its records out
  of the Home-gym composition's three movement rows, so the row's line is never cut.

## Next action

Controller: run the brief's commands with `.env.runner.local` in place. The three live cases are
the completion evidence, and their output line records the timings with the commit. Then the
independent review.
