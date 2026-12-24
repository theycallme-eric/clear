# TASK-023 · Private local run reader · #873

Branch v2/clear-hyrox-phone-20261223/task-023-a1, base 5ff4fb61. AC-043 and AC-044 require a disposable local English reader for a single explicitly selected run screenshot. The task-owned record satisfies the shared journal requirement. ActivityLogDialog already unmounts runImport on a switch. This foundation leaves manual logging and all callers unchanged.

Installed exact tesseract.js and tesseract.js-core 7.0.0 and @tesseract.js-data/eng 1.0.0 offline from npm cache. Added the named synthetic tests first. Next verify the initial failure and implement the reader. Scan stays disabled pending physical Safari evidence.

## Implementation

The named test first failed to collect because local-reader.ts was absent. The first implementation passed 20/20. Typecheck caught Promise.withResolvers in the synthetic test outside the ES2022 target. Replaced it with an explicit promise. After releasing decoded surfaces immediately on starting conversion, 11 tests failed because the simulated convertToBlob returned a synchronous Blob. Made the test double asynchronous like the browser API. Added direct startup failure and offline coverage.

The worker uses the v7 message protocol to retain a termination handle from construction, including during core and language loading. The Vite plugin emits the pinned classic worker, embedded LSTM WASM, English data and notices at the same paths served locally. No object URLs or DOM image surfaces. The caller supplies the run input, an AbortSignal bound to its lifetime, and a synchronous structured parser to readRunScreenshot. Use runReaderAvailable for gating. The opt-in build switch is VITE_HYROX_RUN_READER=true. Timeout is 60 seconds for the whole attempt. Next verify actual synthetic browser recognition and check the build.

## Verification and handoff

- `npm install --offline --no-fund --no-audit --save-exact tesseract.js@7.0.0 tesseract.js-core@7.0.0 @tesseract.js-data/eng@1.0.0` installed 276 packages. No external writes, hosted service calls or GitHub actions.
- `npm test -- hyrox-local-reader.test.ts` passed 24/24 after the corrections, then 25/25 with the packaged asset test. No skips. `node_modules/.bin/eslint src/app/hyrox/{hyrox-local-reader.test,local-reader}.ts vite.config.ts`, `npm run typecheck` and `git diff --check` passed. No existing tests changed.
- `npm run build` passed before the last test-only addition. Verified byte identity using cmp on dist/ocr/v7 worker, core, language and worker license notice against the installed packages. `gzip -t dist/ocr/v7/eng.traineddata.gz` passed. Inspected LICENSES.txt for Apache-2.0, package-declared MIT English data and worker dependency notices. This checks packaging only.
- `node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock -- node_modules/.bin/playwright test --project=mobile --config coverage/reader/config.js` passed 1/1 in a temporary ignored local harness with the opt-in set. Mobile Chromium, blank same-origin document, synthetic PNG and JPEG drawn in memory. Both recognized the expected digits. No OCR assets requested before choice. Only reader.js, worker.min.js, tesseract-core-lstm.wasm.js and eng.traineddata.gz requested during recognition, all local. Empty file input, localStorage, sessionStorage and IndexedDB after each. With the browser offline the reader returned unavailable. No real files or accounts used.

Controller to run clean install and full checks. No owner decision needed for this foundation. The run-only consumer must abort on unmount and user or activity change and pass a structured parser. No scan entry point enabled. Actual iPhone Safari, telemetry inspection, accuracy on real summaries, authenticated route integration and release acceptance remain unverified.

## Repair round 1

Controller verification on the c44b6749 base reported one failure in 7,437 tests. ENV-03 found the public reader switch missing from the tracked .env.example. Documented the false default and real iPhone Safari privacy prerequisite. A bare false fixed the missing-name check but failed ENV-03's requirement for a your- placeholder on each assignment (39/40 focused tests). Kept the literal false default and labeled the per-project setting in an inline comment. Node util.parseEnv verified the example parses the switch as the string false. No test or runtime change and no access to live environment files or hosting.

`npm test -- deploy-config.test.ts hyrox-local-reader.test.ts` passed 40/40 with zero skips. Next action is controller verification. Real iPhone acceptance remains pending.

Round 1 correction before controller verification. The previous inline comment let the assignment pass the pattern without making the value itself a placeholder. Replaced it with your-run-reader-setting and documented the false default and literal true opt-in after real iPhone Safari privacy inspection above it. Extended the disabled reader test to check the placeholder alongside the unset case. `npm test -- deploy-config.test.ts hyrox-local-reader.test.ts` passed 40/40 without skips. Runtime unchanged. No live environment changes.

## Repair round 2 · optional inspection build

Controller verification found eight ENV-04 preflight failures. Every .env.example assignment is a mandatory local prerequisite, even a placeholder for an optional feature. Removed the assignment and verified the example matches c44b6749. The earlier environment switch is superseded. No live environment changes or preflight exceptions.

The Vite reader asset plugin now defines a single boolean, __CLEAR_RUN_READER__, true only in run-reader-inspection mode. Use `npm run build -- --mode run-reader-inspection` for controlled inspection or pass `--mode run-reader-inspection` to the local Vite server. Default development and production remain manual without any additional configuration. No user-facing scan entry point added. Require real iPhone Safari privacy inspection before release.

Updated the focused tests to exercise the same reader guards with the compile-time boolean and added production, development, test and inspection mode checks. `npm test -- dev-preflight.test.ts deploy-config.test.ts hyrox-local-reader.test.ts` passed 68/68 with no skips. `git diff --check` passed.

`npm run lint` passed with 172 warnings and zero errors. `npm run typecheck`, `npm run build` and `npm run build -- --mode run-reader-inspection --outDir coverage/reader/inspection` passed. The locked Playwright command recorded above first timed out waiting for the shared lock. On retry the synthetic blank page bypassed the Vite client that installs development defines, causing a ReferenceError. Imported /@vite/client before the reader in the ignored harness and reran with `npm run e2e:server -- --mode run-reader-inspection` under the same lock. Mobile Chromium passed 1/1 with actual PNG and JPEG recognition, same-origin requests, empty storage and offline fallback. No production changes for the harness. Next action is controller verification. Physical Safari acceptance remains open.
