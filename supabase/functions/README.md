# Edge functions

Deno functions deployed to the reused Supabase project. One directory per function, plus
`_shared/`, which is GEN-01's envelope and the only thing every function has in common.

## The envelope is the function's edges

`_shared/envelope.ts` owns CORS, the request id, JWT verification, body parsing, the error shape
and the single structured log line. A function file is the handler and the arguments that configure
the shell — `generate-workout/index.ts` is twenty lines for that reason, and `generate-section`
(REV-02) adopts the same module unchanged rather than copying its behaviour.

What the shell guarantees, which is what makes it worth being a module:

- Unauthenticated → `401` with `{ code, message, requestId }`; the handler never runs.
- A body the CORE-03 schema rejects → `400` carrying the field paths that were wrong.
- A generation refusal carries its closed contract subtype as `failure` and may carry
  `retryable: false` to restrict retry advice only when the client opts in with
  `Accept: application/json; generation-errors=2`. Older strict clients retain the
  prior terminal `generation.exhausted` representation with no added field; their
  outdated wording is not an accurate attempt count. Retry counts,
  provider details and every other `AppError.details` value stay server-side.
- A composed workout carrying a V4 shape (a saved guide, a load range, recommendation provenance
  or a request meaning — contract `4.3.0`) is sent only to a client that names the exact
  `GENERATION_V4_ACCEPT` (or `GENERATION_V4_SINGLE_ATTEMPT_ACCEPT`) capability. Every other
  client is a `4.2.0` reader: the handler is told so (`readerContract`) and composes the
  `4.2.0` shape, and the shell refuses rather than sends anything that slips through
  (workout v4 TASK-002, `docs/specs/V4_ADDITIVE_CONTRACTS.md` §6). `generate-workout` passes
  `readerContract` to `performGeneration`; for a `4.3.0` reader the composed Warm-up and Cooldown
  travel as saved guides (`_shared/preparation-guides.ts`, workout v4 TASK-009), and the acceptance
  carries what the request meant (`_shared/request-meaning.ts`, workout v4 TASK-007) — the one
  purpose a profile's stored Goal and setup stamp are read for, as provenance only. The client
  names `GENERATION_V4_ACCEPT` since TASK-007, so the functions are deployed before it.
- Every response — success, refusal, or a handler that threw — echoes the client's
  `X-Request-ID`, in the body and in the response header.
- One log line per request, with four fields picked by name. No header map, no request object and
  no access token is ever handed to a logger: that was defect D3.

## No second contract, and no second zod

Nothing here declares a schema. The request and response shapes come from `src/state/schemas.ts`,
which the function imports directly, and `src/state/schemas.test.ts` walks this directory to fail
if a zod import appears in it. That is also why the imports reach across the repository into
`src/`: one file, two runtimes.

Two consequences at deploy time, both handled in `deno.json` and `../config.toml`:

- `zod` is a bare specifier, so `deno.json` maps it to the same version `package.json` pins.
  `src/test/generation-envelope.test.ts` fails if the two drift.
- CORE-03's own relative imports are extensionless, which Deno resolves only with
  `unstable: ["sloppy-imports"]`.

`_shared/claude.ts` sends the historically accepted Messages request shape, with the output
contract in the system prompt. There is no parallel provider-normalized schema; the original
CORE-03 schema and the domain checks still reject every invalid response before acceptance.
The model and 16K output ceiling are unchanged. A controlled acceptance request can negotiate
the exact `GENERATION_SINGLE_ATTEMPT_ACCEPT` capability on `generate-workout` to lower the
provider budget from two attempts to one. Its OPTIONS acknowledgement runs no auth, handler
or model; its POST still requires ordinary authentication, parsing and all validation. Unknown
capabilities cannot raise the budget, and `generate-section` does not advertise this option.

`verify_jwt` is `false` for these functions, and that is not a relaxation: the gateway's refusal is
untyped and carries no request id, so the function verifies the same token against GoTrue itself
and refuses in CLEAR's words instead.

## Validation is a list you can falsify

`_shared/validate.ts` is GEN-02c's half of GENERATION_CONTRACT §6 and its `HARD_CHECKS` is the
correspondence the requirement asks for: one row per hard check, naming the constraint in
`supabase/migrations/20260921000003_workout_domain.sql` that would refuse the row at the INSERT.
`src/test/generation-validation.test.ts` reads every one of those declarations back out of the
migration and every rule back out of the spec's own table, so a check with no matching constraint —
or a constraint renamed under a check — fails a test rather than surviving as a paragraph.

