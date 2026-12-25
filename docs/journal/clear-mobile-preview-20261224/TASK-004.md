# TASK-004 · Trusted run readback and isolation

Issue #929 on `v2/clear-mobile-preview-20261224/task-004-a1`. Prove AC-041 to
AC-043 through Day, Previous workouts, owner changes and direct storage checks.
The product checks off an occurrence before its details can be edited. Exercise
a lost acknowledgement and retry at both writes. Test guard and recovery paths
before implementing shared setup. No product, workflow or external changes.

`npm ci --no-audit --no-fund` installed 276 packages. Trusted service access and
its verification remain with the controller. Next implement scoped provisioning
and run local checks without credentials.

## Implementation and verification

The initial locked mobile discovery with `--list` failed before implementation
because the test imported a missing helper. Two older B05 references were also
absent. The controller staged those references outside the git tree. No changes
to the older tests. Three shared files under `e2e/support/clear-p2-trusted`
and its sibling module now back the separate run spec. The controller must stage
the private environment for this approved verification. Setup rejects a named
external target, mismatched roles or project pin, and differing configuration in
the live Vite auth, track and activity modules. The suite disables recordings,
raw accessibility attachments and the Playwright 1.63 automatic failure snapshot.
Recheck that internal artifact fixture on a Playwright upgrade.

The pair uses unique slot addresses, normal minted sessions and authenticated
track writes. `trustedTest` supplies `trusted.owner`, `peer`, `signIn`, `signOut`
and `assertDenied`. Each account has a fresh scenario and no initial activities.
Use `record(scenario.lift)` or `record(scenario.plannedRun)` and read `rows()`.
The latter uses the service-assigned track ID. Cleanup verifies deletion and
activity cascade. A later approved run recovers marked accounts from a dead
worker of the same task, host and E2E namespace. The interruption test simulates
loss of its own partial run while the original pair stays live.

Ran `npm run typecheck` twice, both passed. The first
`npx eslint e2e/clear-p2-trusted-run.spec.ts e2e/support/clear-p2-trusted.ts e2e/support/clear-p2-trusted/*.ts`
flagged an empty fixture pattern and a throw in a finally block. Moved capture
checks into the fixture and tested the real cleanup path on a failed callback.
The same lint selection then passed.

Ran `npx playwright test --project=mobile --grep "@clear-p2-trusted-run" --trace=off`
twice under `v2.mjs with-lock` without credentials. Both selected four tests.
One negative target test passed and three trusted tests skipped on each run.
No live account, persistence, denial or cleanup result is claimed here. Next the
controller verifies all four cases with the approved isolated target and checks
the candidate independently. No GitHub or backend changes by this worker.
