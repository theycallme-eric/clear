/**
 * The site key a briefing identifies a prescription by, and the athlete's
 * explicit override of a suggested target for one session.
 *
 * V4 TASK-014 (REQ-014, AC-V4-014-05) replaced what this module used to be:
 * OVR-01c's anchor-only Review suggestion, which read `load_anchors` and every
 * logged working set and inverted a number of its own through OVR-01b's arithmetic —
 * a second baseline beside the prepared decision generation reads. That path
 * is gone. Review's suggestion is now TASK-012's stored prepared decision, read
 * through the one shared fallback, in `v4-accepted-target.ts` (`preparedTargets`),
 * and accepted with its provenance there (`acceptTargets`). Its rep advance went
 * with it: V4 preserves the intended rep band.
 *
 * What remains here is what both sides share and what predates either:
 *
 *   * **The site key** (`prescriptionSiteKey`): a composed prescription has no
 *     id until acceptance, so its position is its identity. `review.ts`,
 *     `swap.ts` and the accepted-target producer key by this one function.
 *   * **The override** — a weight the athlete typed in place of the suggestion,
 *     for this session only, in the suggestion's unit. It is a revision of this
 *     session's prescription and of nothing else: no prepared record, anchor or
 *     logged set is written from Review.
 *   * **The words** the suggestion affordance and its dialog use.
 *
 * Pure and React-free. The markup is `src/ui/load-suggestion.tsx`'s.
 */
import type { WeightUnit } from './anchors'

// ─────────────────────────────────────────────────────────────────────────────
// Keys
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The key one prescription is identified by within one briefing, and the only
 * definition of it: `review.ts` builds its `ReviewExerciseView` keys from this
 * function, so a suggestion and the row it belongs to cannot be keyed two ways.
 * Composed prescriptions have no ids until acceptance, so position is the only
 * identity available.
 */
export function prescriptionSiteKey(
  sectionIndex: number,
  blockIndex: number,
  exerciseIndex: number,
): string {
  return `section-${sectionIndex}-block-${blockIndex}-exercise-${exerciseIndex}`
}

// ─────────────────────────────────────────────────────────────────────────────
// The override
// ─────────────────────────────────────────────────────────────────────────────

/** A weight the user typed in place of the suggestion, for this session only. */
export interface LoadOverride {
  readonly weight: number
  readonly unit: WeightUnit
}

/** Overrides by site key. Empty is the ordinary case. */
export type LoadOverrides = ReadonlyMap<string, LoadOverride>

export const NO_OVERRIDES: LoadOverrides = new Map()

/**
 * `text` as a weight, or `null` when it is not one.
 *
 * Zero is refused rather than accepted as "unloaded": an unloaded movement is a
 * different prescription, and a set of a barbell lift at zero is a typo.
 */
export function parseOverride(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null

  const value = Number(trimmed)
  if (!Number.isFinite(value) || value <= 0) return null

  return round(value)
}

/** Two decimals, so the same entry twice produces the same number. */
const WEIGHT_PRECISION = 2

function round(value: number): number {
  const factor = 10 ** WEIGHT_PRECISION
  return Math.round(value * factor) / factor
}

// ─────────────────────────────────────────────────────────────────────────────
// Words
// ─────────────────────────────────────────────────────────────────────────────

/** The label the suggestion affordance carries while the suggestion stands. */
export const SUGGESTION_LABEL = 'Suggested'
/** The label it carries once the athlete has put their own weight in its place. */
export const OVERRIDE_LABEL = 'Your weight'

/** What the override field says it does, and does not do. */
export const OVERRIDE_SCOPE_NOTE =
  'Changes this session only. Suggestions move from the sets you log, not from this number.'
