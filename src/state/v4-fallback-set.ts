/**
 * Workout v4 TASK-020 (REQ-020, AC-V4-020-01) — the compatible fallback set:
 * what a V4 release falls back to, as the identities the release and its
 * offline rehearsal read, and the one client switch that turns this build into
 * the set's client. The operator's document is `docs/specs/V4_FALLBACK_SET.md`;
 * the rehearsal is `src/data/v4-fallback-set.test.ts`.
 *
 * The set, component by component:
 *
 *   · **Schema** — kept. Migrations 31 and 32 are additive (`RETAINED_MIGRATIONS`):
 *     nothing they add is dropped, and no saved actual or optional V4 document
 *     is rewritten or deleted on the way back.
 *   · **Prompt and composition policy** — the then-current functions
 *     (`THEN_CURRENT_RELEASE`): `generate-workout` and `generate-section` as
 *     they stand at the V4 base commit (prompt 5.4.0, contract 4.2.0),
 *     redeployed. They read no prepared context and emit no V4 shape.
 *   · **Request/output contract** — the 4.2.0 acceptance is what the two sides
 *     exchange; the request body is the same bytes before and after V4, and the
 *     model's output contract is the same keys in the same order, V4's offered
 *     values a subset of the then-current ones (byte-identical until prompt
 *     5.10.0 narrowed its wording), so either side can be rolled back alone.
 *   · **Readers and client** — this build, with every V4 reader kept so a
 *     workout accepted under V4 (saved guides, accepted targets, ranges,
 *     request meaning, 4.3.0 favorites) stays readable, built with
 *     `V4_CLIENT_RELEASE = 'fallback'`: it names the 4.2.0 reader, computes no
 *     prepared context at Finish and reads no prepared targets on Review.
 *   · **Derived policy** — off: no prepared-context refresh or lookup, no
 *     advisory target, and conditioning load ranges stay switched off
 *     (`LOAD_RANGE_RULE` is null, owner decision 4).
 *
 * V1/V3 historical prompt files are preserved history, not this set: an old
 * prompt alone cannot read the guide contract a V4 workout was saved under.
 *
 * Pure; no React, no I/O.
 */
import { GENERATION_ERROR_ACCEPT, GENERATION_V4_ACCEPT } from './schemas'

/** The version of this set's definition. */
export const V4_FALLBACK_SET_VERSION = 'v4-fallback-set.1'

/**
 * The then-current release the functions fall back to: the V4 integration
 * branch's own base (TASK-001's `scripts/v4/v4-baseline.json`, `base.commit`).
 * `promptSourceSha256` is the SHA-256 of `supabase/functions/_shared/prompt.ts`
 * at that commit, so a deployed bundle can be matched to it.
 */
export const THEN_CURRENT_RELEASE = {
  commit: '59defda54c707757dee345f6e47aaed582e13f7c',
  promptVersion: '5.4.0',
  contractVersion: '4.2.0',
  promptSourceSha256: 'dd9dc0847a3b44868246171c76bcb922fb179845f25e91ca24e80103477dd3e0',
  functions: ['generate-workout', 'generate-section'],
} as const

/** The V4 migrations the fallback keeps applied. Never reverted. */
export const RETAINED_MIGRATIONS = [
  '20261203000031_v4_additive_contracts.sql',
  '20261207000032_prepared_context_refresh.sql',
] as const

/** `v4` ships everything; `fallback` is the compatible fallback set's client. */
export type V4ClientRelease = 'v4' | 'fallback'

/**
 * This build's client. A rollback is a commit that changes only this line to
 * `'fallback'` (with the then-current functions redeployed), the way
 * `LOAD_RANGE_RULE` keeps ranges switched off.
 */
export const V4_CLIENT_RELEASE: V4ClientRelease = 'v4'

/** What the client switch decides, and nothing else. */
export interface V4ClientWiring {
  /** The reader the client names to `generate-workout` and `generate-section`. */
  readonly accept: typeof GENERATION_V4_ACCEPT | typeof GENERATION_ERROR_ACCEPT
  /** Finish and a late actual carry a prepared-context refresh (TASK-012). */
  readonly refreshesPreparedContext: boolean
  /** Review reads the stored prepared movement records for its targets (TASK-014). */
  readonly readsPreparedTargets: boolean
}

/**
 * The wiring for a client release. The fallback names exactly the capability
 * the then-current client sent, so the then-current functions keep stating
 * their terminal retry restriction, and every V4 producer stays silent for it.
 */
export function v4ClientWiring(release: V4ClientRelease): V4ClientWiring {
  return release === 'v4'
    ? { accept: GENERATION_V4_ACCEPT, refreshesPreparedContext: true, readsPreparedTargets: true }
    : { accept: GENERATION_ERROR_ACCEPT, refreshesPreparedContext: false, readsPreparedTargets: false }
}
