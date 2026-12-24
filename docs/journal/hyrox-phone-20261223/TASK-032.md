# TASK-032 · #882 · Body-weight graph

On v2/clear-hyrox-phone-20261223/task-032-a1 at 11badf09 connect Progress to the authenticated measurement reader and shared trend window for AC-062 and JOURNEY-032. Reviewed the route, store, journals, gallery, references and mobile harness. npm ci --no-audit --no-fund installed 276 packages. Wrote hyrox-weight-chart.spec.ts first with hx32 provisioning. Next wire and verify the chart. Controller owns hosted checks and delivery.

## Implementation and local checks

- WeightChart reads through weight-access with a query keyed by owner and inclusive dates, released on exit. The store checks the live owner and exhausts measured-date cursors before the chart receives a result. The BodyWeight section uses the same window as workout trends and has its own TrendPlot selection. The gallery uses the same view for mixed units and empty dates. Inspection is immediate with or without reduced motion.
- [inferred] Use pounds consistently, display the original reading separately and round change only after subtracting the unrounded endpoints. A skipped civil day breaks the line without counting a new measurement. No data writes or goals. Weight logging is separate work.
- node scripts/gallery-index.mjs and node scripts/gallery-index.mjs --check generated and verified 92 entries. npm run typecheck, npm run lint, npm run lint:ds and git diff --check passed. npm test -- design-system-097-deprecations.test.ts design-system-0.9.7.test.tsx design-system-version.test.ts gallery-registry.test.tsx passed 48/48 in four files. Mobile checks queued through the V2 lock.

## Result

The locked command `node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock -- env VITE_SUPABASE_URL=https://synthetic-crt-field.supabase.invalid VITE_SUPABASE_ANON_KEY=synthetic-crt-field-public-placeholder node_modules/.bin/playwright test --project=mobile hyrox-weight-chart.spec.ts --retries=0 --timeout=15000` passed all four local cases in 5.6s, with one hosted case skipped without credentials. The initial targeted command with `-g 'single baseline'` ran after implementation because of lock contention and passed 1/1 in 4.1s. No pre-implementation failure observed. Local evidence includes two-page retry with no partial change, independent touch and keyboard inspection, focus, accessible labels, axe, 320 × 480 at 125% text, reduced motion, bottom inset, date filtering, gaps, empty and baseline. No existing tests changed. No external, credential, GitHub or deployment actions.

Preserve hx32 when synchronizing the provision helper. No open product decision. Next the controller runs all five cases with no skips (including peer denial, sign-out and fresh owner login with original values), full suite and build. Physical phone appearance and gesture acceptance remain for Eric.
