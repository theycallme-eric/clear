# TASK-020 — Compatible fallback set and offline contract check (#784)

Body `clear-workout-v4-20261203`, attempt 1, base `bacb18bd`, integration branch
`build/workout-v4-2026-12-03`. Task-owned progress note: the owner-approved exception that satisfies
the shared daily journal for this body. Only TASK-020 writes this file. (The issue body's older
`docs/progress/clear-v4-workout-20261109/` path is superseded by this notes directory.)

## Intended outcome

REQ-020, AC-V4-020-01, -02 and -07. Everything offline: no provider call, no spend, no deployed
function, no backend, no migration.

- AC-01: document the compatible fallback set (then-current prompt, request/output contract and
  readers, client, policy, schema compatibility) and rehearse it offline.
- AC-02: an offline generate-workout contract check over recorded fixtures, labelled offline
  contract evidence and never capability or behavioural proof.
- AC-07: later paid workout-quality corpus/reviewer work and live version verification stay
  separately invoked; this body runs no old-prompt control, pilot reuse, paid canary or new corpus.

## The set (what later tasks and the release consume)

Operator document: `docs/specs/V4_FALLBACK_SET.md`. Identities and the switch:
`src/state/v4-fallback-set.ts` (`v4-fallback-set.1`).

| Component | In the fallback |
| --- | --- |
| Schema | Kept: migrations 31 and 32 stay applied (additive); nothing reverted, rewritten or deleted |
| Prompt and composition policy | The then-current `generate-workout` / `generate-section` at the V4 base commit `59defda5…` (prompt 5.4.0, contract 4.2.0, `prompt.ts` SHA-256 `dd9dc084…`), redeployed |
| Request/output contract | The 4.2.0 acceptance; request body (nine keys) and `OUTPUT_CONTRACT` are byte-identical before and after V4 |
| Readers and client | This build with every V4 reader, built with `V4_CLIENT_RELEASE = 'fallback'` |
| Derived policy | Off: no prepared-context refresh, no prepared targets; the then-current functions read no prepared context; `LOAD_RANGE_RULE` stays null |

### Why this client, and why a switch

