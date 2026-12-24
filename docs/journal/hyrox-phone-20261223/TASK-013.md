# TASK-013 · Independent measurements · #863

Branch `v2/clear-hyrox-phone-20261223/task-013-a1`, base `51bbf7fa41b35b5962aa5f78a662fc05caddbdca`. AC-024 and AC-025 require one independent reading per authenticated owner and civil date with safe retries and versioned corrections.

Local origin/main bb904e95 and the integration base have exercise loads and activity observations but no compatible measurement store. Checked migrations, database types and live session acquisition in activity-access. Existing activity corrections use a different identity and credit path. No remote operations by worker.

`npm ci` installed 262 packages with 22 existing audit findings. Wrote the named unit tests first. `npm test -- hyrox-weight-store.test.ts` failed collection on the missing adapter, zero tests run. Added targeted policy and inventory tests before implementation. Next step is migration 038, owner-checked adapters and offline checks. Controller owns hosted proof.

## Implementation and verification

- Added `20261223000038_body_weights.sql` (SHA-256 `42e1c289bd31c2fdb2374474e79ed8653c138003b15b7cf91f173b1528fb95cf`). The profile cascade owns cleanup. The daily primary key serializes duplicate inserts. Matching retries return the unchanged reading. A different value conflicts, as does an edit without the current version. The RPC grants no direct owner updates. Old clients can leave this additive schema untouched on rollback. Preserve any applied version and data.
- Use `loadWeights(owner, { from, to })` or omit either bound in `src/app/hyrox/weight-access.ts`. Pages advance by measured_on through the inclusive range. `saveWeight({ action: 'insert', userId, date, amount, unit })` accepts original kg or lb. Use action `correct` with the current revision to replace a reading. The live account is checked on entry and before returning a result. The data adapter never writes to a workout or activity. Updated the project map and central schemas.
- Added the namespace seed, owner correction and forbidden direct write probes, cross-user inventory, focused `@hx-weight` policy test with fresh isolated accounts, date contention, retry, invalid input, reload and legacy empty reads. Added generated table, function and migration inventory expectations.
- `npm run gen:types`, `npm run gr:matrix`, `npm run gr:dispositions` and each with `-- --check` passed. `npm test -- hyrox-weight-store.test.ts` passed 5/5 then 7/7 after adding 501-row pagination and mismatched correction checks.
- `npm test -- e2e-lifecycle.test.ts rls-standing-matrix.test.ts generated-types.test.ts v4-fallback-set.test.ts v4-program-resolution.test.ts generation-persistence.test.ts goal-focus-journeys.test.tsx legal-state-matrix.test.ts configuration-dispositions.test.ts` initially passed 253/254. The double collapsed two owners into one undefined id. Modeled the composite owner/date key in supabase-double and reran the same command, 254/254 passed.
- `npm run typecheck` passed twice. `npm run lint` passed with 172 warnings, zero errors. `node_modules/.bin/eslint src/test/hyrox-weight-store.test.ts src/test/supabase-double.ts` and `git diff --check` passed.

## Verification boundary

No worker credentials, service, migration application, GitHub or deployment actions. Controller owns baseline freshness, PRE-005 review, backup, guarded test application, generated parity, isolated mobile RLS verification (including `@hx-weight`, `body_weights`, and cleanup), full candidate checks and delivery. Hosted behavior remains unverified by the worker. No outstanding product assumptions.
