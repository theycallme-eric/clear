/**
 * V4 TASK-009 (REQ-008, BRIEF §3.3) — Warm-up and Cooldown emitted only in
 * TASK-002's guide contract.
 *
 * The model composes preparation as it always has: a structured warmup and
 * cooldown chosen from their own candidate pools, checked by every hard check
 * and counted by GEN-06's duration estimate. What a V4 reader receives instead
 * of those blocks is the saved guide (`preparationGuideSchema`, version 1):
 *
 *   * the section's label as its title (`PREPARATION_GUIDE_TITLES`), never a
 *     generated one;
 *   * the movements, by catalog reference only, in the order composed — no
 *     sets, target, load, rest or tempo per movement;
 *   * an approximate total in whole minutes: the section's own GEN-06 estimate,
 *     the same reading `src/state/preparation-guide.ts` gives a structured
 *     section, so the minutes a session was budgeted with are the minutes the
 *     guide shows;
 *   * the rehearsal of the workout's actual anchor (its first `primary`
 *     prescription, `composedAnchor`'s rule) on the Warm-up, linked by that
 *     anchor's identity; the Cooldown has none. No numeric ramp is invented.
 *
 * The guide is the only representation emitted; nothing else changes shape, and
 * a guide section carries no blocks (never an empty exercise block).
 *
 * **Gated by the reader.** A guide is emitted only to a caller whose Accept named
 * the 4.3.0 reader (`readsV4Shapes`); every other caller gets exactly the 4.2.0
 * structured sections it always did. The envelope's own gate would refuse a
 * guide sent to an older reader; this producer never sends one. The session is
 * stamped with the smallest contract that reads it (`contractVersionFor`).
 */
import { ErrorCode, ok, type AppError, type Result } from '../../../src/state/errors.ts'
import {
  PREPARATION_GUIDE_TITLES,
  PREPARATION_GUIDE_VERSION,
  contractVersionFor,
  parseBoundary,
  readsV4Shapes,
  sessionAcceptanceSchema,
  type GenerationOutput,
  type SavedPreparationGuide,
  type SessionAcceptance,
  type WorkoutSection,
} from '../../../src/state/schemas.ts'
import { estimateDuration } from './duration.ts'

type CatalogRef = SavedPreparationGuide['movements'][number]

/** The workout's anchor: its first `primary` prescription, as `composedAnchor` reads it. */
export function anchorOf(workout: GenerationOutput): CatalogRef | null {
  for (const section of workout.sections) {
    for (const block of section.blocks) {
      for (const prescription of block.exercises) {
        if (prescription.session_function === 'primary') {
          return { exercise_id: prescription.exercise_id, equipment: prescription.equipment }
        }
      }
    }
  }
  return null
}

/** GEN-06's estimate of one structured section, alone, in whole minutes (at least one). */
export function sectionMinutes(section: WorkoutSection): number {
  const [estimate] = estimateDuration({
    title: section.section_title,
    overview: null,
    sections: [section],
    estimated_duration_mins: 1,
  }).sections
  return Math.max(1, Math.round(estimate.seconds / 60))
}

/**
 * The saved guide for one composed Warm-up or Cooldown, or null for any other
 * section, a section that already carries a guide, or one with no movement.
 */
export function preparationGuideFor(
  section: WorkoutSection,
  workout: GenerationOutput,
): SavedPreparationGuide | null {
  const type = section.section_type
  if (type !== 'warmup' && type !== 'cooldown') return null
  if (section.preparation_guide !== null && section.preparation_guide !== undefined) return null

  const movements = section.blocks.flatMap((block) =>
    block.exercises.map((prescription) => ({
      exercise_id: prescription.exercise_id,
      equipment: prescription.equipment,
    })),
  )
  if (movements.length === 0) return null

  return {
    version: PREPARATION_GUIDE_VERSION,
    title: PREPARATION_GUIDE_TITLES[type],
    approx_duration_mins: sectionMinutes(section),
    movements,
    anchor_rehearsal: type === 'warmup' ? anchorOf(workout) : null,
  }
}

/**
 * The acceptance with every composed Warm-up and Cooldown carried as its saved
 * guide, re-parsed against the acceptance schema and stamped with the contract
 * that reads it.
 */
export function withPreparationGuides(
  acceptance: SessionAcceptance,
): Result<SessionAcceptance, AppError> {
  const { workout } = acceptance
  const sections = workout.sections.map((section) => {
    const guide = preparationGuideFor(section, workout)
    return guide === null ? section : { ...section, blocks: [], preparation_guide: guide }
  })
  const next = { ...workout, sections }

  return parseBoundary(
    sessionAcceptanceSchema,
    { ...acceptance, contract_version: contractVersionFor(next), workout: next },
    { code: ErrorCode.VALIDATION_CONSTRAINT },
  )
}

/**
 * What a reader of `readerContract` is sent: guides for the 4.3.0 reader, the
 * unchanged 4.2.0 acceptance for every other.
 */
export function preparationFor(
  acceptance: SessionAcceptance,
  readerContract: string,
): Result<SessionAcceptance, AppError> {
  return readsV4Shapes(readerContract) ? withPreparationGuides(acceptance) : ok(acceptance)
}