- Reading the base code showed the then-current client cannot be the set's client. Its row schemas
  parse every V4 row, but:
  - it reads a saved guide section as a section with nothing in it;
  - it shows a range as no number;
  - it shows an accepted target as a bare single weight;
  - it refuses a 4.3.0 favorite ("saved before a change").

  So guide content would stop being readable ("an old prompt alone cannot read a new guide
  contract"). The set therefore keeps V4's readers.
- The V4 client as shipped keeps deriving: Finish computes and stores the prepared context, and
  Review reads prepared targets. "Disabling new composition and derivations" needed a way to turn
  that off without losing the readers.
- The smallest such way follows the `LOAD_RANGE_RULE` precedent: one constant, `V4_CLIENT_RELEASE`.
  It is `'v4'` in this build; a rollback commit sets it to `'fallback'`. `v4ClientWiring` decides
  three things, applied in one place (`releaseClients` in `src/app/auth-client.ts`):
  - the Accept the client names (`GENERATION_V4_ACCEPT` or the then-current
    `GENERATION_ERROR_ACCEPT`);
  - whether Finish/late actuals carry a prepared-context refresh (the existing optional
    `preparedContext` seam of `createWorkoutClients`);
  - whether Review reads prepared records (otherwise a `TrainingContextsClient` answering no records,
    sending nothing).
- `createGenerationClient` gained an optional `accept` (default unchanged: `GENERATION_V4_ACCEPT`).
- The shipped behaviour is unchanged: `V4_CLIENT_RELEASE` is `'v4'`, so the wiring is exactly the
  previous `appAuthClients` wiring.

## Changes

- New source:
  - `src/state/v4-fallback-set.ts` — set identities, `V4_CLIENT_RELEASE`, `v4ClientWiring`.
- Product code:
  - `src/app/auth-client.ts` — `releaseClients(release, auth, supabase)`; `appAuthClients` spreads
    `releaseClients(V4_CLIENT_RELEASE, auth, config.value)` in place of the inline workout/generation
    clients.
  - `src/data/generation.ts` — optional `accept` in `GenerationClientConfig`. The literal
    `accept: GENERATION_V4_ACCEPT` header stays, followed by an override spread only when `accept` is
    given, so the three existing source-scan tests that look for it are untouched.
- Test support (new):
  - `src/test/v4-then-current-release.ts` — `git archive`s the base commit's `src/state`, `src/data`,
    `src/test`, `supabase/{functions,migrations,seed}`, `scripts/{gen-types,catalog-seed}` and
    `package.json` into `node_modules/.cache/clear-v4-then-current-*`, imports from there, and
    removes it afterwards. The location sits inside the workspace because Vite refuses files outside
    it; a missing commit fails loudly. CI's test job checks out with `fetch-depth: 0`.
  - `src/test/v4-generation-contract-fixtures.ts` — recorded replies and stored context rows, labelled
    `OFFLINE_CONTRACT_EVIDENCE`.
- Docs:
  - `docs/specs/V4_FALLBACK_SET.md` (new).
  - `docs/specs/V4_ADDITIVE_CONTRACTS.md` §6 now points to it.
  - `src/state/README.md` and `PROJECT_MAP.md` gain a short entry (the composition root now goes
    through the release switch).
- No migration, no SQL, no UI component, no gallery state (no visible change in the shipped
  release). Gallery disposition: not applicable.

## Tests

### `src/data/v4-fallback-set.test.ts` (17 cases; AC-V4-020-01)

The then-current release is run, not described: its own functions, schemas, readers, schema reader
and composition lane (with a recorded reply), imported from the base commit. The V4 side is the shipped
lane, the real clients from `releaseClients` and migration 31's transcribed `persist_session`. A
global `fetch` guard fails the file on any network use.

- **Set identity and document:**
  - commit, prompt 5.4.0, contract 4.2.0 match TASK-001's baseline;
  - base is an ancestor of HEAD;
  - the `prompt.ts` hash and both function entries hold;
  - this build ships `'v4'` through `releaseClients`;
  - the document has every component section, the commit/hash/migrations/switch, the "V1/V3 …
    are not the fallback set" sentence, and no historical fallback path.
- **Schema compatibility:**
  - the base migrations are byte-identical and only 31 and 32 are appended;
  - the base commit's own `readSchema()` versus the current one: every enum value, column (type,
    nullability), view and function signature is preserved;
  - the only additions are the five nullable no-default columns, `training_contexts` and the four
    new functions;
  - the then-current generation reader reads a V4 setup profile's NULL Experience as unknown.
- **Readers before shapes:**
  - V4 functions emit guides and request meaning only to `GENERATION_V4_ACCEPT` and its
    single-attempt variant, and the V4 readers read each document (`ready`);
  - every other reader (the base Accepts, a plain `application/json`) gets a 4.2.0 acceptance that
    the base strict `generationSuccessSchema` parses;
  - the wiring names exactly the base capability;
  - the document states the release order.
- **Unsupported clients gated:**
  - a V4 shape slipped to a 4.2.0 reader is refused (500 `GENERATION_FAILED`), and the base
    `errorResponseSchema` / `generationResponseSchema` parse the refusal;
  - the V4 functions give the fallback client only 4.2.0;
  - the base envelope gives the V4 client a 4.2.0 workout and typed errors, and drops the terminal
    retry restriction for the unknown V4 capability (asserted both ways);
  - base `generate-section` refuses `mode: 'section'` at its schema with no handler call.
- **Baseline restored:**
  - the fallback client (`releaseClients('fallback')`) against the base pipeline sends the base
    Accept and the base request (same nine keys);
  - the provider gets the base `SYSTEM_PROMPT`, with no `BALANCED COMPOSITION`, `PREPARED CONTEXT` or
    `conditioning_directive`, and there is no `training_contexts` read;
  - the `OUTPUT_CONTRACT` bytes are identical;
  - the acceptance is 5.4.0/4.2.0 and has no V4 key;
  - Review reads no records, so there is no target and `acceptTargets` returns the same object;
  - Start → `persist_session`, Finish → `complete_session` (never `_with_context`);
  - the stored rows carry no V4 column, and `LOAD_RANGE_RULE` is null;
  - the V4 client does read `training_contexts`; the fallback client sends nothing.