Checks 4–7 are not implemented there. They are `src/state/schemas.ts`, which ran before validation
was reached; check 8 is duration plausibility and belongs to GEN-06. Checks 1–3 — the candidate set,
its usable equipment, the enabled sections — are what this module runs, because they are questions
about *this* request that neither the schema nor the database can answer.

The soft checks return a `QualityRecord` and cannot reject: `validateComposition` reaches its `ok`
before it observes anything. A rejection costs exactly one corrected retry, counted by `claude.ts`,
which receives validation as an optional function rather than an import — a composer configured
without one returns `validation: null`, which means nobody checked and never that nothing was wrong.

## Hydration is what the model is not asked for

`_shared/hydrate.ts` is §8: after validation and before persistence, the name, the equipment-resolved
display name, the coaching cues, the regression reference and the muscle coverage are read from
`exercise_catalog` by id. Contract v4.1 removed those fields from what Claude returns and
`generationOutputSchema` is strict, so a response reproducing one is rejected before hydration is
reached — drift is structurally impossible rather than something a check has to notice.

Two properties the module is shaped to keep. `hydrateWorkout` takes a `Validated`, which only
`validateComposition` produces, so hydrating an unchecked workout does not compile. And
`HydratedWorkout` has no duration field: Claude's `estimated_duration_mins` is carried once, as
`diagnostics.modelEstimateMins`, because the session's minutes are the request's and GEN-06's and
never the model's (D5). The catalog read is `fetch` against PostgREST rather than
`src/data/supabase.ts` — that client's extensionless imports do not resolve here — and it reads with
the caller's own token, since `exercise_catalog` is `security_invoker` and needs no privilege the
caller does not already hold.

## Persistence is one request, on purpose

`_shared/persist.ts` writes the validated, hydrated workout by calling `persist_session` — SES-01a's
function, which writes sessions → sections → blocks → exercises in one transaction. Nothing here
assembles that transaction, and that is the design: PostgREST runs one request in one transaction, so
a module that makes exactly one request inherits atomicity, while four inserts issued from a function
could not be given it. There is also no retry after a failed write. A generation retries once
(`claude.ts`); a write cannot, because the session id is minted by the database and a second attempt
cannot tell "not written" from "written and the answer was lost".

`prompt_version` and `contract_version` are read off the `HydratedWorkout`, never off the constants in
`prompt.ts`, so a session records the versions it was composed under. Hydration's catalog facts do not
reach a row — `workout_exercises` stores the prescription and the id it points at, and copying a name
into it would be the drift §8 exists to prevent. Claude's `estimated_duration_mins` travels in the
payload because `generationOutputSchema` requires the field and `persist_session` reads it nowhere
(D5).

## Testing

The envelope is a plain `(Request) => Promise<Response>` and touches no runtime global, so it is
tested with Vitest from `src/test/generation-envelope.test.ts` like any other module. Only the
entry point calls `Deno.serve`, and it is asserted as a file rather than imported.

## The prepared-context lookup (workout v4 TASK-013)

`_shared/prepared-context.ts` is the one read of the stored prepared training context both functions
make (`GenerationDatabase.trainingContext`, `SwapDatabase.trainingContext`): a single `GET
training_contexts` with the caller's token for the summary and the movement records of the
composition's candidates, bounded in rows, time and request bytes (`PREPARED_CONTEXT_BOUND` in
`src/state/v4-generation-context.ts`). `performGeneration` runs it as soon as the candidates resolve,
beside the other reads, and logs `preparedContextCost` (lookup ms, added request bytes) apart from
`elapsedMs`. Any failure is logged and composition proceeds on the ordinary baseline.

## Sections regenerated on Review (workout v4 TASK-016)

`generate-section` mounts `generateSectionRequestSchema`: the saved-session swaps (`single`,
`unit`) as before, and `section` — one section of the composition Review holds, before anything is
saved (`performSectionRegeneration` in `_shared/swap.ts`). It reuses the swap's reads (constraints,
the program's candidates for that section, the prepared context), `SYSTEM_PROMPT` and the request
assembly, appends a section directive, and validates the reply's shape, GEN-02c and the whole
session's GEN-06 duration with the replacement spliced in, through the composer's one corrected
retry. Warm-up, Cooldown and the anchor's section are refused before any model call
(`src/state/section-regeneration.ts`). It writes nothing and answers the revised composition.

