# TASK-010 · #860 · Lifecycle dates

On v2/clear-hyrox-phone-20261223/task-010-a1, connect the preparation pencil and direct setup for a saved track to CivilDateField while preserving review, pause and correction. The owner-selected task-owned record satisfies the journal requirement for this body.

npm ci installed 262 packages with 22 audit findings. Added the lifecycle mobile checks first and updated the overview spec’s native value assertion to check the same date in the new button label. Next connect both date fields and verify. No external changes.

## Integration

The existing preparation pencil opens /hyrox/setup. A saved track renders LifecycleSettings. Fresh activation imports a prepared schedule with read-only dates, so that path is unchanged. Active edits now use the shared race calendar bounded by today and activation. Existing review and confirmation still validate sessions, credits, time zone and revision. Paused and ended tracks retain correction access with the performed calendar limited by the track clock. Opening, selecting and cancelling use CivilDateField's immediate behavior in both motion modes. No changes to account writes, schema, gallery or activation.

npm run typecheck, npm run lint -- --quiet and git diff --check passed. Both PRE-003 and the focused Playwright command timed out after 120 seconds waiting for the shared host lock before execution. Retrying together under the same lock.

## Result

Retried unchanged under node /Users/eric/Projects/support-tooling/agent-runner-v2/bin/v2.mjs with-lock -- sh -c. The brief’s PRE-003 Vite and Playwright executable checks and Chromium launch/close passed. With the intercepted synthetic harness and invalid origin, node_modules/.bin/playwright test --project=mobile hyrox-lifecycle.spec.ts passed 6 in 11.4s, zero failures. One hosted owner test skipped without the controller backend. The mobile checks exercised direct setup by keyboard, the overview pencil by touch, race date and countdown after reload, protected access, correction, local midnight, pause and resume, revision conflict, retry, accessible labels and focus, and scaled 320 × 480 with simulated bottom inset and reduced motion.

No open product decision. Next the controller verifies the hosted case without skips and runs repository gates. The overview assertion awaits normal CI. Physical Safari and phone visual acceptance remain for owner UAT.