- **Readable on rollback:**
  - the fallback client reads a then-current workout and a V4 workout. The V4 workout carries saved
    guides, three accepted targets, a 20–25 lb per-hand range and request meaning. The fallback
    client reads the guide names with "rdl rehearsal", the targets "50 lb per hand" and
    "20–25 lb per hand", meaning `v4`, and the 4.3.0 favorite restores with all four documents. The
    old workout reads its structured warm-up and legacy meaning, and its 4.2.0 favorite restores.
  - the base readers parse both snapshots and reconstructions, but:
    - base `persistedPreparationGuide` finds no guide in the V4 Warm-up;
    - base `loadText` gives no number for the range and "50 lb" for the accepted target;
    - base `restore` refuses the 4.3.0 favorite as outdated and restores the 4.2.0 one.

### `src/data/v4-generation-contract.offline.test.ts` (8 cases; AC-V4-020-02 and -07)

The real V4 generation client posts to the shipped `generate-workout` (lane). The prepared-context
lookup reads the recorded rows; the provider plays a ranged reply, then the corrected reply.

- **Request:**
  - Accept is `GENERATION_V4_ACCEPT`;
  - the body has the same nine keys;
  - there is one lookup, user-scoped, `limit=40`.
- **Compact context and directive:**
  - `requested_intensity: 8` and `conditioning_directive: v1 intensity 8 higher demand`, with no
    `effective_intensity`;
  - the exact `PREPARED CONTEXT` block (recent summary, `rdl | dumbbells | primary_lift | 5 |
    increase`), within 600 bytes, with no load/unit/per-hand and no unused record;
  - `preparedContextCost` is logged.
- **Range output:**
  - `outputRangeViolations` gives `rule_unset` for the ranged reply and nothing for the corrected
    one;
  - two provider calls, the second carrying the correction;
  - no `load_range` in the acceptance; the carry keeps `load_type 'none'`.
- **Guide output:**
  - Warm-up and Cooldown are block-less guides (movements, anchor rehearsal `rdl`/dumbbells,
    `linked`);
  - `request_meaning` is v1;
  - stamped 4.3.0, prompt 5.9.0.
- **Response validation:**
  - the client refuses five tampered answers (guide plus blocks, guide v2, range beside a scalar,
    unordered bounds, range without per-hand);
  - it accepts the unedited answer, and a well-formed range on `load_type 'none'`, which reads
    "20–25 lb per hand".
- **Label:**
  - only recorded replies were used, with no overrun and no network;
  - `OFFLINE_CONTRACT_EVIDENCE` states `capabilityProof: false`, `behaviouralProof: false`;
  - the document labels it.
- **AC-07:**
  - the document's evidence-stage table gives paid workout-quality corpus/reviewer work and live
    version verification as "Separately invoked stage … Not run by this body", and V4-LIVE-GEN-001
    as TASK-021's (PRE-007);
  - it carries the "no old-prompt control, no pilot reuse, no paid canary … and no new corpus"
    sentence;
  - no file changed or added since the base matches corpus/canary/pilot/old-prompt/quality-review;
  - no changed npm script runs a model, corpus or the paid lane.

### Mutation checks (each restored; `cmp`/`git diff --quiet` confirmed)

| Mutation | Result (both task files) |
| --- | --- |
| Fallback wiring names the V4 Accept | 6 failed |
| Fallback wiring refreshes prepared context | 2 failed |
| Fallback still reads prepared targets | 2 failed |
| Envelope reader gate disabled | 1 failed |
| Validator's range check (7) disabled | 3 failed |

### Older tests updated

None. No existing test was edited, skipped or deleted.

## Failures and corrections

- **Vite refused imports from the OS temp dir** ("Cannot find module", even as a `file:` URL).
  Imports from inside the workspace work, so the base tree is written under `node_modules/.cache`.
