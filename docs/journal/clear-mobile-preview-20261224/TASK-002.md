# TASK-002 · Protected phone sample

Issue #927 on `v2/clear-mobile-preview-20261224/task-002-a1` covers AC-021 and AC-022.
Mount real Day, Add past activity and Previous workouts in a separate memory-only
build with local downloads and a reset on refresh. No external changes.

`npm ci --no-audit --no-fund` installed 276 packages. Added mobile launch and
transitive isolation tests before implementation. Next, verify the red selection,
then supply the standalone build, memory adapters and local test fixture.

## Implementation checkpoint

The first worker readiness probe timed out waiting for the host lock. The locked
retry verified executable Vite and Playwright, launched Chromium, and generated
two synthetic run files in a mobile canvas. No screen captures or private inputs.
Initial selection failed at collection because the test fixture did not exist yet.
Two historical B05 reference files were also missing. The controller restored
their external references. Neither failed attempt counted as coverage.

Added a separate Vite target with a virtual HTML entry and a loopback-only test
server. Reused the product forms, reader, query cache and validation. Bound access
and history invalidation to a fresh in-memory scenario. The first guard rejected
an ordinary error message mentioning passwords, then the vendored inline SVG
namespace. Narrowed those checks to password assignment and the exact namespace.
The first standalone build passed and the locked mobile selection passed 3/3.
Bundle inspection found the shared reduced-motion preference read. Replaced it
with the no-preference adapter, preserving OS reduced motion. Added output checks
for browser storage and expanded correction, reset and dependency coverage.

## Result and handoff

The first lint run flagged an empty fixture argument and a Fast Refresh warning.
Added a mobile Chromium project check and exported the sample component. No
existing test or check changed.

- `npm run build:clear-p2` passed with 233 modules and a Vite chunk-size warning.
  The output is `node_modules/.clear-p2-preview`. `npm run preview:clear-p2` is for
  loopback behind existing access only. Use a dedicated protected origin with
  that directory at its root. No deployment, credential, or access configuration
  changed.
- Host-locked `npx playwright test --project=mobile --grep "@clear-p2-sample-entry" --trace=off`
  passed all three cases on each of the three runs after implementation. The last
  run rejected ten transitive input fixtures and checked both downloads, real
  controls, saved correction, checkoff and reset at 390 × 844 and 320 × 568.
- `npm run typecheck` passed. `npm run build` passed twice including typechecking.
  The ordinary dist inspection found no sample files, entry marker or reset copy.
  Final `npm run lint` passed with 0 errors and 172 existing warnings.

Import `sampleTest as test` from `./support/clear-p2-sample/server` in local-only
specs. Disable traces, screenshots and video. Navigate to the worker fixture
`sampleURL` (trailing slash) for populated unchecked history. Optional
`?history=linked` or `?history=empty` select other pinned cases. `?retry=1` loses
the first acknowledgement after applying a mutation once. Use the actual links
to `/sample-run.png` and `/sample-run.jpeg` (synthetic date 2026-12-21) and
intercept the local reader asset under `/ocr/v7/` to delay or fail recognition.
Refresh reconstructs the selected scenario.

No open findings in this scope. Next, controller verification and independent
review. Reader recognition, detailed lift and privacy checks belong to the
downstream tasks. No physical Safari, protected deployment, backend or full
suite proof was attempted by this worker.

## Repair 1 · CORE-05

Controller verification r0 passed the focused selection but failed one of 7,851
Vitest tests. Direct navigation in the sample spec bypassed the shared scanner.
Extended the real mobile fixture from `e2e/fixtures.ts` and changed the spec to
`await visit(sampleURL)`. Downstream sample specs inherit this visit and can
call `await checkA11y()` after state changes. The full axe scan fails on every
violation but reports only rule ID, impact and count. The sample worker suppresses
automatic failure page snapshots and restores the prior setting at teardown.
No raw axe attachment is created. All prior assertions remain in place.

`npm test -- src/test/e2e-harness.test.ts` passed 42/42. `npm run typecheck`
passed. The first host lock wait timed out before Playwright started. Retrying
the same locked `npx playwright test --project=mobile --grep "@clear-p2-sample-entry" --trace=off`
passed 3/3 with zero axe violations on launch and after refresh on both phone sizes.
No service, control, or external changes. Controller full verification is next.

## Repair 2 · AC-022 and JOURNEY-002

