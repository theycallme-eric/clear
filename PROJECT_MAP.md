# Project map

This is the honest ENV-01 scaffold. Update it only when a directory boundary or data flow changes.

| Path | Boundary | New files belong here when… |
|---|---|---|
| `src/app/` | App composition and routing | adding a route, screen, or route-level boundary |
| `src/app/hyrox/` | `Hyrox.tsx` composes the protected workspace. `navigation.ts` owns overview URL and return state. `access.ts` binds the live account and trusted catalog to `src/data/hyrox-track.ts`. `weight-access.ts` binds the live account to `src/data/hyrox-weight-store.ts` for independent daily measurements in `body_weights`. | adding a HYROX route section or panel under the shared shell |
| `src/gallery/` | Independent public visual-library entry; no account/session clients or test providers | mounting shared component examples outside product startup; the existing register/renderers in `src/dev/` stay shared |
| `src/data/` | External data and persistence | talking to Supabase, the catalog, or another backend |
| `src/state/` | Client state, and the cross-process contracts it is parsed from | adding a query hook, state machine, cross-screen workflow, or the schema a payload crossing a boundary is validated by |
| `src/ui/` | App-owned presentation | adding a reusable domain component not supplied by the design system |
| `src/ui/crt-glass/` | The CRT Glass field (effects REQ-005): `preset.ts` is the only owner of its numbers; `motion-clock.ts` the clock and frame scheduler; `renderer.ts` + `shaders.ts` the WebGL2 pass, loaded only as a lazy chunk; `scanline-field.tsx` the lifecycle owner that reads the shared Visual effects policy | changing the CRT parameters (one edit in `preset.ts`, then the fidelity spec), the pass, or when it loads; never DOM capture, and not where it mounts (the texture surface owns that) |
| `src/ui/crt-field/` | The live CRT Glass field on real HTML (effects REQ-006): `config.ts` is the one shipping configuration (appearance, cadence, identity) and its public API; `crt-field.tsx` + `crt-field.css` own layers, masking and lifecycle only. Mounted once by the root effects host in `RootLayout.tsx`, its viewport instance uses a pointer-transparent manual popover to stay above native dialogs; contained gallery specimens remain local. The retired atmosphere, frame and dialog-backdrop scans are overridden in `src/styles/atmosphere.css` | tuning the field (one edit in `config.ts`, bump its `id`, then `e2e/effects/crt-composition-fidelity.spec.ts` and `crt-live-overhead.spec.ts`); never DOM capture, readback or CSS keyframes. `src/ui/crt-glass/` stays as the raster reference |
| `src/ui/refinements/` | Accepted workout refinements (gallery reference `eded158c…`, REUSE.md): `tokens.css` is the one file of app-owned semantic variables over Foundation tokens; `presentation.css` the shared recipes; `movement.tsx` the movement hierarchy and peer grouping (`MovementIdentity` / `MovementList` / `MovementGroupHeader`) that Review (`review-block.tsx`, `review-exercise-row.tsx`) and the live frame (`block-renderers-frame.tsx`) both draw; `workout-card.tsx` the one block card with the shared static header and each context's slot (`WorkoutCard`, Review's `ReviewMovement` with Swap, the live `LiveMovement` with set progress); `movement-readings.ts` the shared name/equipment/prescribed-load readings; `overview.tsx` the accepted Overview facts, Required equipment group and summary metric card (`OverviewFacts` / `EquipmentSummary` / `SummaryMetric`) that Review's and the saved workout's Overview and the completed Summary draw. The timed Start/Pause/Resume/Finish hierarchy is `src/ui/timed-workout-flow.tsx` (`TimedWorkoutActions`, the `.clr-timed-actions` slot) over the shared pause arithmetic in `src/state/timed-lifecycle.ts`, composed by the EMOM, AMRAP, For Time and ladder renderers, which keep their own clocks and records. `deadline-timer.tsx` is the whole timer body every live clock draws (`DeadlineTimer`, consolidating the former `TimerFrame`; the one-row `.clr-workout-header` recipe is in `presentation.css`), reading each clock's existing owner through `src/state/timed-clock.ts` (a reading contract, not a clock). It is also the one owner of the recovered countdown warning: eligibility is `countdown-warning.ts` (colour at 10 s, edge at 5 s while running, elapsed-only never), read from each clock's deadline through `src/state/countdown-urgency.ts`; the warning's exact values are in `tokens.css` (ledger EXC-07) and it draws one deduplicated pointer-transparent screen-edge aura, portalled into the topmost open native dialog, on the timer's own document-timeline phase. `timed-result-log.tsx` is the timed-results log in the simple hierarchy (`TimedResultLog`: one title, then its result groups; its AMRAP family groups rounds and the partial round; its For Time and ladder families ask Work completed — Complete beside Incomplete in one row, `.clr-timed-completion` — then the existing three-face effort, `SetEffortChoice` from `src/ui/set-effort.tsx`), presentation over each format controller's own record and writer — since TASK-015 also the accepted per-movement groups of its AMRAP, For Time and ladder families (`MovementEntryLog`: the amount completed in the round the partial belongs to, in the movement's unit, and the actual load used, each only where it applies; blank unrecorded, a typed 0 kept, the row rule refusing inline; `.clr-timed-log__group-title`, `--logging-movement-gap`) — and `quantity.tsx` the one framed count (`QuantitySelector`: framed minus and plus around a distinct value, blank distinct from zero, no reset); the AMRAP renderer composes both after its work, and the For Time and ladder renderers compose the completion family (the For Time keeps the athlete's answer on its race record, `workCompleted` in `for-time.ts`, saved as `completed_under_cap`; the categorical effort is reported to the shell and saved as `block_results.effort`, TASK-015), and the EMOM renderer composes its EMOM family once the schedule ends (no minutes-completed counter or completion question; the optional notes for an exception, reported as the block's existing `block_results.notes` and never as a minutes tally or timing). `ladder.tsx` is the compact truthful ladder prescription: `LadderPrescription` (one concise line per movement — compact equipment, whole progression or fixed companion target, prescribed load) over `LadderRounds` (every round as a wrapping read-only tile in the ×/· notation, the fixed companion in each), read from the prescription columns through `src/state/ladder.ts` (`ladderProgressionText`, `ladderRoundReadings`, over `ladderRungs`); the ladder renderer draws it for every ladder, and Review draws `LadderRounds` read-only under its accepted movement rows (`ReviewBlockView.ladderRounds`). The same owner holds the ordered progress (TASK-013): while a raced ladder's clock runs or is paused its round tiles are the live check-off (shared `Chip` toggles, the pressed prefix, `ladderPrefixAfterTap`, and the count), and `LadderCompletion` is the result log's rep-first wrapping tiles (target largest, round secondary, unit its own row; no tick), which `TimedResultLog`'s ladder family draws under Complete / Incomplete; the ladder renderer keeps the attempt — clock, progress and answer — in TASK-032's durable record (`usePersistedLadder`) and imports the checked prefix into the log at Finish or the cap | adding an accepted refinement owner or semantic variable; never a route-local look-alike. Stable gallery states live at `/gallery/refinements?state=…` (`src/dev/gallery-refinements.tsx`; named scenes in `src/dev/gallery-refinement-scenes.tsx`; the live ladder in `src/dev/gallery-refinement-flow.tsx`; the header and timer frames in `src/dev/gallery-refinement-timers.tsx`; the logging forms — the EMOM, AMRAP, For Time and ladder results so far, and the `cards` state's live EMOM — in `src/dev/gallery-refinement-forms.tsx`) |
| `src/design-system/` | Vendored public design surface | integrating a versioned export in DS-01; never for app-owned components |
| `src/styles/` | App-owned CSS the export does not ship | composing the shipped motion vocabulary or skin; never new visual ideas or raw values |
| `src/test/` | Shared test setup | adding test-only configuration or helpers |
| `docs/` | Frozen baseline and deep specs | recording product/design/process knowledge, not runtime code |
| `docs/design/library/` | Visual-library ownership, source and review workflow | documenting canonical component use, gallery coverage and approved visual handoff |
| `docs/backend/` | REQ-008 backend gate: live inventory, dispositions, rollback, post-cutover checks, and read-only evidence from the previous app | recording reused-Supabase-project audit state; never runtime code |
| `public/` | Files served verbatim at the origin root: the web app manifest, the scalable icon, the SET-01 per-skin favicons in `icons/`, and the PWA-01 service worker | a browser or platform must fetch it by a fixed URL, unhashed — never for anything the bundle can import |
| `supabase/` | The Supabase CLI's project root: `config.toml`, the migration series, and the Deno functions it deploys | changing how the CLI reaches the project or what it deploys; never a contract, a schema, or anything both runtimes share — those live under `src/` and are imported from here |
| `supabase/templates/` | Reviewable source for hosted Supabase Auth emails. These are copied into the Auth dashboard and checked for drift; migrations and function deploys do not publish them | changing what a person receives from a Supabase Auth email; never treating an admin-generated OTP as proof that the hosted message renders it |
| `supabase/migrations/` | Schema as SQL, one rebuild migration per domain, applied in foreign-key order. The previous app's retired SQL is evidence under `docs/backend/evidence/previous-migrations/`, never runnable history here | adding or amending a schema domain; never seeds, which are DATA-02's |
| `supabase/seed/` | Catalog content as SQL, generated by `npm run seed` and listed in `[db.seed]`. Read its README before editing — a hand edit is overwritten by the next run and fails `npm run seed -- --check` | never by hand; change `scripts/catalog-seed/` or the capture it reads |
| `supabase/functions/` | The Deno functions, one directory each, over GEN-01's shared envelope in `_shared/`. Read its README: nothing here declares a schema, and a function file is a handler plus the arguments that configure the shell | adding an AI function, or changing what every function does at its edges; never a contract, which is `src/state/schemas.ts`'s |
| `e2e/` | ENV-07's Playwright suite: specs, the `visit` fixture that navigates and scans in one act, and `support/` for what a spec needs before a browser exists. `required-routes.ts` is REQ-010's route and journey inventory — IA.md §4 stated independently of the router, which the unit suite holds the router to — and `screens.ts` is derived from it. Outside `src/` on purpose — the harness must never be reachable from the bundle | adding an end-to-end spec, a fixture every spec shares, or a required screen (to `required-routes.ts`, never by reading the router); never app runtime code, and never a `page.goto` |
| [Mobile preview and regression](#mobile-preview-and-regression) | Dedicated test build, scoped accounts and paired local mobile results | adding an isolated sample or proving a changed logging journey |
| `scripts/` | Repository automation | adding a deterministic local or CI maintenance command |
| `scripts/e2e/` | ENV-07's privileged half: the GoTrue-admin/PostgREST client, the per-run test namespace, the seed/reset/sweep lifecycle (`npm run e2e:seed` / `e2e:reset [-- --stale]`), and `dispositions.mjs` — the standing-test answer for every table the migrations create. The only code in the repository that touches the service-role key, and it runs in Node, never in a browser | changing who the test users are, what they own, how a session is minted, or what a new table's standing disposition is; never for assertions, which are `e2e/`'s |
| `scripts/gen-types/` | DATA-03's generator (`npm run gen:types`): reads `supabase/migrations/`, writes `src/data/database.types.ts`, and fails on drift under `--check`. Offline — it opens no connection and reads no credential | changing what the generated types contain or which SQL the reader understands; never by editing the generated file |
| `scripts/generate-pwa-icons.mjs` | The PWA-01 icon renderer and its Vite plugin: the chamfered mark drawn to PNG at build time, served from memory in dev | changing the installed-app icon; it sits outside `src/` because the two skin hexes a PNG cannot read as tokens would fail the DS-08 gate there |
| `scripts/dev-preflight/` | ENV-04's gate on `npm run dev`: the checks (`env.mjs`, `ping.mjs`), the sentences they print (`messages.mjs`), and the entry point Vite runs behind (`preflight.mjs`) | changing what must be true before the dev server starts, or how that failure reads; never app runtime code — it runs in Node before Vite exists |
| `scripts/ui-polish/` | Verification-only schema rehearsals for the UI-polish body. `rehearse-effort-schema.mjs` (TASK-007, REQ-012) applies the real migrations to a new `--network none` container from a locally present Supabase PostgreSQL 17 image, proves the set-effort contract on synthetic rows under RLS, and removes only that container. Takes no target, never pulls, forwards no credential | adding a disposable local rehearsal for a candidate migration; never a remote or shared database, and never part of the dev flow |
| `scripts/refinement/` | The clear-refinement-20261103 body's shared verification providers (TASK-039): `run-required-check.mjs` runs a task's declared check through the installed Vitest/Playwright/node:test runner and passes only when every requested file exists and every declared required case executed and passed in the native JSON/TAP report; `verify-delivery-evidence.mjs` has separate `baseline`, `references` and `final` modes; `verify-definition-record.mjs` checks definition-only records. `required-check.test.mjs` and `fixtures/` are their self-tests. Offline; no credential, network or package download. Contract in `evidence/refinement/README.md` | changing what counts as proof for that body; tasks add their own manifests and specs, never a competing checker |
| `evidence/refinement/` | That body's evidence: `clear-refinement-20261103/` holds the hash manifests of the staged gallery/source references (resolved by identity, never by an owner-machine path; the object bytes stay outside Git in the project-level `evidence-store/` beside `runner-v2/`, `CLEAR_REFINEMENT_EVIDENCE_DIR` overrides), and each `task-NNN/` holds that task's `required-cases.json` and generated `results/` receipts | adding a task's manifest or rerunning its check; never by hand-editing a receipt or a hash manifest, or by committing a staged object |
| `scripts/backend-audit/` | Read-only inventory and snapshot tooling for the reused Supabase project (`npm run backend:prereqs` / `backend:inventory` / `backend:snapshot`) | adding audit/snapshot capture steps; never mutation |
| `scripts/generation-reliability/` | Generation-reliability release checks (`npm run gr:*`). `auth-email-template.mjs` checks the committed sign-in email renders a numeric code and, given `SUPABASE_ACCESS_TOKEN`, compares it read-only with the hosted template; the manual steps live in `docs/process/generation-reliability/release-checklist.md`. `release-lanes.mjs` (`npm run gr:lanes`) runs the fast contract, composition and critical browser lanes and records each pass per commit under the git-ignored `release-evidence/`; `release-gate.mjs` is what `e2e/core-loop.spec.ts` asks before the one paid generation, and what writes that journey's allow-listed evidence artifact. `release-exit.mjs` (`npm run gr:exit`) records only owner-reported UAT outcomes in a closed, privacy-checked record and refuses release exit when any criterion lacks linked passing evidence | adding a read-only release check or local evidence recorder for the generation-reliability recovery; never hosted mutation, never sending mail |
| `scripts/generation-reliability/dispositions.mjs` | GR-02's configuration dispositions (`npm run gr:dispositions`): the legal-state matrix rebuilt from the seed *plus the ledger* (`projectCatalog`) in, `docs/process/generation-reliability/configuration-dispositions.json` out — every legal configuration as supported, or prevented at the preference boundary with the incompatible choice and reason. A projection only; `--check` fails when the file is stale or a configuration has neither disposition | changing how a configuration's disposition is decided; never by editing the generated JSON, and never to apply the ledger |
| `scripts/backend-cutover/` | TASK-072's bounded operator path: exact-state preflight, public-schema replacement, disposable-auth retirement, Auth URL transformation, and post-cutover assertions | changing the reviewed live cutover or rollback boundary; never routine development or an unattended worker credential path |
| `scripts/catalog-seed/` | DATA-02's seed and taxonomy verification (`npm run seed`): the committed capture plus the reviewed anatomy tags in, `supabase/seed/` and `docs/backend/taxonomy-equivalence.md` out. Offline by construction — it opens no connection and reads no credential. `viability.mjs` is GR-03's catalog viability invariants, run by the same command against the presets in `src/state/onboarding.ts` and the marker in `src/state/section-selectability.ts`: a selectable section with no rows, an advertised tier × Goal preset with an empty required section, or a focus whose strict or relaxed counts differ from `reviewed.FOCUS_RETRIEVAL` fails the seed (`src/test/generation-reliability/catalog-viability.test.ts`) | changing what the catalog seeds or how equivalence or viability is proved; never for applying it, which belongs to the reviewed deployment/cutover path |
| `scripts/generation-reliability/` | GR-01's legal-state matrix (`npm run gr:matrix`): schema enums and retrieval rules from `supabase/migrations/`, the committed seed and the onboarding presets in, `docs/process/generation-reliability/legal-state-matrix.json` out, and stale or unclassified rows fail `--check`. Offline — no database, credential or model — unless `--deployed` is given: `deployed.mjs` then reads the hosted `exercise_catalog` (GET only), fails on any row differing from the committed-seed matrix, and records the owner's saved configuration once as `src/test/generation-reliability/owner-mirror.json` | changing which states the matrix enumerates or how one is classified; never by editing the generated JSON, and never for product behaviour |
| `scripts/generation-reliability/section-ledger.mjs` | GR-02's section-mapping ledger rules. `docs/process/generation-reliability/section-mapping-ledger.json` is reviewed, not generated: one row per exercise proposed for `skill_power`, `carries` or `stability_balance`, with before, after, evidence and rationale, and the ambiguous exercises listed apart. `validateLedger` holds it to the pre-change capture, the committed seed and each cited source; the seed may differ from the capture only where a row says so | changing what a ledger row must prove; a membership decision goes in the JSON, with evidence, never straight into the seed |
| `scripts/generation-reliability/catalog-repair.mjs` | GR-02's catalog repair (`npm run gr:repair`): the ledger's rows in, `supabase/migrations/20261001000019_catalog_section_repair.sql` and `docs/backend/rollback/catalog-section-repair.sql` out. `scripts/catalog-seed/transform.mjs` applies the same rows through the same function, so the ledger is the one source for the seed, the migration and the rollback; `src/test/generation-reliability/catalog-repair-migration.test.ts` holds all three to it. Additive only — a row that removes a tag is refused. Writes files, applies nothing; the rollback procedure is `docs/backend/catalog-section-repair-rollback.md` | changing how a ledger row becomes SQL; never by editing the generated migration or rollback, and never to apply either |
| `scripts/generation-reliability/pre-change-snapshot.mjs` | GR-07's pre-change snapshot (`npm run gr:snapshot -- --out <directory outside the repository>`): GET-only reads of the deployed commit, the catalog tables and `profiles` in; the rows and the deployed matrix out to a directory that must be outside the repository, and `docs/process/generation-reliability/pre-change-snapshot.json` (deployed commit, row counts, SHA-256 hashes, the pre-change matrix summary, and the rollback rehearsal) into it. The rehearsal runs the committed migration then the committed rollback over the captured section tags and refuses to write unless the capture comes back. `-- --check` and `src/test/generation-reliability/pre-change-snapshot.test.ts` hold the committed manifest to its closed shape and to the committed migration and rollback | changing what is captured or what the manifest records; never to write to the hosted project, and never to put a captured row in the repository |
| `docs/process/generation-reliability/agent-runner-prevention.md` | GR-08's handoff to the separate Agent Runner project at `/Users/eric/Documents/Projects/support-tooling/agent-runner`: the no-partial-closure rules, the out-of-scope condition, the journal completion check, and which recovery is automatic versus gated. `task-032-replay.json` beside it is the TASK-032 finding with its expected outcome. Prose and data only — the runner is not in this repository; `src/test/generation-reliability/process-prevention.test.ts` holds both to the playbook and the journal | changing what the runner must enforce; the same rule for agents goes in `AGENT_PLAYBOOK.md` §5–6, and the test is updated with it |
| `src/test/generation-reliability/fast-contract-lane.ts` | GR-06's fast contract lane: drives candidate retrieval (`src/test/candidates-double.ts`) against the committed seed once per state of the committed legal-state matrix and compares every section, naming tier, Goal, Focus and section on a disagreement. The expectation is the committed matrix; the catalog, tier equipment and Goal presets are handed in, so `fast-contract-lane.test.ts` beside it can remove a tag, widen a preset or narrow a tier and require the failure. The same test retrieves for `owner-mirror.json` and the constraint edge cases. In-memory only — no database, network or model; runs inside `npm test` | changing what the fast lane drives or how it reports; a new legal state belongs in the matrix (`npm run gr:matrix`), never in a list written in the lane |
| `src/test/generation-reliability/composition-lane.ts` | GR-06's composition lane: mounts `generate-workout` the way its `index.ts` does (same envelope, schema and `performGeneration` dependencies) with the provider replaced by recorded replies played back in order and PostgREST replaced in memory — retrieval from the committed seed (`candidates-double.ts`), `exercise_catalog` rows from the same seed, `persist_session` from `session-double.ts`. `composition-recordings.json` holds the recorded model responses (a customized profile with each repaired section, a Minimal-tier request); `composition-lane.test.ts` proves prompt construction from per-section candidates, validation against them, the single retry and its limits, hydration by id and persistence with versions. Contacts no provider; runs inside `npm test` | changing what the composition lane mounts or records; a change to `generate-workout/index.ts`'s handler is restated here |
| `scripts/generation-reliability/database-lane.mjs` | GR-05's database lane: lane rows generated from the legal-state matrix plus `owner-mirror.json`, disposable `clear-e2e-<namespace>-gr-db-*` users, the real `generation_candidate_sets_for_goal` held to the matrix per section, `persist_session` with a forced failure, and cleanup in its own `finally`. The client is injected: `e2e/generation-database-lane.spec.ts` runs it against the hosted project (skipping without credentials), and `src/test/generation-reliability/database-lane-harness.test.ts` proves its lifecycle against `src/test/supabase-double.ts`. Never invokes an Edge Function | changing what the lane provisions, compares or deletes; never for retrieval rules, which are `matrix.mjs` and the migrations |
| `scripts/adherence/` | The DS-08 adherence gate (`npm run lint:ds`) and its fixtures: the vendored rule set raised from `warn` to `error` | changing how design-system adherence is enforced; never for the rules themselves, which come from the export |
| `.github/workflows/` | GitHub automation: pull-request checks (`ci.yml`) and scheduled project maintenance (`keep-alive.yml`, the only job that reaches Supabase from CI) | adding a required repository check, a deployment workflow, or a scheduled job |
| `vercel.json` | The deploy contract: build command, published directory, SPA rewrite | changing how a deploy is built or how the host resolves a URL; never for when a deploy runs, which is Vercel's Git integration |
| `.env.example` | The environment contract: every variable a run or a deploy needs, names and placeholders only | introducing a variable; never a real value, and never a server-side secret under a `VITE_` prefix |
| `.claude/skills/` | Claude Code project entry points | exposing a reusable workflow to Anthropic tooling |
| `.agents/skills/` | Codex project entry points | exposing the same reusable workflow to Codex |

Current flow is `index.html → src/main.tsx → src/app/ErrorBoundary.tsx → src/app/BootSequence.tsx →
src/app/router.tsx → RootLayout → AppChrome → screens`. The CORE-04 boundary sits above the router. `RootLayout` mounts
the DS-06 atmosphere once and sets `data-atmosphere` from `src/app/atmosphere.ts`; a screen never
mounts an atmosphere of its own. `AppChrome` owns the skip link, route-change focus, and polite route
announcer. Every screen renders inside the `Screen` primitive, which owns the `<main>` landmark, the
single `<h1>`, and the document title (CORE-05). A screen with a fixed header passes its slots as
`Screen`'s `header`; the `<h1>` is then that header's title in place of a logo (REQ-001), and the page
gutter in `src/styles/shell.css` is the header's own inset. Data-driven views use the shared four-state contract
(`src/state/view-state.ts` + `src/ui/view-state.tsx`, documented in
`docs/conventions/state-contract.md`). Every database call in `src/` now goes through one place:
`src/data/supabase.ts` (DATA-03) holds the PostgREST transport and is typed entirely by
`src/data/database.types.ts`, which `npm run gen:types` generates from the migrations. A data module
above it — `src/data/constraints.ts` (DATA-05) is the first — owns its domain type and its row
mapping and no longer its own transport. The client takes an injected `fetch` and returns
`Result<…, AppError>`; nothing in `src/` builds a PostgREST URL of its own, and
`src/test/generated-types.test.ts` fails if something starts to.

A third flow exists only at test time and deliberately does not touch either of the two above.
ENV-07's harness drives a browser at a *running* app — the Vite dev server locally, the pull
request's Vercel preview deployment in CI — while `scripts/e2e/` talks to Supabase with the
service-role key to create confirmed users, mint their sessions and seed the rows
`e2e/rls.spec.ts` re-proves the policies against. Preview code receives no privileged credential;
the standing cross-user matrix runs on every pull request from a branch of this repository, in a
namespace derived from the pull request number, resetting before and after; the full trusted run
including the OTP flow stays on reviewed `main`. Which tables that matrix covers is not a list —
`scripts/e2e/dispositions.mjs` is compared against `supabase/migrations/`, so a new table either
declares itself user-owned or shared reference data, or the build fails. The two halves meet only
inside a spec. Nothing under `src/` imports either one, and `src/test/e2e-harness.test.ts` fails if
something starts to — which is how "no test-only branches in `src/`" stays structural rather than
remembered.

Alongside that typed transport sits the other half of the same guarantee, and it is one file rather
than a directory: `src/state/schemas.ts` (CORE-03) is where every payload that crosses a process
boundary is parsed — the generation request and response envelopes, contract 4.1.0's output, and the
`profiles`, `locations` and `user_constraints` rows. Its checks mirror the migrations' CHECK
constraints, so anything that validates at the boundary is something the database can hold, and its
types are `z.infer` of the schemas rather than a second declaration of them. It imports only `zod`,
the generated types, and the CORE-01 error taxonomy — no React, no DOM — so a Deno edge function
imports this same file instead of restating the contract, and `src/state/schemas.test.ts` fails if a
second zod schema appears anywhere in `src/` or `supabase/functions/`.

GEN-01 is the first thing to take that import, and it is where the boundary becomes a shell rather
than a convention. `supabase/functions/_shared/envelope.ts` is what every AI function wears: CORS,
the request id, JWT verification against GoTrue, `parseBoundary` with the caller's CORE-03 schema,
and one CORE-02 log line per request. A handler receives a parsed body and an authenticated user or
it does not run, and it returns a value rather than a `Response` — status codes and the
`{ code, message, requestId, failure? }` shape belong to the envelope, which is the only way every
function can be relied on to answer the same way. `failure`, when present, is one value from the
closed generation subtype allowlist; arbitrary handler details stay server-side.
`generate-workout/index.ts` is that module plus a handler;
`generate-section` (REV-02) is the same module plus a different one. Nothing in the directory
reaches for a runtime global except the `Deno.serve` line, so the envelope is tested with Vitest
from `src/test/generation-envelope.test.ts` rather than by deploying it — and the assertion that
matters most is a negative one: defect D3 logged every request header, and now no header map,
request object or access token reaches a logger at all.

GEN-02b adds the two modules that sit inside that shell, and they are in `_shared/` for the reason
the envelope is: nothing in the browser bundle may reach a prompt or the client that sends one, and
`npm run build` is what proves it — no file under `src/` imports either. `prompt.ts` is
`PROMPT_v4.md` version `5.1.1` as pure functions: §2's system prompt (a copy of the spec's fenced
block, held to it byte for byte by `src/test/generation-prompt.test.ts`), §3's user message in its
fixed order, §4's retry addendum, and a deterministic candidate serializer — section-enum order,
then exercise id — so two recordings of one request differ only where the request did. What it does
*not* assemble is the point of the version bump: no exercise library, no rule GEN-02a's `WHERE`
clause already enforces, and no name, cue or regression, because those are hydrated by id after
validation. The active-recovery clamp lives here too, applied to the request rather than checked on
the output, since the system prompt states the 1–3 range as an accomplished fact. `claude.ts` is the
call: `ANTHROPIC_API_KEY` reaches it as an argument from `Deno.env.get` and leaves in one request
header. The outgoing Messages body retains the output contract in the prompt, without a second
provider-normalized schema; the response is parsed against CORE-03 and checked against the
actual section candidates and duration. The existing 16K output ceiling remains unchanged;
truncation and refusal become typed failures. A controlled acceptance run may lower the budget
to one attempt using the exact negotiated capability on the authenticated workout route, with
a zero-model OPTIONS acknowledgement. Ordinary generation still buys one corrected retry before
`generation.exhausted`. There is
no third attempt and no shape it can return but a parsed workout or an `AppError` — D2's mock
workout has nowhere to live.

GEN-02c's validation is the third module in that directory, and the direction of its one import is
the design. `validate.ts` asks the questions neither the schema nor the database can: is this
exercise in *that section's* candidate set, is this equipment in that candidate's
`usable_equipment`, is this section one the request enabled. `claude.ts` receives it as an optional
function rather than importing it, so the retry budget stays one counter — a workout rejected by
validation costs the same single corrected retry a malformed one does — and a composer configured
without a validator returns `validation: null`, meaning nobody checked rather than nothing was
wrong. What it deliberately does not do is re-implement checks 4–7: those are `schemas.ts`'s
discriminated target, its distance and load refinements and its block clock, which ran before this
module was reached, and a second copy would be the one that drifts. Check 8 is GEN-06's, and it is
now the fourth module in that directory: `duration.ts` computes a session's cost from blocks and
prescriptions — `WORK_PER_SET_SECONDS`, `TRANSITION_SECONDS` and a 20% tolerance are the whole
allowance model, and Claude's `estimated_duration_mins` is not a parameter of any function in it,
which is what closes D5. `validateComposition` runs it last, after checks 1–3, and a workout whose
work and rest cannot fit is rejected with `generation.duration_implausible` and a detail naming the
overrunning block — never trimmed, because what to cut is composition judgment. The band is
one-sided on purpose: a fixed work-per-set under-counts real time, so a computed duration below the
target says something about the allowance rather than about the workout. `computed_duration_mins`
rides in the quality record beside the model's estimate, for the session row to carry both.
The app reads that estimator once, for the Warm-up and Cooldown guide's approximate time
(`src/state/preparation-guide.ts`, TASK-034, contract `docs/specs/PREPARATION_GUIDE_CONTRACT.md`).
It imports the pure module rather than copying it, so there is still one duration model.
`/review` and `/workout` draw that reading as the concise guide (`src/ui/preparation-guide.tsx`,
TASK-022); the live guide's separate preparation clock is `src/state/preparation-clock.ts`, held per
section by the shell's `PreparationClockProvider`, in memory only and writing nothing.
`HARD_CHECKS` is the requirement's "the correspondence is listed" as data rather than prose — one
row per check naming the constraint in `20260921000003_workout_domain.sql` that would refuse the row
— and `src/test/generation-validation.test.ts` reads those declarations back out of the migration and
the rules back out of the contract's own §6 table, so a check with no constraint fails a test. The
soft half is a `QualityRecord` of four observations — ratios, warmup coverage, variety, repetition —
computed *after* the verdict is already `ok`, which is the structural version of "a soft rule that
rejects is a hard rule with a soft name". Claude's `estimated_duration_mins` rides along in that
record and is read by nothing (D5).

GEN-02c's hydration is `hydrate.ts` beside it, and its signature is the requirement: `hydrateWorkout`
takes a `Validated`, which only `validateComposition` constructs, so "hydrated only after validation"
is a compile error rather than a convention. It reads `exercise_catalog` — DATA-01a's hydration view
— by id over `fetch`, the way `auth.ts` reaches GoTrue and for the same reason (`src/data/supabase.ts`
is the browser's client and its extensionless imports do not resolve in Deno), and fills in the name,
the `equipment_display_names` resolution for the equipment actually prescribed, the coaching cues,
the regression reference and the muscle coverage. It declares no schema: `exerciseCatalogRowSchema`
is CORE-03's, in `schemas.ts` with every other one. The result is a `HydratedWorkout` rather than a
`GenerationOutput` with extra keys, and the difference is deliberate — it carries `promptVersion` and
`contractVersion` for the session that will be stamped with them, and it has no minutes field at all.
Claude's `estimated_duration_mins` is read once, into `diagnostics.modelEstimateMins` beside the
quality record, so there is no authoritative duration here for D5 to leak into;
`src/test/generation-hydration.test.ts` reads that claim back out of the source and fails a third
reader.

GEN-02c's last module is `persist.ts`, and what it is worth noticing for is how little of it there
is. The transaction is not here: `persist_session(p_user_id, p_session)` (SES-01a,
`supabase/migrations/20260921000006_session_lifecycle.sql` §5) writes sessions → sections → blocks →
exercises in one function, and PostgREST runs one request in one transaction — so this module's whole
contribution to "a failure leaves no partial workout" is that it makes **exactly one request** and
never takes a second look at a failure. Four inserts issued from here could not be made atomic by any
amount of care, and a retry could not be made safe either: the session id is minted by the database,
so a second attempt after an ambiguous failure cannot tell "not written" from "written and the answer
was lost", and half of those guesses would leave the user holding one workout twice.
`acceptanceFor` is the payload, parsed by CORE-03's `sessionAcceptanceSchema` before it is sent for
the reason `src/data/sessions.ts` parses it too — the alternative is a CHECK constraint aborting a
transaction that has already written half a workout, which is still atomic and still says nothing a
caller can act on. `prompt_version` and `contract_version` come off the `HydratedWorkout` rather than
off `prompt.ts`'s constants, so a deployment that bumped the prompt between the model call and the
write cannot stamp the new number on the old workout. What does *not* reach a row is hydration's
facts: a name, a cue and a muscle stay in `exercise_catalog`, because re-writing them into the
session is the drift §8 exists to prevent. Claude's estimate rides in the payload only because
`generationOutputSchema` requires the field, and `persist_session` never mentions it — which
`src/test/generation-persistence.test.ts` reads back out of the migration, beside independent
synthetic per-goal selections rather than deriving expectations from the prompt being tested.
The mounted `generate-workout/index.ts` now wires those boundaries through `performGeneration` and
returns the validated acceptance payload for Review. Start persists it through the existing
transactional session path; generation itself does not insert a partial workout.

GEN-03 is the other end of that call, and it is two files. `src/data/generation.ts` makes the
request — minting the request id, refusing a body `workout_sessions`' CHECK constraints would not
hold and a caller with no session before anything is sent, and then re-parsing whatever comes back
with CORE-03's own schemas. That re-parse is not redundant with GEN-02c's: the thing on the other
side of the fetch is a deployment, which can be older than the bundle asking, and a workout that
does not parse has to become an error rather than a half-rendered screen. It also reads the
contract's §9 code (`generation.no_candidates` and friends) when the function names one, through
`generationErrorResponseSchema` — the same closed wire shape GEN-01 writes — and maps each of the
six to its own sentence and its own
answer to "can this be retried", because "try again" is wrong advice for an over-constrained
request and for a spent retry alike. `src/state/generation.ts` is the mutation over it: idle →
pending → success | error, with the in-flight guard in a ref rather than in rendered state, because
two clicks in one tick see the same state and only a ref has already moved. It is not in
`query.ts` and deliberately not keyed or cached — generating twice produces two different workouts,
and a cache that answered the second request with the first would be inventing content. Cancel and
unmount invalidate the run rather than the promise, so an answer that arrives late is dropped
instead of landing in a state somebody renders. D2's silent fallback has no home in any of it, and
`src/test/generation-fallback.test.ts` is the gate that keeps it that way: no workout fixture named
in runtime source, and no runtime file importing the test harness.
REV-02's swap is the fifth module in that directory and it is a *narrowing* of the four above rather
than a parallel pipeline: `swap.ts` resolves what is being replaced from `session_snapshot`, retrieves
`generation_candidate_sets` for the slot's section alone, appends `exercise-swap.md`'s directive to
`prompt.ts`'s user message, and hands `claude.ts` a validator that runs its own scope checks before
GEN-02c's — which is why `claude.ts` takes `assemble` as an option beside `validate`, so a swap
reuses one retry budget, one measurement and one usage record instead of counting its own. The
request carries ids only: a client that supplied the section, the equipment or the exercises staying
could ask for a replacement the user's own constraints forbid, so all of it is read back from the
session and "the same candidate query as generation" stays true. The write is the only step that is
not generation's, and it is two RPCs rather than an UPDATE anywhere in TypeScript: SES-01a's
`swap_session_exercise` for one slot, and `20260921000013_swap_session_block.sql`'s
`swap_session_block` for a unit swap, which delegates every member of one block to that same
function inside one plpgsql body so a half-revised block cannot exist. Neither writes
`workout_blocks` — the structure and the timer are what the replacement has to fit into — and the
response carries the database's own rows, superseded beside substitute, because a client rendering
the prescription it asked for would not know whether it was stored (D6).

REQ-015/U37 confines the client swap to Review: `src/state/swap-provider.tsx` owns a fresh,
on-demand candidate read for the composition's user, chosen goal, focus and location. The existing
goal-scoped RPC supplies eligibility; legacy null-goal compositions retain profile-scoped retrieval.
`src/state/swap.ts` narrows alternatives to the slot's section without duplicates, and changes only
the selected movement/equipment in the in-memory acceptance. Start persists that composition.
Workout mounts no swap seam. Catalog coaching and per-prescription notes remain independently
available on demand through `src/ui/exercise-coaching.tsx`; no generated coaching prose is added.

Before any of that runs locally there is a gate: `npm run dev` is
`scripts/dev-preflight/preflight.mjs && vite`, so Vite starts only once `.env.example`'s
documented variables hold real values and the hosted Supabase project answers. The preflight
reads the same env files Vite does, and `.env.example` is its list — a variable becomes required
by being documented there.

Alongside that flow, `src/main.tsx` registers `public/sw.js` after render (PWA-01). The worker
caches the app shell only — document network-first, fingerprinted assets cache-first — and every
API response is left to the network, because offline data is OFF-01 in M3.

One write path deliberately does not go straight to the network, and it is the only one:
`exercise_set_logs`. EXE-07 puts `src/state/set-log-queue.ts` in front of `SetLogsClient`, so a
logged set is serialised into `localStorage` under `clear.set-log-queue` inside the tap's own tick
and flushed from there — retried on a backoff, on `online`, and when the tab returns — rather than
written and hoped for. `SetLoggingProvider` owns that flush, reconciles the restored queue against
the session snapshot on mount, and is what the screen reads a set's `logged` / `syncing` / `failed`
status from. Nothing is cached for offline reading; the queue holds only work the user physically
did. Its key is the one local record `clearWorkoutShellState` must never drop. A slot match or generic
insert conflict does not prove that the intended observation was saved.

TASK-011 (REQ-013) puts corrections and clears of a saved set through that same queue rather than
beside it. A queued entry is an insert, a `correct` or a `clear`. The last two have their own
mutation id and address the row by its id, never by set number. `sendable` sends each row's and
each set slot's mutations in order; possibly dispatched requests survive errors and reload without
being rewritten. `src/state/set-observation-mutation.ts` defines the canonical request and validates
the exact acknowledgement/current head. `SetLogsClient.mutate` sends it through the shared typed
transport to `mutate_set_observation`. The database locks the owning session and observation, checks
owner and predecessor revision, and records the immutable request receipt in
`set_observation_mutations`. Clear receipts survive row deletion and fence delayed legacy writes;
an exact replay returns the current head without repeating a write. Only the active `Workout` shell
enables corrections, and the RPC checks active state for new corrections and clears. Older queued
inserts keep their existing replay permission. The provider ignores replies after unmount and never
draws newer pending or failed work as Saved. Historical numeric RPE and warmup classification are
preserved by correction rather than rewritten.

The database is a second, independent flow: `supabase/migrations/` → the reused Supabase project.
DATA-01a adds the catalog domain — exercise definitions, the component→pattern map, muscle
mappings, the authored pattern weighting, and the three derived views. Catalog tables are readable
by authenticated users and writable only by the service role, and that is the convention every
later catalog table follows. Nothing in `src/` reads them yet; DATA-03 adds the typed client.
Migrations are authored and dry-run only until the off-machine-backup gate in
`docs/backend/live-inventory.md` clears.

DATA-01b and DATA-01c add the two user-owned domains, and their convention is the mirror of the
catalog's: the owner reads and writes, nobody else sees the rows exist. The workout domain is four
levels — session → section → **block** → exercise — and the block is the new one: it owns every
structure attribute, so members of a circuit cannot disagree about the clock. Ownership is stored
once, on the session, and every level below inherits it by walking up rather than copying a
`user_id` that could disagree with its parent. Prescription rows are immutable: a swap inserts a
row carrying the same `slot_id` and supersedes the old one, which is why a set log (DATA-01d) can
join back to the exercise that was actually performed.

DATA-01d adds the performed side — `exercise_set_logs` and `block_results` — under the same
owner-only convention, and closes that sentence: a set log's foreign key names the prescription's
id **and** its revision status, so a log can only be attached to a row that is active when it is
written. Results hang off a block rather than a section, so a conditioning section holding an EMOM
and an AMRAP records both. Null, zero and skipped stay three different observations: no actual
column has a default, every one of them admits zero, and a skip is `execution_status` one level up.
Reading it back is `session_performed`, a `SECURITY INVOKER` view — "as performed" is a view rather
than a join, because set logs alone cannot show a skipped exercise or a block's own outcome.
TASK-031 (MIG-A, MIG-B; declared in the repository and applied to the hosted project by the
owner's LIVE-PRE-1 on 2026-11-10) adds the richer timed side: `block_results.effort`, the block's
categorical effort beside the legacy 1–10 number, and `block_movement_results`, one row per
movement per timed block attempt (its round partial and actual load) — deliberately not a set, so
anchors, deload and History set counts never read it. The `session_as_*` reconstructions carry it
per exercise as `movement_result`; History reads both through `sessionDetail` (`effort`,
`movementActuals`), and `src/state/timed-results.ts` is the save provider (draft → rows,
idempotent retry, draft kept on failure). TASK-015 wired it: the timed renderers report the log's
effort and each movement's typed partial and load beside their outcome
(`BlockCompletionApi.reportTimedResult`, through the one `BlockCompletionControl`), and
`src/state/block-completion-provider.tsx` — still the only path that saves a block — saves such a
block through `saveTimedResult` (row, correction on the unique key, movement rows; ids minted once
per block) and a block with nothing new through the bare insert as before. The round each partial
belongs to comes from TASK-030's rules in `src/data/refinement-logging-rules.ts`, never from the
plan; the entries live on each family's own draft (`AmrapState.movements`,
`ForTimeState.movements`, the ladder's durable `LadderDraft.movements`).
A3 TASK-103 put Round 7 on that path: `/workout`'s timed blocks are `TimedWorkoutFlow`
(`src/ui/timed-workout-flow.tsx`), reporting through `BlockPanel`'s `completion.timed`, and its
explicit Save log goes through the product presentation's `timedWorkflows.saveResult`
(`saveLogThroughShell` in `src/ui/timed-result-shell.ts`, the receipt ↔ outcome/report
translation) to the provider's `saveTimedLog` — the same richer save, now, with the saved row read
back through `recordedResult`. The flow keeps its clock (and an AMRAP's counts) in the per-format
records the shipped renderers kept (`src/state/timed-attempt-records.ts`).
A3 TASK-104 added the lifecycle: Pause, Resume and Finish move Round 7's attempt
(`src/state/timed-attempt.ts`) through `src/state/timed-lifecycle.ts`, each record keeps the pause
stamp beside its start, and a raced ladder's clock now lives inside its durable attempt
(`clear.workout-ladders`, moved by `ladder-recovery.ts`'s start/pause/resume/finish/undo) rather
than under the For Time key, whose older ladder clocks are adopted on the first action.
A3 TASK-105 gave a raced ladder's whole attempt one owner on that route: `TimedWorkoutFlow` holds
it through `usePersistedLadder` (`adoptLegacyClock: 'on-first-change'`), so the clock, the live
check-off (Round 7's `LadderPrescription` in `src/ui/ladder-rungs.tsx`, over the shared
`state/ladder.ts` readings Review's `ladderRounds` also holds), the draft (`TimedResultLog` with
`LadderCompletion`, `SetEffortChoice` and notes in the one "Log results" `LoggingOverlay`), the
Undo checkpoint and the save authority (`onBlockRecorded`, `onBlockSaveFailed`, `reopenBlock`,
`recordedResult`) are one record; `timed-attempt-records.ts` no longer writes ladders. A scheduled
ladder (`scheduled_starts`) is the same flow's schedule: `BlockSlot` sends every ladder there under the
product presentation, the attempt has no cap, its own clock marks each round (`scheduleView`,
`roundMarker` in `state/ladder.ts`), and `ladder-block.tsx` lends it its status and interval countdown
(`LadderBlock.ScheduleStatus`, `LadderBlock.IntervalCountdown`); `LadderBlock` itself now draws only
where no presentation is provided. Review draws each ladder's `ladderRounds` under its movement rows
with the live grid (`LadderPrescription.Rounds`).

DATA-05 adds the one user-owned table with a reader in `src/`: `user_constraints`, plus the two SQL
functions that give its rows a deterministic meaning — `constraints_in_force(user, session)` and
`usable_equipment(user, options, available, session)`. Both are `SECURITY INVOKER`, so owner-only RLS
still decides what a caller sees. GEN-01's eligibility query composes them; `src/data/constraints.ts`
calls the first of them over PostgREST, and `src/data/constraint-selectors.ts` reads the returned set
without deciding anything the database has not already decided.

AUTH-01 adds a third flow, beside PostgREST rather than through it: the session.
`src/data/auth.ts` is the only thing in `src/` that speaks to GoTrue — it restores a stored session
on load, exchanges an expired refresh token when somebody asks for a token, and tells its
subscribers what happened as a typed event. Nothing schedules anything: there is no refresh timer,
so a token is only ever exchanged because a caller wanted one. `src/state/auth-context.ts` turns
those events into `{ status, user, error }` and `src/state/auth-provider.tsx` is the React half —
subscribe, reduce, render, and nothing else. The split that matters is the one D1 got wrong: a
refresh *refused* by GoTrue ends the session, while a refresh that never arrived leaves the stored
session alone and surfaces as `status: 'error'`, which no guard may read as a new user. The provider
is not mounted in the app tree yet — the sign-in screen is AUTH-02's and the guards that consume
`status` are AUTH-03's.

DATA-02 fills those tables. `npm run seed` reads two committed files — the read-only capture under
`docs/backend/snapshot/` and the reviewed workout-anatomy tags in `docs/backend/evidence/` — proves
taxonomy equivalence, and writes `supabase/seed/` plus `docs/backend/taxonomy-equivalence.md`. That
is the whole flow: files in, files out, no connection. Applying the result to the reused project is
TASK-072, behind the same gate.

GEN-02a is the first thing to read that seeded catalog, and it is a boundary worth naming: workout
generation begins in SQL. `20260921000005_generation_candidates.sql` resolves the request's sections
(`generation_sections` — the profile's toggles, except active recovery, which is warmup/mobility/
cooldown and overrides them), resolves its equipment (`generation_equipment` — the default location's
`location_equipment`, never `locations.tier`), and retrieves the eligible exercises per section
(`generation_candidates`, GENERATION_CONTRACT §3) with DATA-05's `usable_equipment` computed per
candidate. `generation_candidate_sets` composes the three into one round trip and applies §3's
per-section floor, recording a relaxation rather than widening quietly. Nothing in that path calls a
model, and GEN-02b cannot select an ineligible exercise because the prompt it builds never contains
one. `src/data/candidates.ts` is the only reader: it maps the payload, and turns a section that
resolved to nothing into `GENERATION_NO_CANDIDATES` instead of an empty workout.

A refusal is classified (GR-04). `generation_refusal_diagnostics`
(`supabase/migrations/20261001000020_generation_refusal_diagnostics.sql`) answers two counts for each
empty section — catalog exercises carrying it, and those the resolved location can perform before
exclusions — and `classifySection` in `src/data/candidates.ts` reads them as `catalog_defect`,
`athlete_constraint` or `missing_equipment`; no resolved section at all is `empty_profile`. The
reader and `generate-workout` (`_shared/generate.ts`) build the same error through
`noCandidatesError`, the function logs `generation refused: eligibility` with the request id and the
section/class pairs, and it returns above the composer. The wire body is unchanged. `validate.ts`
check 3 rejects a composed workout that adds a disabled section. Resolved sections are an available
pool, not mandatory headings; the owner clarified that useful composition scales to goal and time.
`_shared/generate.ts` also reads known saved experience and a bounded recent-history snapshot through
the caller's JWT. New logged-only history/catalog reads omit soft context on transport/5xx failures,
but malformed/auth/other 4xx responses remain errors; existing safety/context policies are unchanged.
Skipped or unlogged prescriptions do not become performed history, and logged superseded rows retain
their evidence. This is not an exhaustive training ledger; timer-only scores without exercise logs
are conservatively unobserved.

REQ-010 adds the same question asked before anything is saved.
`20261001000021_generation_viability.sql` declares `generation_viability`, which takes a proposed
Goal, section toggles, exclusions and one location's equipment as arguments — it reads the catalog
and `focus_pattern_map` and no row a user owns — and applies retrieval's predicates and floor to
every goal × focus Generate offers, active recovery's fixed sections included. No rows is viable;
otherwise each failing section carries a class and the incompatible choice (the section, the
equipment set, or the exclusions). `src/data/viability.ts` is the only reader and no screen calls it
directly. The predicates are restated rather than shared, because retrieval resolves them from saved
rows; `src/test/generation-reliability/viability-evaluation.test.ts` holds the two texts together and
the answers to the legal-state matrix.

REQ-011 is the first save that asks it. `20261002000023_onboarding_viability.sql` re-declares
`complete_onboarding` with the evaluation ahead of every write: the answers are the proposal, and any
failing row raises SQLSTATE `CLR11` with the rows as the exception's detail, so nothing is written
and a crafted request meets the same refusal. `src/data/supabase.ts` keeps that detail,
`src/data/user-data.ts` turns it into a `VALIDATION_CONSTRAINT` carrying the failures
(`failuresFromRefusal`, `notViableError`), and the sentence naming the section and the equipment or
exclusion is `viabilityRefusalMessage` in `src/state/onboarding.ts`. `src/app/Onboarding.tsx` shows it
on the confirm step's validation line as an alert and keeps the draft.
`src/test/generation-reliability/onboarding-viability.test.ts` follows it end to end over
`src/test/onboarding-double.ts`, the commit transcribed.

V4 TASK-003 (REQ-003) moves the screen to the equipment-centred setup: two steps, Equipment and
Review your setup, committed by `user-data.ts`'s `completeSetup` through `complete_setup`
(migration 31), which runs the same evaluation and stores the setup defaults with their version and
no Experience. Its refusal sentence is `setupRefusalMessage`, which offers only the equipment remedy
setup has. `complete_onboarding` and `completeOnboarding` stay for older clients and their tests;
`src/state/v4-onboarding.test.ts` and `e2e/v4/task-003-setup.spec.ts` are the setup's proof.

REQ-012 is the first caller, and it is the database rather than a screen.
`20261002000022_settings_viability_guard.sql` puts one trigger on `profiles` (Goal, enabled sections)
and one on `user_constraints` (a persistent `exclude`): each runs `generation_viability` for every
location the user has, before and after the change, and raises `settings_not_viable` when the change
introduces a failure — so a refused write stores nothing, whichever client made it, and a
configuration that was already failing stays editable. Onboarding's commit and the location writes
are not guarded. The raise carries the introduced failures and their locations as its detail;
`supabase.ts` keeps a raise's message and detail, `viability.ts` (`settingsRefusalFrom`) reads them,
and `errors.ts` (`settingsRefusalMessage`) composes the sentence. `user-data.ts`'s
`updatePreferences` and `constraints.ts`'s `add` answer that error, and Settings shows it through the
inline save it already had — `src/app/Settings.tsx` is unchanged.

REQ-013 is the first write that asks it. `20261002000024_location_viability.sql` redefines
`save_location` and `set_default_location` and adds `delete_location`; each evaluates what it leaves
through `location_viability_failures` — `generation_viability` against the caller's saved goal,
sections and persistent exclusions — and raises `location_not_viable` after the write, so the
transaction restores the previous rows. The exception's DETAIL carries the change and the failing
sections; `src/data/user-data.ts` reads it (`locationRefusalFrom`) and sets the error's message from
`locationRefusalMessage` in `src/state/locations.ts`. `LocationSettings` is unchanged: its existing
failed-save path rolls the optimistic update back and toasts that message.

SES-01c is the first flow that deliberately stops short of the database. The streak is consecutive
training days, and no column anywhere holds it: `streak_sessions(...)`
(`supabase/migrations/20260921000007_streak_sessions.sql`) answers a page of completed sessions
newest first, `src/data/streak.ts` reads it — resolving the user's time zone once, and asking for
the page before only when the run reaches the oldest row it has — and `src/state/streak.ts` derives
the count as a pure function of those rows. The split is where it is because only the browser knows
which zone to draw a day boundary in: a session at 11pm and one at 1am are two days for the user
whatever UTC thinks. `src/test/streak-migration.test.ts` asserts the negative the requirement
actually asks for, against every migration rather than against the new one — a future
`streak_count` column fails it wherever it is added — and `StreakPolicy` is where HOME-02's pause
states and rest-day allowances attach to this function instead of replacing it.

EXE-01 adds the first screen that is a *mode* rather than a page, and the boundary is worth naming
because every execution renderer will sit inside it. `src/app/Workout.tsx` is the focus shell: it
holds the session snapshot, blocks in-app navigation off `/workout` with `useBlocker` — a link, a
redirect and browser Back all arrive as the same abandon confirm — and owns the two exits, complete
and abandon. What it deliberately does not do is argue with the platform: there is no
`beforeunload` anywhere in the feature, because closing the tab loses nothing.
Above the shell sit the two surfaces a deep link *does* reach, because a session running while the
user is somewhere else never reaches `Workout.tsx` to be told. `src/app/ResumableSession.tsx` is
Home's: a standing card that names the session, reads its wall clock, says how far it got, and
offers resume or abandon in the page — the requirement's "leaving the app persists state and
surfaces resumption on Home", answered without blocking the screen. `src/app/ActiveSessionPrompt.tsx`
is the modal `AppChrome` mounts for everywhere else, and the division between them is one rule
rather than two behaviours: the prompt stands down on a route that surfaces the session itself, so
exactly one of the two asks, always. Both end in the same question — `AbandonConfirmDialog` in
`src/ui/workout-chrome.tsx` is the one abandon confirm, shared by the shell, the card and the
prompt, so what abandoning keeps and costs is stated in one set of words.

Three state modules under the shell, each pure over the snapshot: `src/state/workout-progress.ts`
derives section and block status and the structure identity the header states (`EMOM · 10 MIN`),
`src/state/workout-clock.ts` reads elapsed time from `started_at` on every tick rather than
accumulating one, so a backgrounded tab returns correct instead of behind, and
`src/state/workout-persistence.ts` keeps the one thing the database cannot answer — which section
was open — in `localStorage`, discarding any record it cannot use. `src/state/workout-queries.ts`
makes the resumable session a query every screen can ask, over `src/data/workout.ts`, which
assembles SES-01a's lifecycle client per call so the token it presents is never stale.

The shell also owns **block completion**, and that is one path rather than a convention.
`src/state/block-completion.ts` is the vocabulary — the outcome a renderer observed, and the
`block_results` row it maps to — and `src/state/block-completion-provider.tsx` is the path: mounted
by the shell around every renderer, it asks for no effort (REQ-015; the unmounted
`src/ui/block-effort.tsx` and its restoration are in
`docs/specs/generation/OPTIONAL_FEEDBACK_RESTORATION.md`), writes the row through `src/data/workout.ts`, and refuses a block it has already written. Which
renderer performs a structure is `src/ui/block-renderers.tsx`, a map total over `structure_type`, so
EXE-02…EXE-04c land by replacing an entry; a renderer receives no client and no callback, only
`useBlockCompletion`. One renderer is not keyed by structure type: a ladder is a **rep scheme**, so
`blockRendererFor` takes the block and sends a For Time block whose `rep_scheme` is a ladder to
EXE-04a's `src/ui/ladder-block.tsx`. Its rungs come from `target_sequence` through
`src/state/ladder.ts` — pure over the snapshot like `prescription.ts` beside it, and the reason
nothing in the renderer parses a pattern string — and are drawn by the compact prescription and,
since TASK-013, the result log's rep-first tiles in `src/ui/refinements/ladder.tsx`
(`src/ui/ladder-rungs.tsx` remains the format preview's read-only rung row). `src/test/block-completion-ownership.test.ts` keeps it that way, naming the one
file allowed to insert the row, the one allowed to ask for effort, and the one allowed to provide the
seam — because a sixth renderer growing its own write is exactly how OVR-03's single input stops
being single, and no behavioural test would notice. `src/ui/workout-chrome.tsx` holds the shell's
four presentation parts; the timer there counts up and is labelled rather than live, so it is
app-owned rather than the export's countdown `TimerDisplay`.

EXE-03's circuit is the first renderer with a *position* of its own, and that position is the one
thing in execution the rows cannot answer: two rounds of the same movement are two set logs whichever
order they happened in, so "round three, movement two, resting" can only be remembered.
`src/state/circuit.ts` is that memory as pure arithmetic — one tap advances the movement, and the tap
that leaves a round's last movement is the same tap that starts the next one, which is why shared
rest is stamped at a round boundary rather than counted per exercise. Rest is a timestamp and never a
tick count, read back through `workout-clock.ts`, so a locked phone and a refresh mid-rest both
return to the rest that is actually left. `src/state/workout-persistence.ts` therefore keeps two
things rather than one, under two keys: the open section, and a circuit record per block id, written
on every tap and dropped with the session. Two keys on purpose — one read-modify-write racing the
other is how the open section would start losing rounds. `src/ui/circuit-block.tsx` is the IA's
`CircuitRenderer`, and it supplies `rounds_completed` through the same `BlockCompletionControl`
every other structure completes through.

EXE-04c's AMRAP is the same pattern against a clock instead of a position. `src/state/amrap.ts` is
the score as pure arithmetic — the window, the rounds banked, the partial round at the buzzer — and
its one structural decision is that **expiry is derived, never written**: `startedAt` is stamped once
and `amrapView` reads the remaining time against the clock, so the buzzer can go while the tab is
asleep and a session restored afterwards restores into the completion state rather than into a
countdown stuck at zero. `src/ui/amrap-block.tsx` is the IA's `TimedRenderer` in its AMRAP mode,
composing the shipped `TimerDisplay` as its `SectionTimer`; it counts rounds on the card while the
clock runs — the requirement's "highest-frequency interaction in the app" — and captures
`partial_round_reps` at the cap, where absence and a recorded zero are two visible states rather than
an empty field (DATA-01d). `workout-persistence.ts` therefore keeps a third key, one score per block
id, on the circuits' argument exactly: the score is nowhere in the rows until the block is completed,
and walking to the next section and back must not lose it. `BlockProgress` now carries `timerSeconds`
alongside `rounds` and `roundRestSeconds`, because a renderer that has to count a window down needs
the number and not the header's words.

TASK-032 adds the ladder's durable attempt on the same terms one step further. A live ladder is
more than its race clock: the rungs checked off, the result draft, the accidental-Finish checkpoint
Undo returns to and the cap it was started against. `src/state/ladder-recovery.ts` is that state as
pure arithmetic over the For Time clock (`for-time.ts`, `timed-lifecycle.ts`, `workout-clock.ts`).
`workout-persistence.ts` keeps it under a sixth key, `clear.workout-ladders`, as one versioned record
per block id carrying its session, block and attempt identity, with `usePersistedLadder` as the hook.
A stale or foreign record restores nothing, another attempt's record is never replaced, and a ladder
clock already stored under the For Time key is adopted once. Expiry is derived, the original cap is
never re-read, and a saved row closes the attempt. TASK-013 adopted it in the route's ladder
(`ladder-block.tsx`): one durable attempt per ladder holds its race clock (a schedule's start stamp,
with no cap), its live checked progress and its answer and rounds; the session id comes from the
completion seam (`BlockCompletionApi.sessionId`). Effort stays the renderer's memory until its writer
exists. TASK-014 adopted the Finish checkpoint as the log's quiet Undo (`TimedResultLog`'s completion
action). One new flow runs from the shell to a renderer for it: the completion provider tells a
block's `onBlockRecorded` listeners in the same act as the block's row is known to exist, before
`isBlockRecorded` renders and the forward action moves on, and the ladder closes its durable attempt
there (`markRecorded`), so a saved attempt is never left open to Undo after a reload. TASK-046/048 adopt
the rest (`src/state/README.md` lists what each must do). TASK-048 completes the flow: the listener is
told how the row is known (`'saved'` for this device's answered save, `'known'` otherwise), a failed
save is told to `onBlockSaveFailed`, the provider keeps the row it wrote or read (`recordedResult`,
read back by `ladderDraftFromRow` ahead of the local echo), and a ladder whose own richer save failed
while its row landed may `reopenBlock` so the retry restates it once. The ladder's effort and notes
now live in its durable draft too.

REQ-057 adds the one thing that renders *above* the route tree rather than inside it, and the
reason is that boot is the app becoming ready rather than a screen it navigates to.
`src/app/BootSequence.tsx` holds both halves: the Boot Sequence template's composition —
its own atmosphere layer, `ClearLogo` booting once, `ScanLoader` carrying the system checks —
and `BootGate`, which `main.tsx` wraps the router in. What the checks are is
`src/state/boot.ts`, a pure function of four results, and what they are *bound to* is
`src/state/boot-queries.ts`: AUTH-03's profile and locations, HIST-01's first page, and DATA-05's
constraints in force. Nothing there is a read invented to be watched — each lands in the shared
cache, so removing the boot screen would change no request — and there is no timer anywhere in
the path, which `src/state/boot.test.ts` asserts against the source because a delay added for
effect is exactly what no behavioural test would notice. The gate renders its children the moment
the last check answers: readiness is the only outcome, so a ready app is never behind a keypress,
and a cache that already holds the four answers shows no sequence at all.

That fourth check is also the first time `src/` reads DATA-05 through React.
`src/state/constraint-queries.ts` is the hook and its context, over
`createLiveUserConstraintsClient` in `src/data/constraints.ts` — the same per-call-token
arrangement `workout.ts` uses, because a constraints read at boot can land either side of a token
exchange.

SET-01's appearance choice is the one preference that is deliberately not a row, and the reason is
that the design system already owns its storage: `src/design-system/skin.js` persists the explicit
choice under `localStorage['clear.skin']`. The product uses only that rung of the export's
precedence (U24): there is no System option, and the OS contrast preference never selects a skin.
`index.html`'s head bootstrap applies the stored choice or the product default (`clear`) and does
not call `initSkin`, and `src/state/appearance.ts` resolves an unset or legacy `system` value to the
same `DEFAULT_SKIN` and adds the copy. Its option list is derived from `SKINS`, so a skin added to the export becomes an option with no change
to any file in `src/`, and `src/ui/appearance-picker.tsx` is a controlled `ChoiceGroup` over it —
the screen owns the choice, which is what makes both of its states reviewable in the gallery
without writing a reviewer's own preference.

SET-02 keeps location editing behind the protected `/settings/locations` sub-view in
`src/app/LocationSettings.tsx`. Its optimistic list transforms and the shared onboarding equipment
vocabulary live in `src/state/locations.ts`; the per-location equipment query is beside the existing
profile and location queries in `src/state/user-queries.ts`; and the authenticated reads/writes are
part of `src/data/user-data.ts`. `supabase/migrations/20260921000009_location_writes.sql` owns the
two writes PostgREST cannot make atomic by itself: replacing a location and its equipment together,
and moving the single default. The next generation already reads `location_equipment`, so saving
that editor changes eligibility through the existing generation path rather than a UI-only copy.

E06 adds a second protected Settings sub-view, `/settings/formats` in `src/app/FormatPreview.tsx`.
It is read-only by construction: it holds no client and reads no query, and its format-only data
(structure and prescription columns, never a whole session) is declared in that file and drawn through
History's `SessionSectionCard`, the read-only `LadderRungs` and the ladder renderer's
`timingSummary`, with every label derived by `structureIdentity`/`prescriptionText`. It is not the
development reference gallery. The independent public `/gallery` entry uses the
same app-component register without account startup; archived specimens stay
development-only. See `docs/design/library/README.md`.

OVR-01a adds the first derived athlete state, and its split is SES-01c's split rather than a new one.
`supabase/migrations/20260921000011_load_anchors.sql` owns the `load_anchors` table, the `is_deload`
flag the exclusion needs, and `anchor_evidence(user)` — the working sets that may move an anchor,
with warmups, deloads, active recovery, bodyweight and non-reps prescriptions already gone and the
prescribed target read through the join to the immutable prescription row, because
`exercise_set_logs` stores no `reps_prescribed` and rep completion is computed rather than parsed.
`src/state/anchors.ts` owns everything §1 states as a formula — Epley over effective reps, the
12-rep clamp, the unit conversion, the weighted smoothing, the confidence ladder — as pure functions
over those rows, which is what makes every branch a unit test instead of SQL nobody can execute on a
pull request. `src/data/anchors.ts` is the only caller: it reads the evidence, derives, and replaces
the user's whole anchor set through `set_load_anchors` in one statement, so the table stays a
function of the set logs and a second run against unchanged history writes the same rows. The
recomputation is triggered from one place — `complete` in `src/data/workout.ts`, because completion
is the only event that can change what the evidence says — and its failure is deliberately not the
completion's: the workout is finished either way, and the next recomputation reads the whole history
again.

OVR-01b is the other direction — what to prescribe *from* an anchor — and it is
`src/state/progression.ts`, a second pure module beside `anchors.ts` rather than a section inside it.
§2's RPE table is eight rows in evaluation order, each carrying the spec's own prose cells so
`src/state/progression.test.ts` can compare the two lists by machine: one test per row, a coverage
assertion that fails when a row arrives without one, and a parity test that reads §2's table out of
the spec markdown. §5's ladders are the same shape — `sparsePolicy` for the 0/1/2/3+ session tiers,
`stalenessOf` for the 3/6/12-week decay — and past twelve weeks the anchor is discarded rather than
decayed, so `suggestLoad` answers `weight: null` and no screen can render a confident number from
four months ago. `suggestLoad` is the whole pipeline in one place: decay, inversion at the prescribed
reps and RIR, the rule's step, the equipment increment, then §1's 110% clamp — with the confidence
tier and session count returned beside every number, never after it. The post-generation weight fill
is OVR-02's. OVR-01c's Review surface is the first caller. `src/app/Review.tsx` reads
`useLoadAnchorsQuery` and `useAnchorEvidenceQuery` (`src/state/anchor-queries.ts`), and
`reviewLoadSuggestions` in `src/state/load-suggestions.ts` turns them into one view per anchored
prescription. `src/ui/load-suggestion.tsx` renders that view: the affordance, the "why this number"
`Dialog`, and the reads' inline loading and error states, which never gate the briefing. A
per-session override exists only as Review state until Start, when `applyLoadOverrides` writes it
into the acceptance payload as that prescription's `absolute` load. Nothing on Review writes an
anchor. (Superseded on Review by Workout v4 TASK-014, below: Review no longer reads anchors or
evidence, and `reviewLoadSuggestions` / `applyLoadOverrides` are gone.)

Workout v4 TASK-008 adds the evidence V4's prepared training context reads, beside the anchor read
rather than inside it. `src/data/v4-observation-reader.ts` is read-only and made of existing reads:
HIST-01's history page bounds the window, `session_as_performed` supplies each completed session's
final confirmed observations (set logs at their migration 28 revision, block results, MIG-B
movement results, superseded prescriptions with their sets), and HOME-02's rest-day read supplies
rest days. `src/state/v4-observation-evidence.ts` is the pure derivation: each observation with its
immutable prescription, role, format, units, equipment, target, date, coverage and categorical
Effort, classified into TASK-030's 16 logging contexts, with the anchor rule set kept as named
exclusions and performed time read only from measured time. `anchor_evidence` and
`src/state/anchors.ts` are unchanged; no writer, migration or browser draft is involved.

Workout v4 TASK-012 stores the prepared training context in the same database call that saves the
workout or confirms the observation — no queue, scheduler or background job. The app's save path
(`WorkoutClients.sessions.complete`, and `setLogs.mutate` for a queued set reaching a completed
session) first computes the records with `src/data/v4-prepared-context.ts` (the window read in one
request and shaped as `session_as_performed` shapes a session, TASK-008's derivation, TASK-011's
engine, `src/state/v4-prepared-context.ts`), then sends them inside
`complete_session_with_context` / `mutate_set_observation_with_context` (migration 32). Those wrap
the unchanged `complete_session` / `mutate_set_observation` and store the records in
`training_contexts` in the same transaction, after checking the saving session's confirmed
observations still match what was computed; a refresh failure never fails the save. Consumers read
a record through `preparedMovementGuidance`.

Workout v4 TASK-013 is the generation read of those records. `generate-workout` (once the
candidates are known) and `generate-section` send one bounded `GET training_contexts` as the caller
(`supabase/functions/_shared/prepared-context.ts`, query and reading in
`src/state/v4-generation-context.ts`), turn the rows into the compact context and state it in the
request's `PREPARED CONTEXT` block, held to `PREPARED_CONTEXT_BOUND`. No history, evidence or engine
is read on Generate, and a lookup failure is the ordinary baseline. Generation logs the lookup's
latency and the bytes it adds (`preparedContextCost`) apart from the end-to-end `elapsedMs`.

Workout v4 TASK-014 is Review's read of the same records and the accepted target it becomes. Review
reads the athlete's movement records once per user (`src/data/training-contexts.ts`,
`useTrainingContextsQuery` in `src/state/training-context-queries.ts`; Finish resets the key) and
`preparedTargets` (`src/state/v4-accepted-target.ts`) picks each composed prescription's record by
TASK-011's context key and reads it through `preparedMovementGuidance`. `acceptTargets` turns the
composition into what Start persists — the shown suggestion or the athlete's override as the
prescription's `absolute` load, with TASK-002's `load_recommendation` provenance — and Review renders
its briefing from that same acceptance. `/workout`'s loggers and `/history/:id` read the accepted
target from the saved row (`acceptedTargetText`); the first set's optional weight starts at it
(`acceptedTargetPrefill`), and a logged weight stays that set's own actual.

Workout v4 TASK-020 routes the workout and generation clients through one release switch:
`appAuthClients` builds them with `releaseClients(V4_CLIENT_RELEASE, …)` (`src/state/v4-fallback-set.ts`).
`'v4'` is the shipped wiring above; `'fallback'` is the compatible fallback set's client
(`docs/specs/V4_FALLBACK_SET.md`): the 4.2.0 reader, no prepared-context refresh, no prepared targets,
every reader kept.

One thing genuinely cannot follow a token, and that is why `src/app/favicon.ts` exists: a favicon
reads no stylesheet. The mark is therefore committed once per skin under `public/icons/`, outside
`src/` because those two hexes are literal values the DS-08 gate correctly refuses in app-owned
source, and `src/test/skin-favicons.test.ts` reads each one back against the skin's own `--base`
and `--structure` so a restated colour cannot drift and a skin added without a mark fails. What the
runtime follows is the attribute rather than the picker — `startFaviconSync` observes `data-skin`
on `<html>` from `main.tsx` — so a restored preference at boot and the picker both reach the icon by
one path, and no caller can change the skin and
forget it.

## Mobile preview and regression

See the [mobile verification procedure](e2e/README.md#pinned-mobile-verification)
for operation and [results by target](e2e/README.md#comparison-evidence). The
pinned baseline is `5906bba11e711c4dc6819a592ea14e19c564c8fe`. The test data
in `e2e/support/clear-p2-scenarios.ts` flows into two independent contexts.

- **Sample.** Run `npm ci`, `npm run build:clear-p2`, then
  `npm run preview:clear-p2` on loopback. Use only existing protected phone
  access to a dedicated origin. `vite.clear-p2.config.ts` mounts the real
  controls through `e2e/support/clear-p2-sample/` with memory adapters and
  local assets. Refresh to reset the selected history. The app and gallery
  have no route into this build. Stop on a pin mismatch and review both
  [inventories](docs/journal/clear-mobile-preview-20261224/TASK-002.md).
- **Authenticated app.** Only approved controller runs use
  `e2e/support/clear-p2-trusted.ts` on local Vite and `clear-hyrox-test`.
  The lifecycle helper removes its marked pair, verifies the cascade and,
  after interruption, recovers only dead workers of the same task, host and
  namespace on the next approved run. Stop on cleanup failure. Never sweep
  shared accounts. The coexistence spec compares both histories and weekly
  credit before and after isolated sample edits and refresh.
- **Integration.** TASK-009 owns the final `npm run e2e:compare` and review
  handoff. Keep failed results. Repeat the affected comparison on every
  changed candidate and require independent review of that exact commit.
  Missing or mismatched proof stays open. Isolation failure makes the preview
  **unsafe**. Stop local use and have its authorized owner withdraw it. Keep
  manual logging available. No release, deployment or scanner authorization.

### Future mobile intake

Add one row per changed journey. Here `mobile` means Chromium touch at
390 × 844 and 320 × 568. Test names below use the `e2e/clear-p2-` prefix.
Shared files live in `e2e/support/`. The checkpoint is historical. See [the evidence record](e2e/README.md#comparison-evidence)
for the final comparison and independent review procedure.

| Journey | Preserved behavior | Sample | Automated proof | Device proof | Base | Target | Dependencies | Shared files | Owner | Evidence | Changed-test rationale | Rollback |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Run | Manual entry, editable values, date, purpose, one linked credit | Day, add past, previous and reopen with PNG and JPEG | run-review, trusted-run, isolation, coexistence | Safari privacy and touch pending | 5906bba1 | Protected sample and trusted local mobile | TASK-003, 004, 006 and mixed lift | `clear-p2-scenarios.ts`, `clear-p2-sample/server.ts`, `clear-p2-trusted.ts` | TASK-003 and 004, TASK-009 integration | run-o1cSI8 checkpoint, final pending | Add cross-context credit check without repeating OCR and retry suites | Withdraw sample, preserve manual run with run-reader-off |
| Lift | Manual correction, independent units and sets, duration, effort, HR | Previous workouts, change two rows, reopen and reset | sample-lift, trusted-lift, isolation, coexistence | Physical keyboard and scroll pending | 5906bba1 | Protected sample and trusted local mobile | TASK-004, 006, 007, 008 and mixed run | `clear-p2-scenarios.ts`, `clear-p2-sample/server.ts`, `clear-p2-trusted.ts` | TASK-007 and 008, TASK-009 integration | run-o1cSI8 checkpoint, final pending | Add owner readback across sample reset alongside the linked run | Withdraw sample, retain manual lift and saved rows |
