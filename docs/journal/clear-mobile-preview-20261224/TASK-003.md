# TASK-003 · Run review

Issue #928 on `v2/clear-mobile-preview-20261224/task-003-a1` covers AC-031 through
AC-033. Installed 276 packages with `npm ci --no-audit --no-fund`. The host-locked
PRE-001 probe confirmed executable Vite and Playwright and launched Chromium.
Added the focused test cases first for the four entry paths, two downloads,
two phone sizes, undated portrait, recovery and privacy. No external changes.
The date picker has no empty action. Exercise its bounds in the browser and
test rejected date values with the Save handler's own logIssue function.
Next, run the initial selection and implement the test support.

## Implementation checkpoint

The initial host-locked `npx playwright test --project=mobile --grep "@clear-p2-run-review" --trace=off`
failed collection before reader support existed. Zero tests counted. Added helpers
for the local downloads, synthetic two-column portrait, worker and resource
counters, and a disposable mobile Playwright failure under the same host lock.
The child only exercises the sample, starts no app server and removes its
output after inspection.

The first full selection passed 15/22. Six Add and portrait cases could not find
a pressed km button via a combined accessible-name and state locator. Switched to
checking the pressed button's text and state within each named unit group.
The disposable probe counted one Playwright Markdown error context twice, as
both an attachment and a file. The sample fixture suppresses the page snapshot
but Playwright still writes a source excerpt. The next run passed 21/22,
including all 16 matrix cases, with the same probe failure on its loaded code.
The revised check inspects JSON, output streams, Markdown contents, references
and remaining files for private data or unexpected attachments. Added readback
of explicitly omitted cadence and retained manual HR. Typecheck initially
rejected Promise.withResolvers under ES2022. Replaced it with ordinary promises
and typecheck passed. Next, rerun the complete selection and static checks.

## Result

Host-locked `npx playwright test --project=mobile --grep "@clear-p2-run-review" --trace=off`
passed 22/22 in 56.8 seconds with no skips. All 16 combinations downloaded
the real sample, ran local OCR, scanned the review with axe and reopened the
saved correction. Both phone sizes passed portrait selection, invalid Save,
Cancel, delayed worker cancellation, switching to Strength and manual recovery.
The negative child failed at the intended point with zero detected leaks or
unaccounted attachments. No private report or negative output was retained.
`npm run typecheck`, `npm run lint` and `git diff --check` exited successfully.
No existing spec, product code, shared configuration or external service changed.

The tests cover observable teardown, DOM, browser storage, network and report
contents in mobile Chromium. They cannot prove heap erasure or physical Safari
behavior. No authenticated backend, deployment or full-suite checks were run
by this worker. No unresolved local findings. Next, controller verification
and independent review of the candidate.
