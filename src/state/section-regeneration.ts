/**
 * V4 TASK-016 (REQ-008, AC-V4-008-06; SESSION_BEHAVIOR "Section regeneration")
 * — which section of the composition Review holds may be regenerated, and what
 * stays around it.
 *
 * One answer for the screen and the function: Review offers the control only
 * where `generate-section` would compose, and `generate-section` refuses the
 * rest before any model call with the same reason.
 *
 *   · A **Warm-up or Cooldown** is not regenerated on its own: it prepares for
 *     and winds down from the work around it, and its guide's rehearsal is a
 *     link to the anchor that follows the anchor, not a section to recompose.
 *   · The **anchor's section** is the athlete's chosen lift. Regenerating it
 *     would silently regenerate the anchor; the anchor changes only through an
 *     explicit swap, and its linked rehearsal follows that swap.
 *   · A section with **no block of work** has nothing to replace.
 *
 * Pure, React-free and Deno-importable (explicit `.ts` specifiers): the Edge
 * Function imports it as it imports `composition-policy.ts`.
 */
import type { GenerationOutput, WorkoutSection } from './schemas.ts'

/** Why a section is not regenerated on Review: said before any model call. */
export type SectionRegenerationRefusal = 'out_of_range' | 'preparation' | 'anchor' | 'no_blocks'

/** The one reason this section cannot be regenerated, or null when it can. */
export function sectionRegenerationRefusal(
  workout: GenerationOutput,
  sectionIndex: number,
): SectionRegenerationRefusal | null {
  const section = workout.sections[sectionIndex]
  if (section === undefined) return 'out_of_range'
  if (section.section_type === 'warmup' || section.section_type === 'cooldown') return 'preparation'
  if (section.blocks.length === 0) return 'no_blocks'
  const holdsAnchor = section.blocks.some((block) =>
    block.exercises.some((prescription) => prescription.session_function === 'primary'),
  )
  return holdsAnchor ? 'anchor' : null
}

export function isRegenerableSection(workout: GenerationOutput, sectionIndex: number): boolean {
  return sectionRegenerationRefusal(workout, sectionIndex) === null
}

/** Every movement the rest of the workout names: prescriptions and guides alike. */
export function stayingExerciseIds(
  workout: GenerationOutput,
  sectionIndex: number,
): readonly string[] {
  const ids: string[] = []
  workout.sections.forEach((section, index) => {
    if (index === sectionIndex) return
    for (const block of section.blocks) {
      for (const prescription of block.exercises) ids.push(prescription.exercise_id)
    }
    const guide = section.preparation_guide
    if (guide !== null && guide !== undefined) {
      for (const movement of guide.movements) ids.push(movement.exercise_id)
      if (guide.anchor_rehearsal !== null) ids.push(guide.anchor_rehearsal.exercise_id)
    }
  })
  return [...new Set(ids)]
}

/** The composition with one section replaced, nothing else touched. */
export function withSection(
  workout: GenerationOutput,
  sectionIndex: number,
  section: WorkoutSection,
): GenerationOutput {
  return {
    ...workout,
    sections: workout.sections.map((current, index) => (index === sectionIndex ? section : current)),
  }
}
