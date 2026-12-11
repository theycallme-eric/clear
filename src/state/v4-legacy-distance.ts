/**
 * Workout v4 TASK-018 (REQ-018, AC-V4-018-02; JOURNEY-011's recovery path) —
 * a legacy distance favorite or session, repeated.
 *
 * V4 composes new work in reps or time only (TASK-010), but a favorite or a
 * session saved before that can prescribe a distance (`row 500 m`). Its
 * repeat is one of exactly two things, and Review says which:
 *
 *   · **Exact.** The restored prescription as saved: the distance, its unit and
 *     everything else are shown, accepted and saved unchanged, and logged in
 *     distance as before. This is what a repeat is unless the athlete asks for
 *     otherwise. Nothing converts metres to seconds or reps, anywhere.
 *   · **An explicit compatible changed version.** A distance cannot follow a
 *     movement to its replacement — a swap keeps the slot's prescription, and a
 *     replacement in metres would be new distance work (TASK-010 offers none).
 *     So when the athlete wants that movement changed, the changed version is
 *     the section regenerated under the same program and policy
 *     (`Regenerate <Section>`, TASK-016): new reps-or-time work they asked
 *     for, the rest of the workout as saved. The favorite's snapshot and the
 *     original session are never touched, the repeat is saved as its own new
 *     prescription, and FAV-02 compares only identical work
 *     (`v4-comparable-work.ts`), so the changed version never claims the
 *     original's best. A section Review cannot regenerate (Warm-up, Cooldown,
 *     the anchor's section) keeps its distance work exactly.
 *
 * This module only reads a composition and words what Review states; it
 * changes nothing. Pure and React-free.
 */
import { prescriptionSiteKey } from './load-suggestions'
import { sectionTypeLabel } from './onboarding'
import { exerciseName, targetText } from './prescription'
import type { SessionAcceptance } from './schemas'
import { isRegenerableSection } from './section-regeneration'

/** One prescription saved in distance, where it sits and how it reads. */
export interface LegacyDistanceTarget {
  /** Review's site key for the prescription (`prescriptionSiteKey`). */
  readonly site: string
  readonly sectionIndex: number
  /** `row 500 m` — the movement and its saved distance, as the row states it. */
  readonly reading: string
  /** The section's title as Review heads it (`Conditioning`). */
  readonly section: string
  /** Whether Review can regenerate that section into reps-or-time work. */
  readonly changeable: boolean
}

/** Every prescription the composition holds in distance, in workout order. */
export function legacyDistanceTargets(acceptance: SessionAcceptance): readonly LegacyDistanceTarget[] {
  const targets: LegacyDistanceTarget[] = []
  acceptance.workout.sections.forEach((section, sectionIndex) => {
    const changeable = isRegenerableSection(acceptance.workout, sectionIndex)
    section.blocks.forEach((block, blockIndex) => {
      block.exercises.forEach((prescription, exerciseIndex) => {
        if (prescription.modality !== 'distance') return
        targets.push({
          site: prescriptionSiteKey(sectionIndex, blockIndex, exerciseIndex),
          sectionIndex,
          reading: `${exerciseName(prescription.exercise_id)} ${targetText(prescription)}`,
          section: sectionTypeLabel(section.section_type),
          changeable,
        })
      })
    })
  })
  return targets
}

/** The sections, once each, whose distance work Review can regenerate. */
function changeableSections(targets: readonly LegacyDistanceTarget[]): readonly string[] {
  return [...new Set(targets.filter((target) => target.changeable).map((target) => target.section))]
}

/**
 * What Review's overview says of a composition holding legacy distance work,
 * or null for one holding none (every V4 composition): that its distance work
 * is kept exactly — nothing converted — and how to make the explicit changed
 * version. Worded for any origin: a favorite, a restart, or a composition an
 * older deployed function answered before the V4 rules reached it.
 */
export function legacyDistanceNote(acceptance: SessionAcceptance): string | null {
  const targets = legacyDistanceTargets(acceptance)
  if (targets.length === 0) return null
  const exact = `Kept exactly: ${targets.map((target) => target.reading).join(', ')} ${targets.length === 1 ? 'stays a distance target' : 'stay distance targets'}.`
  const sections = changeableSections(targets)
  return sections.length === 0
    ? `${exact} New work uses reps or time.`
    : `${exact} New work uses reps or time — regenerate ${sections.join(' or ')} for a reps-or-time version.`
}

/**
 * What the swap of a legacy distance slot says instead of offering
 * replacements, or null for a slot that is not one: no replacement can take
 * the slot's metres, and the way to the explicit changed version.
 */
export function legacyDistanceSwapMessage(acceptance: SessionAcceptance, site: string): string | null {
  const target = legacyDistanceTargets(acceptance).find((candidate) => candidate.site === site)
  if (target === undefined) return null
  const kept = `${target.reading} is a distance target, and a replacement can’t take a distance: new work uses reps or time.`
  return target.changeable
    ? `${kept} Keep it exactly, or regenerate ${target.section} for a reps-or-time version.`
    : `${kept} It is kept exactly.`
}

/** The swap dialog's title for a legacy distance slot. */
export const LEGACY_DISTANCE_SWAP_TITLE = 'Kept exactly'
