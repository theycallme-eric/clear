# TASK-005 · Comparable mobile regression selections

Issue [#930](https://github.com/theycallme-eric/clear/issues/930) · Branch `v2/clear-mobile-preview-20261224/task-005-a1`

## Test-first checkpoint

Prove that the candidate executes each required mobile case for the same target and preserve all failures, including first attempts. Added synthetic AC-051/052 tests in `src/test/clear-p2-comparison.test.ts`. No external changes or changes to existing tests.

`npm ci --no-fund --no-audit` installed 276 packages. The initial `npm test -- clear-p2-comparison` failed to resolve the still absent comparator and collected zero tests. This establishes the missing implementation only. Next, add the standalone comparator and repeat the focused run.

## Result

Added `compareMobileReports(base, candidate, options)` in `scripts/e2e/clear-p2-comparison.mjs`. Each normalized report contains `target`, `project: 'mobile'`, `revision`, ordered effective `filters`, `versions`, independent discovery `selectedIds`, and execution `results` with `id`, `assertionHash` and every `{retry, status}` attempt. Options hold target-specific `expectedSkips`, one-to-one `renames` with requirement, reason and replacement proof, and separate `ownerUat` look or wording observations. All other selected cases are required. Failed attempts on either side block even after a successful retry. Differences in source hashes appear in `assertionChanges` for human review. No existing checks, configuration, workflows or external services changed.

`npm test -- clear-p2-comparison` passed 35 tests after implementation. One additional test failed because two already rejected unlike targets still contributed to the same recurring failure bucket. Returning both records before classifying those failures resolved it. The focused command then passed twice, most recently 36/36 in one file with no skips after tightening the assertions to check field absence.

Only synthetic comparisons were exercised. The caller must provide trustworthy selection and execution records for each revision, source hashes covering shared assertions, and an independent skip policy. Recurrence means a matching case failed on both sides and does not determine the cause. The controller runs repository checks. TASK-006 owns command integration and enforcing the runner exit status alongside `ok`. Independent review still needs to inspect changed assertions and replacement evidence.