- **Wrong assumptions about my own fixtures, fixed in the tests:**
  - `readSchema()` returns arrays, not maps;
  - V4 readers report `status`, not `kind`;
  - `anchorRehearsalLinks` returns one entry per guide section.
- **Finish's follow-ups.** Finish also calls `anchor_evidence` and `record_favorite_completion` (the
  existing follow-ups), so the assertion checks the first three calls and the absence of
  `complete_session_with_context`.
- **Wrong reading of the error loss, corrected.** I first asserted that the then-current function
  "drops error subtypes" for the V4 Accept, as the running summary says. Running it showed it keeps
  the subtype and drops only the terminal retry restriction, so a terminal upstream failure reads as
  `generation.exhausted`. The assertion and the document now say exactly that.
- **Generic generation client replaced.** The then-current generation first went through a
  separately built generation client. It now uses the release client from
  `releaseClients('fallback')` itself.
- **`tsc`/lint fixes.** Unused imports, `_`-prefixed destructuring (the lint rule does not ignore
  it), and the `SavedWorkoutRow` fixture fields (`times_completed`).

## Verification (exact)

Run in the worktree after `npm ci` (exit 0). No backend credentials here; no provider, deployed
function, Playwright, Deno, migration or SQL was used.

- `npx vitest run src/data/v4-generation-contract.offline.test.ts --passWithNoTests=false`:
  8 passed.
- `npx vitest run src/data/v4-fallback-set.test.ts --passWithNoTests=false`: 17 passed.
- `npm run build`: exit 0.
- `npm run lint:ds`: exit 0.
- `npm run typecheck`: exit 0.
- `npm run lint`: exit 0, with 0 errors and 172 warnings (none in a changed file).
- `npm run gen:types -- --check`: "src/data/database.types.ts is current".
- `npm test`: exit 0. 306 files (305 passed, 1 skipped); 7004 passed, 37 skipped.
  - The 37 skips are the backend cases of the four `*.integration.test.ts` files, with no
    credentials here, so they are **not proof** and are not this task's.
  - This run was before the last test-only edits; the final rerun is below.
- **Final rerun on the committed candidate** (`dd932d23`, before this note's amendment), in the
  controller's order:
  - offline contract check: 8 passed;
  - fallback set: 17 passed;
  - `npm run build`: exit 0;
  - `npm run lint:ds`: exit 0;
  - `npm test`: exit 0, 305 files passed and 1 skipped; 7004 passed, 37 skipped (backend cases, no
    credentials; not proof);
  - `npm run gen:types -- --check`: current.
  - Working tree clean afterwards; the scratch base tree under `node_modules/.cache` was removed.

## Open items (for the controller, reviewer and owner)

1. **The fallback client is a code switch, not an environment flag.** Rolling back is a one-line
   commit (`V4_CLIENT_RELEASE = 'fallback'`) plus redeploying the functions from `59defda5`, like the
   V3 release's rollback-by-commit. Eric may prefer a deploy-time flag; that would be a small
   follow-up.
2. **Known fallback differences from the then-current release** (documented in §5 of the spec):
   - Review shows no suggested weight, because V4 replaced the anchor suggestion with prepared
     targets.
   - "Regenerate <Section>" is refused with a typed error once the then-current `generate-section` is
     back. There is no model call.
   - Setup stays equipment-only.
3. **`e2e/core-loop.spec.ts` (the paid release lane)** still forces
   `GENERATION_SINGLE_ATTEMPT_ACCEPT`, so it exercises the 4.2.0 gate rather than V4's shapes. I left
   it unchanged: it is a metered lane this task may not run, and its later assertions were not
   checked against guides. It is recorded as an owner/TASK-021 item in §11.
4. **Not proven here:**
   - any deployed function or client identity;
   - the hosted schema state;
   - real model output.

   These are the separately invoked stages (live version verification, TASK-021's V4-LIVE-GEN-001,
   later paid quality work).
5. **Release order unchanged:**
   - migrations 31/32 → functions → client;
   - TASK-007 with TASK-016 (and `generate-section`);
   - TASK-012 with TASK-013.

## Next action

Controller: run the brief's commands and the independent review. TASK-021 owns the one metered call.
