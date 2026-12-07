/**
 * Workout v4 — the two policy versions a stored prepared-context record is
 * read against, in one small module the Edge Functions can import.
 *
 * They belong to TASK-011's advisory engine (`v4-advisory-policy.ts`) and to
 * TASK-012's summary derivation (`v4-prepared-context.ts`), which import them
 * from here and re-export them unchanged. They live here, and nowhere else, so
 * that generation's bounded lookup (V4 TASK-013, Deno) reads a record against
 * exactly the version those modules write, without importing either module's
 * evidence graph.
 *
 * Pure and Deno-importable (explicit `.ts` specifiers).
 */
import type { AdvisoryDecision } from './schemas.ts'

/**
 * The rule version every advisory decision records. A change to any rule,
 * default or configured step in TASK-011's engine is a new version, so a stored
 * decision from another version is known to need a refresh
 * (`isCurrentAdvisoryDecision`).
 */
export const ADVISORY_POLICY_VERSION = 'v4-advisory-load.1'

/** Whether a stored decision was made under this policy version. */
export function isCurrentAdvisoryDecision(decision: Pick<AdvisoryDecision, 'rule_version'>): boolean {
  return decision.rule_version === ADVISORY_POLICY_VERSION
}

/** TASK-012's summary derivation's version; bump when its rules change. */
export const SESSION_SUMMARY_POLICY_VERSION = 'v4-prepared-summary.1'

/**
 * V4 TASK-014: the rule version an accepted target records when what was
 * shown was not a stored decision but the shared fallback's held reference
 * (`preparedMovementGuidance`'s `reference`: a failed refresh, another policy
 * version, a lapsed or Recovery-withheld increase). The hold is that reading's,
 * not the engine's, and the provenance says so rather than borrowing the
 * engine's version. Bump when that fallback's rules change.
 */
export const PREPARED_GUIDANCE_VERSION = 'v4-prepared-guidance.1'
