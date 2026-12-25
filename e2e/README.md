# E2E suite (ENV-07)

CLEAR runs the mobile Chromium project only. `npm run e2e` selects
`--project=mobile`. The default phone has touch and a coarse pointer at
390 × 844. The private sample and authenticated journeys also exercise
320 × 568. For ordinary local reports use `npm run e2e:report`.

## Pinned mobile verification

Use this procedure for the HYROX run and lift changes in
[the project map](../PROJECT_MAP.md#mobile-preview-and-regression).
The general seed, reset and reporting instructions below do **not** apply to
these private cases. On a shared Runner V2 host, prefix every browser or
dev-server command with `node "$V2_CLI" with-lock --`, using the absolute
installed path to `v2.mjs`. The runner locks its own verification commands.

### Launch and reset the sample

From a clean install (`npm ci`), run `npm run build:clear-p2`, then
`npm run preview:clear-p2` for loopback. For a phone, use existing protected
access to a dedicated origin serving `node_modules/.clear-p2-preview` at
its root. If that access is absent, leave phone review pending. Never expose
the server publicly or copy the output into the app, gallery or service
worker. No account or service configuration is needed for the sample.

Start at `/` for a past run, a lift and an unchecked planned run. Use
`/?history=empty` or `/?history=linked` for alternatives and `/?retry=1`
to lose the first save acknowledgement. Refresh restores that URL's starting
state. Use only the supplied synthetic downloads. Delete local copies when
finished. If reading fails, cancel and complete the form manually. A failed
build guard requires [input and output review](../docs/journal/clear-mobile-preview-20261224/TASK-002.md)
before changing pins.

### Trusted setup and scoped cleanup

Only the approved controller stages test access. Check the executable
toolchain, Chromium launch, service reachability, project pin, key roles and
the running frontend's public configuration before provisioning. Require
local Vite, the existing isolated `clear-hyrox-test` and explicit provisioning
authority. External targets exclude the private suites. Keep admin operations
in Node. Never supply credentials to the sample, a worker or a deployment.

The [trusted fixture](support/clear-p2-trusted.ts) provisions two synthetic
users with separate normal sessions. It also tests signed-out denial.
[Lifecycle cleanup](support/clear-p2-trusted/lifecycle.ts) runs on success or
failure and verifies account removal and the activity cascade. After an
interruption, the next approved run of that task on the same host and E2E
namespace recovers only marked matching slots whose worker is dead. Stop on
unverified ownership or failed cleanup and escalate to the controller. Never
run a shared reset, stale sweep or migration for this procedure.

The [coexistence spec](clear-p2-coexistence.spec.ts) reads the owner's
planned run and lift together from storage and Previous workouts, checks
the peer remains empty and verifies weekly credit. It repeats those checks
after independent sample edits and again after refresh, then checks Day.
The primary `visit` fixture stays bound to the owner. The task-specific
[second phone](support/clear-p2-coexistence.ts) uses a fresh context,
network and storage monitoring, full axe scans and unconditional teardown.
Private cases disable trace, screenshots, video and raw report attachments.
Do not retain images, recognized text, page dumps, user records or tokens.

### Compare and review one commit

1. Pin a clean baseline worktree at
   `5906bba11e711c4dc6819a592ea14e19c564c8fe` and a clean reconciled
   descendant. Run `npm ci` in each. Keep existing B05 review references
   available outside the trees. Use the controller's approved test setup
   in both. Reserve a controller-owned evidence directory outside both.
2. From the candidate, under the shared lock, run
   `npm run e2e:compare -- /absolute/base /absolute/evidence`.
   Omit `--checkpoint`. The wrapper discovers each target, then runs the
   affected cases through `npm run e2e`. It can reuse the exact matching
   baseline in that directory. Keep all earlier attempts. Do not replay
   the predecessor task commands separately.
3. Match `run-*/discovery.json` to `base.json`, `candidate.json` and
   `comparison.json`. Verify stage `final`, both SHAs, target, tool versions,
   mode, filters, selected IDs, assertion hashes, all attempts, status and
   process exits. Require all seven private suites locally and both new
   phone cases. Reject missing, duplicate, skipped, narrowed, failed or
   mismatched evidence, including a failure followed by a pass. Inspect
   each changed assertion. A rename needs the old and new IDs, requirement,
   reason and replacement proof. Keep look or wording observations for UAT.
4. Preserve repository checks and protected jobs. Recheck Home and generation
   if startup or shared routing changes. Neither changed here. On any changed
   integrated revision, rerun the affected comparison and review that commit.
   Record the independent reviewer, SHA, run reference, findings and verdict
   in the controller's existing TASK-009 review and PR. A checkpoint, an
   earlier review or discovery alone cannot satisfy that gate.

**Isolation failure makes the preview unsafe.** Stop local use, keep the
failed metadata and flag it for immediate withdrawal by its authorized owner.
Investigate and rerun isolation and the integrated comparison before reuse.
Keep manual logging available. The existing rollback build is
`npm run build -- --mode run-reader-off`. Preserve stored activities. These
checks grant no release, deployment, withdrawal or scanner enablement authority.

### Comparison evidence

Controller body `clear-mobile-preview-20261224`, under
`logs/mobile-comparison/`. The following are **earlier** observations.
`run-o1cSI8` compared the pinned base against
`1583fdeac1aee67cb353af47b2ee31ce796d9f12` with Playwright 1.63.0.
No changed assertions, skips, retries or comparison problems were recorded.

| Target | Base | Earlier candidate | Interpretation |
|---|---:|---:|---|
| Trusted local default | 55/55 passed | 97/97 passed | Includes authenticated calendar and private reader |
| Local run-reader-off | 1/1 passed | 1/1 passed | Existing scheduled run requires no file input |
| Local synthetic-calendar | 1/1 passed | 1/1 passed | Only the intercepted month uses standard capture, with disposable output |
| External preview selection | 621 | 621 | Matching discovery only, no deployed execution |

The 57 retained cases on each side cover `hyrox-scan-review` (8, including
hosted replay), manual run (2) and lift (4), row units (2), corrections (4),
calendar (6), progress (2), `hyrox-range` (4), `hyrox-weight-chart` (5),
`hyrox-weigh-in` (5), History (5), streak (6) and auth boundaries (4).
The earlier candidate added sample entry (4), run review (22), trusted run
(4), sample and trusted lift (2 each) and isolation (8).

Retain `run-25Rdo7` (56/57 and 76/77). Both revisions ran the legacy
no-picker assertion on a reader-enabled build. Retain `run-d6npNa` (56/57
and 98/99). The rollback case passed but both synthetic month scans failed
contrast with trace off. [TASK-006](../docs/journal/clear-mobile-preview-20261224/TASK-006.md)
records the reproduction and target corrections. No old assertion was
changed. Authenticated and reader cases keep capture off.

**Final evidence is pending at authoring.** Match the exact candidate SHA in
the controller's final comparison to its `reviews/TASK-009-a1-*.json`
independent verdict and [issue #934](https://github.com/theycallme-eric/clear/issues/934)
PR. Check for two additional coexistence executions. Only the matching
reviewed result counts. This document does not certify its own commit.

### Future mobile intake

Add a row per changed journey and update the [map](../PROJECT_MAP.md#future-mobile-intake).
The shared files live in `e2e/support/`. Proof names refer to
`clear-p2-*.spec.ts`. Each mobile target uses both phone sizes.

| Journey | Preserved behavior | Sample | Automated proof | Device proof | Base | Target | Dependencies | Shared files | Owner | Evidence | Changed-test rationale | Rollback |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Run | Checkoff, manual fallback, date and purpose, one linked completion | Day, add past, previous and reopen with each PNG and JPEG | run-review, trusted-run, isolation, coexistence | Physical Safari privacy and touch pending | 5906bba1 | Sample and trusted local mobile | TASK-003, 004, 006 and mixed lift | `clear-p2-scenarios.ts`, `clear-p2-sample/server.ts`, `clear-p2-trusted.ts` | TASK-003 and 004, TASK-009 integration | run-o1cSI8 checkpoint, final pending | Added mixed readback to detect lost or duplicate credit across reset | Authorized owner withdraws sample, keep manual run via run-reader-off |
| Lift | Manual time, effort, HR and independent sets and units | Edit bench and accessory, reopen and refresh | sample-lift, trusted-lift, isolation, coexistence | Physical keyboard, touch and scrolling pending | 5906bba1 | Sample and trusted local mobile | TASK-004, 006, 007, 008 and mixed run | `clear-p2-scenarios.ts`, `clear-p2-sample/server.ts`, `clear-p2-trusted.ts` | TASK-007 and 008, TASK-009 integration | run-o1cSI8 checkpoint, final pending | Added independent sample and owner values to detect history leakage | Authorized owner withdraws sample, preserve manual lift and saved records |

Keep device observations separate. Inspect Safari storage, network, worker
teardown, telemetry, errors and replay for each format and run path. Check
real keyboard occlusion, scrolling, focus and unit handling on lifts. Record
device, OS, revision, path and observed outcome without raw captures. Chromium
emulation cannot establish any missing physical observation.

## Where it runs

One variable decides:

| `E2E_BASE_URL` | Target | Who does this |
|---|---|---|
| unset | `http://localhost:5173`, started by the suite (`npm run e2e:server`) | a laptop |
| set | that origin, and the suite starts nothing | CI, pointed at the preview deployment |

`npm run e2e:server` is Vite — the same dev server `npm run dev` starts, without
ENV-04's preflight. The preflight exists to explain a missing `.env` to a human
about to lose a morning; the harness answers the same question itself and skips
what it cannot run, which is why the suite still does something useful on a
machine with no credentials.

## Credentials

Three variables, none of them ever in `.env.example` and none of them ever under
a `VITE_` prefix:

| Variable | What | Where |
|---|---|---|
| `SUPABASE_URL` | project URL (`VITE_SUPABASE_URL` is accepted) | Supabase → Project Settings → API |
| `SUPABASE_ANON_KEY` | anon/public key (`VITE_SUPABASE_ANON_KEY` is accepted) | same page |
| `SUPABASE_SERVICE_ROLE_KEY` | **secret.** Creates and deletes users | same page, `service_role` |

Locally they go in `.env.local`. Agent Runner workspaces also read the ignored
`.env.runner.local` and `.env.audit.local` files copied by the external Runner
contract. Explicit process and CI variables take precedence over either local
file source; in CI they are repository secrets. The preview
job deliberately receives **none** of them because it executes pull-request
code. Accessibility, shell and viewport checks run against that preview while
the backend specs skip with the missing-credential reason printed.

Two other jobs are privileged, and they are privileged for different reasons:

| Job | When | Runs | Why it may hold the key |
|---|---|---|---|
| `rls-standing` | every pull request, branches of this repository only | `rls.spec.ts` | REQ-007 asks for the cross-user matrix *before* a merge, not after. It starts no browser against an untrusted origin and works in its own namespace |
| `backend-e2e` | push to `main` | OTP + RLS + D6 + Settings | reviewed and merged code, with no paid model call |
| `deployed-journeys` | successful Vercel **Production** deployment | History, locations, and appearance against that deployment's URL, from that deployment's commit | the job first verifies the deployed SHA is `main`'s exact head; every automatic journey is model-free |
| `live-model-canary` | explicit workflow dispatch for a release | `npm run gr:lanes`, then `core-loop.spec.ts` with no retries | one declared Anthropic call, one canary at a time, against the supplied production URL and exact `main` SHA |

The release journey is gated twice. Without `LIVE_MODEL_TESTS=1` it is skipped.
With it, `core-loop.spec.ts` first asks `scripts/generation-reliability/release-gate.mjs`
whether the fast contract, composition and critical browser lanes have passed
for the commit checked out, and refuses — naming the lane, before any user is
created — if one has not. `npm run gr:lanes` (or `-- fast-contract`,
`-- composition`, `-- critical-browser`) runs them on a clean tree with the
opt-in removed and records each pass under `release-evidence/<commit>/lanes/`;
a browser lane that skipped for want of credentials is not recorded. Pass or
fail, the journey writes `release-evidence/<commit>/release-journey.json` with
the request id, HTTP status, typed error code and failure class, and nothing
else. The directory is ignored by git and uploaded with the canary's artifacts.

`generation-database-lane.spec.ts` (GR-05) is in none of these jobs. It is run
on demand, after a catalog deployment, with
`npx playwright test e2e/generation-database-lane.spec.ts --project=mobile`:
it creates its own `clear-e2e-<namespace>-gr-db-*` users, calls the candidate
RPC and `persist_session` as them, makes no model call, and has deleted them by
the time it reports. Without credentials it skips with the reason above.

`generation-deployed-matrix.spec.ts` (GR-07) is also on demand, once per
release, after the database lane:
`npx playwright test e2e/generation-deployed-matrix.spec.ts --project=mobile`.
It always drives the deployed application — `E2E_BASE_URL` if set, otherwise
the public alias of the newest ready production deployment, read with
`VERCEL_TOKEN` — never the local dev server. Nine
`clear-e2e-<namespace>-gr-uat-*` users are walked to Review with generation
answered from the deployed candidate RPC, so there is no model call, and each
is deleted as its entry finishes. It rewrites
`docs/process/generation-reliability/release-evidence.json`; commit that file.

A pull request **from a fork** receives no secret from GitHub, so `rls-standing`
skips rather than failing confusingly. What still runs there is the half that
needs no database: the disposition audit below, in both this suite and `CI`.

`rls-standing` also waits on one repository variable, `E2E_LIVE_SCHEMA_READY`.
The reused Supabase project still holds the *previous* application's schema —
applying the rebuild's migrations is TASK-072, behind the off-machine-backup
gate in `docs/backend/live-inventory.md`. Until that lands, the fixtures cannot
be seeded into the live project and this job would report a schema gap as an
RLS failure on every pull request. Set the variable to `true` in the change
that pushes the migrations and the standing check begins gating merges; no edit
to the workflow is needed.

### Protected Vercel previews

Vercel Authentication protects preview deployments before Clear itself loads.
The preview job receives one separate repository secret,
`VERCEL_AUTOMATION_BYPASS_SECRET`, and Playwright sends it as Vercel's
documented `x-vercel-protection-bypass` header plus the bypass-cookie request.
It grants automated HTTP access to this project's protected previews only: it
is not a Vercel account token and it grants no Supabase access. The value is
dedicated and revocable. If it is missing in preview CI, the harness fails
before opening a browser instead of testing Vercel's login page by mistake.

## Test users, without an inbox

CLEAR signs in with a one-time code sent by email, which no test can read. The
harness does not try to: `scripts/e2e/client.mjs` asks GoTrue's **admin** API to
create an already-confirmed user, then mints a session directly through
`generate_link` + `verify`.

The OTP path itself is exercised **once**, in `e2e/auth-otp.spec.ts` — a real
project-configured numeric code, verified through the public endpoint with the anon key, and
proved unusable a second time or once it has expired. It provisions and deletes its own
namespaced user, so it leaves nothing behind. Every other spec takes a minted session. When
AUTH-02 builds the send-and-verify screen, its browser half belongs in that file
and nowhere else.

### One session from the real screen, shared (REQ-019)

`e2e/support/authenticated-session.ts` is the one place a session comes from
the sign-in screen and is then handed on. Its worker fixture,
`authenticatedSession`, walks Welcome → `/login` → Home → Generate once per
worker as a namespaced, onboarded user it provisions and deletes, and counts
what the walk sent: one code request, one verification, no generation request.
`authenticatedPage` is the test's page with that session already in storage.

```ts
import { expect, test } from './support/authenticated-session'

test('…', async ({ authenticatedPage: page, visit }) => {
  await visit('/generate') // signed in; no code requested, issued or verified
})
```

The generation browser lanes take their session this way rather than
authenticating again. `e2e/session-continuity.spec.ts` holds the journey to
those counts and proves a second test consumes the fixture with no call to
`/auth/v1/otp` or `/auth/v1/verify`. Specs that are not about generation keep
using `mintSession`.

## Paid model boundary

The ordinary unit, integration, preview, trusted-backend, and automatic
Production-deployment suites make **zero Anthropic calls**. Model behavior is
covered there with deterministic response fixtures and request interception.
Even on a machine with all Supabase credentials, paid specs skip unless
`LIVE_MODEL_TESTS=1` is explicitly present. A broad `npm run e2e` therefore
cannot multiply paid calls across the mobile suite.

The sole recurring paid proof is the manually dispatched `live-model-canary`
job. It runs `e2e/core-loop.spec.ts` once, with Playwright retries disabled,
and declares an expected budget of exactly one workout generation before it
starts. The deployed function normally makes one provider attempt and may make
one corrected/transient retry, so the honest provider-call ceiling is two.
That walk covers the deployed function, Review, persistence, Workout, Summary,
and Home, so a second generation-only job would pay twice for overlapping
evidence.

`e2e/generation-persistence.spec.ts` remains a targeted operator diagnostic for
the backend boundary. It is not part of routine CI and must not be run in a
loop. Its invocation must include `LIVE_MODEL_TESTS=1`. One-off requirements
such as TASK-014 may still authorize a small, explicit number of paid journeys;
their issue must state that count.

## Seed and reset

For the general harness only. [Private mobile cleanup](#trusted-setup-and-scoped-cleanup) uses a separate lifecycle.

```sh
npm run e2e:seed             # two confirmed users, each owning one row per user table
npm run e2e:reset            # both users and everything that hangs off them, gone
npm run e2e:reset -- --stale # the above, plus namespaces abandoned by dead runs
```

Both are idempotent and both are safe to interrupt:

- every key is **derived from the namespace and nothing else**
  (`scripts/e2e/namespace.mjs`), so a second run writes the same rows rather
  than more rows;
- **seed resets first**, so it jumps to a known state instead of editing an
  unknown one — a run killed halfway cannot poison the next;
- **reset is one delete per user.** `auth.users` cascades all the way down, so
  there is no teardown order to get wrong and no partial teardown to leave.

`src/test/e2e-lifecycle.test.ts` proves all three against a double, on every
pull request, with no database.

### One namespace per run

`E2E_NAMESPACE` decides which users and which primary keys a run owns — `local`
by default, `pr-<number>` in CI. It exists because the standing check now runs
on **every** pull request against one shared Supabase project: without it, two
pull requests testing at the same moment would seed over each other, and since
seeding resets first, the second one would delete the first one's users
mid-run. That reports as an RLS failure and is not one.

The cost of per-run namespaces is orphans — a cancelled job's pull request
number never comes round again, so no later `reset` knows those addresses.
`--stale` sweeps them by prefix: `clear-e2e-…@example.com`, older than two
hours, which is longer than any job here is allowed to take. A run still in
flight is never touched, and neither is an address this harness did not create.

## RLS is a standing check

`e2e/rls.spec.ts` re-proves the policies on every run rather than trusting the
one-time reading DATA-01 did. User A holds a real token, user B owns real rows,
and for every user-owned table A must read none of them, update none of them,
delete none of them, and be refused when forging one. Three things make the
green mean something:

- **the seed is symmetric.** B reads their own row and writes to it, so "A sees
  zero" sits next to "B sees one" — a policy that denied everybody would
  otherwise pass every assertion in the file;
- **each refusal is checked at the row.** After every denied write the row is
  read back with the service role and compared: a 403 over a mutation that
  happened anyway would not survive it;
- **the run cleans up after itself,** then asserts that it did — users gone,
  fixture rows gone, checked past the policies rather than through them.

### Adding a table means answering for it

The matrix is not a list anybody maintains. It is every `cross-user` entry in
`scripts/e2e/dispositions.mjs`, and that register is compared against
`supabase/migrations/` — by the first test in `rls.spec.ts` and again in
`src/test/rls-standing-matrix.test.ts`, which needs no credentials.

A new table therefore has exactly two ways to pass, and both are a decision
written down:

| Disposition | Means | Consequence |
|---|---|---|
| `cross-user` | a person owns these rows | joins the matrix; every run proves another user is denied read and write |
| `shared-reference` | catalog data, owned by nobody | excluded, with the sentence saying why |

Saying nothing is not one of them: an undisposed table fails the build, as does
a disposition whose table is gone, and as does a table called user-owned whose
migration never enabled row-level security.

## Accessibility

There is no `page.goto` in any spec. The `visit` fixture navigates **and** runs
`axe-core`, so a screen cannot be reached without being scanned, and
`src/test/e2e-harness.test.ts` fails if a spec reaches for the bare navigation.
A violation fails the run. Ordinary cases attach the offending rules and nodes
as JSON. Private checks report rule IDs without raw attachments.

**Which screens get scanned is `screens.ts`, derived from `required-routes.ts`
(REQ-010).** The inventory transcribes every screen IA.md §4 heads — the
transient Loading screen included — and the journeys each belongs to, without
importing the router. `screens.ts` is derived from it and walked by
`app-shell.spec.ts` and `reduced-motion.spec.ts`. The unit suite then holds the
router to the inventory (`src/test/required-routes.test.ts`): a required route
the router does not serve fails CI, so a screen cannot vanish from the product
and the suite together. The reverse still holds too — a route the router gains
and the inventory does not name fails. A required route not mounted yet is
recorded with `pendingOwner`, the recovery node that owns it; the suite fails
as soon as the router serves it, so the marker cannot outlive the gap. Adding a
screen is adding an entry to `required-routes.ts`.

`reduced-motion.spec.ts` runs the same list with `prefers-reduced-motion: reduce`
emulated and asserts the screen arrives already finished: nothing still
animating, nothing blanked by a silenced entrance, nothing to wait out before
the screen can be used (CORE-05).

## Focus ownership

`focus-ownership.spec.ts` (REQ-010, REQ-011) walks the sign-in form — email
step and one-time code step — and Settings with the Tab key, in every skin in
`SKINS` and again under emulated forced colours. At each stop it reads the
*computed* style of the rendered page against a capture taken with nothing
focused: the focused control (or the box that visibly is a checkbox) must
change its outline geometry, and every chamfered ancestor — the Card body —
must paint exactly as it did at rest. Under forced colours the control's
indicator must be `Highlight`, as the browser resolves it, and the card's must
not.

It needs no credentials. Supabase is stubbed at the browser's edge with
`page.route` — `/otp` answers 200, a seeded session stands in for the verify
step, PostgREST answers one onboarded profile — so no email is sent and the
same file runs against a laptop or the deployed exact head. A build with no
`VITE_SUPABASE_URL` makes no request to stub, so its code-step and Settings
tests skip by name; the email-step tests still run.

## When something fails

Ordinary failures retain a **trace** and a **screenshot**. Use
`npm run e2e:report` locally or the `playwright-report` artifact in CI.
Private cases use the restricted reporting policy above. Both
directories are git-ignored — a trace can contain a session token.
