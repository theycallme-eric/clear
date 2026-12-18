# Workout v4 fix — compact answer (prompt 5.11.0), 2026-12-18

Branch `fix/workout-v4-compact-answer-20261218`, from `main` at `14a9d749` (Workout v4 released, PR #806).

## Why

The first real Generate after release (2026-12-15, request `req_mxoz867c_ojvhcc`) passed on its first
attempt but took 134 s end to end, against Supabase's 150 s request limit, with 14,613 output tokens of
the 16,384 cap. The answer format asked for every key on every object, `null` when empty, pretty-printed:
a plain "3 × 8" exercise fills about half of its 18 keys. Owner decision (chat, 2026-12-15): keep the
model's thinking as it is ("I don't want to do less thinking"), and make the answer compact ("yes, make
the change", 2026-12-18). The owner's concern was that a left-out field must not become an error state.

## What changed

- `OUTPUT_CONTRACT` (`_shared/prompt.ts`) asks for compact JSON, no longer lists `overview`,
  `section_notes` or `distance_unit` (always null since 5.2.0 / 5.10.0), and marks `omit` the keys left
  out when empty: `timer_seconds`, `block_notes`, `target_value`, `target_min`, `target_max`,
  `target_sequence`, `tempo`, `load_value`. The system prompt says `Write no workout overview or section
  introduction.` and `otherwise omit it` for `block_notes`. `PROMPT_VERSION` 5.11.0; contract 4.2.0.
- `parseCompletion` (`_shared/claude.ts`) runs `restoreOmittedNulls` before the strict schema: each of
  those keys that is absent is written as `null`. Present values are never changed, nothing else is
  filled, and a full answer passes through unchanged. Full Generate, section regeneration and swap all
  parse through it.
- Kept required on purpose: `sets`, `rounds`, `rest_seconds`, `round_rest_seconds`, `per_side`,
  `is_interval_exercise`. Reading an absent one as empty would change the workout silently (a missing set
  count reads as one set), so leaving one out is still refused.

Today a left-out key fails the whole answer; after this, a left-out omittable key cannot. Values the
schema requires (a fixed target's count, a timed block's clock, a weighted load) are refused whether left
out or written as null, exactly as before. Truncation is still caught first, by `stop_reason` and
`JSON.parse`.

## Tests

- New `src/test/generation-compact-answer.test.ts` (39 tests): every stand-in answer (the valid fixture,
  both recordings, nine risky shapes) parses from its compact form to a strictly equal object, and the
  risky shapes get a strictly equal verdict from `validateComposition`; required values and non-omittable
  keys are still refused when left out; unknown keys and cut-off answers still refused; the contract marks
  exactly the restored keys it lists. With the restore step removed, 21 of them fail.
- Updated wording/version pins (rule 4): `PROMPT_VERSION` 5.11.0 in five files, the contract hash, the
  REQ-010 and legacy-distance contract assertions, the rule-to-prompt sentences in
  `v4-prompt-rule-coverage.test.ts`, and the rollback shape comparison in `v4-fallback-set.test.ts`, which
  now reads `omit` as the `null` it becomes and allows only restored keys to be missing.
- Local: `npm test` 7,110 passed / 37 skipped; typecheck 0; `npm run lint` 0 errors (172 warnings, none in
  changed files); `npm run lint:ds` clean; build passed. Deno is not installed locally, so the functions
  were not type-checked by Deno here; `Object.hasOwn` is the only newer built-in used.

## Size estimate [inferred]

On the two recordings (12 and 8 exercises), by a word/punctuation token proxy, not Anthropic's tokenizer:
the compact answer is 59% fewer characters and about 40% fewer tokens than pretty-printed, about 25%
fewer than minified. For a 14-exercise answer that is roughly 900–1,700 fewer output tokens, about 8–15 s
at the observed ~111 tokens/s, depending on whether the model indented before (the raw text is not
stored). It does not make room for a retry under 150 s. The next real Generate's `output_tokens` shows
the actual effect.

## Release

Edge functions only; the client bundle is unaffected (`parseCompletion` and the prompt are server code).
After merge, deploy `generate-workout` and `generate-section` from `main`. Rollback: redeploy both from
`14a9d749`.