Controller verification r1 passed 3/3 mobile checks and 7,851/7,851 Vitest tests.
Independent review 505224a347af still found transitive client_secret, dataLayer
and split remote URL inputs accepted. The earlier checks covered only some
spellings and missed emitted resources. Added regressions first. Both phone
cases passed while the expanded denial test failed, including the three
reported cases, alternate spellings and unrecognized output.

The new guard checks decoded identifiers, constant expressions and literals
in the source graph and final chunks. It limits generated-library URL exceptions
to specific inert constants and the bracketed Zod address parser. The post-build
hook checks emitted resources before writing. It compares local font bytes,
pins the two inline SVG textures, synthetic downloads and existing reader files,
and rejects unexpected assets. Intentional changes to these fixed files require
reviewing their new bytes and updating the corresponding digest.

During repair, substring matching confused HeadingTag with gtag and a CSS
property suffix with a protocol. Tightened these matches. Initial late-JS
probes appended payloads on the bundler's comment line. Putting each injection
on its own line exercises real emitted code. No app or external changes.

- `npm run build:clear-p2` passed with 233 modules and the same chunk warning.
- Host-locked `npx playwright test --project=mobile --grep "@clear-p2-sample-entry" --trace=off`
  passed 3/3, with all 23 denial probes and both phone sizes.
- `npm run typecheck`, `npm run lint` (0 errors, 172 existing warnings) and
  `git diff --check` passed.

The coverage is for the tested dependency and output paths. Static analysis
cannot prove absence of arbitrary runtime-generated behavior. The isolated CSP
remains in place. Full-suite verification and independent review are next.

## Repair 3 · Positive input and output verification

The controller's r2 run passed all three mobile cases and all 7,851 Vitest
tests. Independent review 398db988859f still showed that id_token, sessionToken,
aws_session_token, ga, plausible and _paq reached the output. Names and syntax
alone cannot anticipate every credential or tracker. The expanded test-first
run reproduced all six at the approved scenario module and in the emitted JS.
It also accepted an arbitrary callback, an unlisted file, a type erased before
output and a changed stylesheet. Two guard tests failed, both phone tests passed.

Bound the isolated target to two independently checked SHA-256 inventories
in `scripts/e2e/clear-p2-sample/guard.ts`. The first covers 269 records from the
loaded module graph, including virtual modules and nested PostCSS inputs.
The second covers all 31 generated files before writing, including JS, HTML,
styles, fonts, local OCR and synthetic images. The pins derive from the clean
sample at 41393853. The existing source, package, resource and browser I/O
checks remain. Changes or additions fail with a stage-specific error that
does not include the offending bytes. No automatic pin updates are available.

For a deliberate change, review the dependency diff against the last approved
tree, including the lockfile, build plugins, parser and reader assets. In a
clean isolated checkout with no service configuration, inspect the sorted
`files` and `actual` values at the comparison in `verify` under a local debugger.
Each stage hashes UTF-8 JSON of sorted pairs of portable names and hex SHA-256
content digests. Keep duplicate records. Inspect every changed input before
proposing an input pin. Independently inspect the generated files and resource
references before proposing the output pin. Repeat at a second path after
`npm ci`, run all positive and negative cases, and include the pin changes and
their rationale in review. Do not copy a failing digest into the guard without
review. Keep the sample withdrawn if any change is unexplained.

- Host-locked `npx playwright test --project=mobile --grep "@clear-p2-sample-entry" --trace=off`
  passed 4/4. This includes 24 dependency and asset probes, 16 mutations at
  legitimate paths, and both 390 × 844 and 320 × 568 phone cases.
- Replayed all six review examples through Vite with an in-memory entry and
  nested module under the sample root, `configFile: false` and `write: false`.
  All six reached the nested module and failed at the input inventory.
- `npm run build:clear-p2` passed. A temporary relocated clean-install check
  initially omitted the design system's JSX files and failed import resolution.
  Including the JSX files, `npm ci --no-audit --no-fund` installed 276 packages
  and `npm run build:clear-p2` matched both pins with CI and a synthetic VITE
  value present. The temporary tree was removed. Vite retained its size warning.
- `npm run build` passed including typechecking. `npm run lint` passed with
  0 errors and 172 existing warnings. `git diff --check` passed.

No changes to the ordinary app, service, credentials or external systems.
The pins assume the reviewed build configuration and locked toolchain. Actual
service environment staging and full verification remain with the controller.
Next, independent review of the repaired candidate.
