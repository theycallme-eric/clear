/**
 * V4 TASK-010 (REQ-009) — what new work may prescribe: reps or time.
 *
 * The rules a composition is held to before it can reach Review, for every path
 * that composes — full generation, the `generate-section` swap and Review's
 * in-memory swap — stated once:
 *
 *   * **Reps or time, never distance.** New prescriptions use `reps` or `time`.
 *     `distance` stays a legal *stored* value — the enum, the readers, the
 *     loggers and every saved snapshot keep it — so a legacy session still reads
 *     as what was prescribed. Only new work is refused it, and the refusal asks
 *     for a reps or time target of its own: metres are never relabelled as
 *     seconds, and nothing here rewrites a prescription. There is no calorie
 *     modality and none is added.
 *   * **One modality per conditioning block.** Every movement of a block in the
 *     conditioning section prescribes the same modality, reps or time. The
 *     block's clock or cap is a separate fact on the block (`timer_seconds`,
 *     `ladder_timing`) and is not constrained by it: twelve minutes of AMRAP
 *     with rep targets is one modality, reps.
 *   * **Carries are timed.** A carry is prescribed in seconds wherever it sits,
 *     and never receives reps or a distance. A rep-based piece chooses another
 *     legal movement; a carry belongs in a timed block or an accessory role.
 *   * **A ladder done in every window is scheduled.** An EMOM without explicit
 *     timing alternates its movements by minute (`emom.ts`: minute *m* performs
 *     movement `(m − 1) % size`). A movement whose ladder has more rungs than the
 *     alternation gives it minutes was meant to be performed in every window —
 *     the alternation would silently drop rungs — so that intent must use the
 *     supported representation: a ladder `rep_scheme` with
 *     `ladder_timing.mode = 'scheduled_starts'`, where every round holds every
 *     movement (`ladder.ts`). Nothing sets a minimum total for a ladder: a short
 *     ladder is sized to its own clock, and fixed work ends when it is done — a
 *     cap is a stopping limit, not work to fill.
 *
 * A carry is the catalog's: an exercise whose `exercise_definitions.sections`
 * include `carries`. Candidate rows do not carry that column, so the ids are
 * listed here and `src/data/v4-conditioning-modality.test.ts` holds the list to
 * the committed seed — a carry added to the catalog without being added here
 * fails that test.
 *
 * Pure, React-free and Deno-importable (explicit `.ts` specifiers): the Edge
 * Functions' validator and the browser's Review swap read the same rules.
 */
import type { Enums } from '../data/database.types.ts'
import {
  LADDER_TIMING_REP_SCHEMES,
  type GenerationOutput,
  type Prescription,
  type WorkoutBlock,
} from './schemas.ts'

type SectionType = Enums<'section_type'>
export type PrescriptionModality = Enums<'prescription_modality'>

// ─────────────────────────────────────────────────────────────────────────────
// Vocabulary
// ─────────────────────────────────────────────────────────────────────────────

/** The modalities new work may prescribe. `distance` is legacy-only. */
export const NEW_WORK_MODALITIES = ['reps', 'time'] as const satisfies readonly PrescriptionModality[]

export type NewWorkModality = (typeof NEW_WORK_MODALITIES)[number]

export function isNewWorkModality(modality: PrescriptionModality): modality is NewWorkModality {
  return (NEW_WORK_MODALITIES as readonly string[]).includes(modality)
}

/**
 * The catalog's carries: every exercise whose sections include `carries`
 * (`supabase/seed/010_exercise_definitions.sql`), held to the seed by test.
 */
export const TIMED_CARRY_IDS: readonly string[] = [
  'farmers-carry',
  'overhead-carry',
  'rack-carry',
  'suitcase-carry',
]

/** True for a catalog carry, which is always prescribed in seconds. */
export function isTimedCarry(exerciseId: string): boolean {
  return TIMED_CARRY_IDS.includes(exerciseId)
}

/** The section whose blocks hold one modality for every movement. */
export const CONDITIONING_SECTION: SectionType = 'conditioning'

/** Seconds in one EMOM window. */
const SECONDS_PER_MINUTE = 60

/**
 * How many of an alternating EMOM's `minutes` fall to the movement at `index`
 * of `size`: `emom.ts` gives minute *m* to movement `(m − 1) % size`.
 */
export function alternatingTurns(minutes: number, size: number, index: number): number {
  if (size <= 0 || minutes <= index) return 0
  return Math.floor((minutes - 1 - index) / size) + 1
}

/** The distinct modalities a block's movements prescribe, in the order first met. */
export function blockModalities(
  exercises: readonly Pick<Prescription, 'modality'>[],
): PrescriptionModality[] {
  return [...new Set(exercises.map((exercise) => exercise.modality))]
}

// ─────────────────────────────────────────────────────────────────────────────
// The verdict on a composition
// ─────────────────────────────────────────────────────────────────────────────

export type ModalityRule = 'distance' | 'timed_carry' | 'one_modality' | 'scheduled_ladder'

/** One way new work broke the rules above, at the path a correction names. */
export interface ModalityViolation {
  readonly rule: ModalityRule
  /** `sections[4].blocks[0].exercises[1].modality` — the field, not the payload. */
  readonly path: string
  readonly message: string
}

const blockPath = (section: number, block: number) => `sections[${section}].blocks[${block}]`

function prescriptionViolations(
  exercise: Prescription,
  path: string,
): ModalityViolation[] {
  if (isTimedCarry(exercise.exercise_id)) {
    return exercise.modality === 'time'
      ? []
      : [{
          rule: 'timed_carry',
          path: `${path}.modality`,
          message:
            `${exercise.exercise_id} is a carry, and carries are timed: prescribe modality time in ` +
            `seconds, never ${exercise.modality}` +
            (exercise.modality === 'distance' ? ' (metres are not seconds)' : '') +
            '; for rep-based work choose another movement',
        }]
  }

  return exercise.modality === 'distance'
    ? [{
        rule: 'distance',
        path: `${path}.modality`,
        message:
          `${exercise.exercise_id}: new work is prescribed in reps or time, never distance; give it ` +
          'a reps or time target of its own (metres are not seconds) and distance_unit null',
      }]
    : []
}

/**
 * Both movements in every window, written as a plain EMOM: the first movement
 * whose ladder the minute-by-minute alternation cannot reach, or null.
 */
function alternatedLadder(
  block: WorkoutBlock,
): { index: number; rungs: number; turns: number; minutes: number } | null {
  if (block.structure_type !== 'emom') return null
  if ((block.ladder_timing ?? null) !== null) return null
  if (block.exercises.length < 2 || block.timer_seconds === null) return null

  const minutes = Math.floor(block.timer_seconds / SECONDS_PER_MINUTE)
  for (const [index, exercise] of block.exercises.entries()) {
    if (exercise.target_kind !== 'sequence') continue
    const turns = alternatingTurns(minutes, block.exercises.length, index)
    if (exercise.target_sequence.length > turns) {
      return { index, rungs: exercise.target_sequence.length, turns, minutes }
    }
  }
  return null
}

function blockViolations(
  sectionType: SectionType,
  block: WorkoutBlock,
  sectionIndex: number,
  blockIndex: number,
): ModalityViolation[] {
  const path = blockPath(sectionIndex, blockIndex)
  const violations = block.exercises.flatMap((exercise, index) =>
    prescriptionViolations(exercise, `${path}.exercises[${index}]`),
  )

  if (sectionType === CONDITIONING_SECTION) {
    const modalities = blockModalities(block.exercises)
    if (modalities.length > 1) {
      const named = block.exercises.map((exercise) => `${exercise.exercise_id} ${exercise.modality}`)
      violations.push({
        rule: 'one_modality',
        path: `${path}.exercises`,
        message:
          'a conditioning block prescribes one modality for every movement, reps or time ' +
          `(its clock or cap is separate); this block mixes ${modalities.join(', ')} ` +
          `(${named.join(', ')})`,
      })
    }
  }

  const alternated = alternatedLadder(block)
  if (alternated !== null) {
    const exercise = block.exercises[alternated.index]
    const ladder = (LADDER_TIMING_REP_SCHEMES as readonly string[]).includes(block.rep_scheme)
      ? `rep_scheme ${block.rep_scheme}`
      : 'a ladder rep_scheme'
    violations.push({
      rule: 'scheduled_ladder',
      path: `${path}.ladder_timing`,
      message:
        `the ${alternated.rungs}-rung ${exercise.exercise_id} ladder gets ${alternated.turns} of the ` +
        `${alternated.minutes} minutes an emom without ladder_timing alternates between its ` +
        `${block.exercises.length} movements; when every movement is done in each window, keep ` +
        `${ladder} and set ` +
        `ladder_timing {mode: scheduled_starts, rounds: ${alternated.rungs}, interval_seconds: ` +
        `${SECONDS_PER_MINUTE}, cap_seconds: null} with timer_seconds ` +
        `${alternated.rungs * SECONDS_PER_MINUTE} and round_rest_seconds null`,
    })
  }

  return violations
}

/**
 * Every way a composition's new work breaks REQ-009, in the order the
 * workout holds it. `sections`, when given, is the request's enabled set: a
 * section outside it is check 3's refusal, and is not read twice.
 */
export function conditioningModalityViolations(
  workout: Pick<GenerationOutput, 'sections'>,
  options: { readonly sections?: ReadonlySet<SectionType> } = {},
): ModalityViolation[] {
  return workout.sections.flatMap((section, sectionIndex) =>
    options.sections !== undefined && !options.sections.has(section.section_type)
      ? []
      : section.blocks.flatMap((block, blockIndex) =>
          blockViolations(section.section_type, block, sectionIndex, blockIndex),
        ),
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Swaps
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The one reps-or-time modality the members staying in a block prescribe, or
 * null when none stays, they disagree, or they are legacy distance — in which
 * case a replacement is held only to the rules every new prescription is.
 */
export function keptModality(
  kept: readonly Pick<Prescription, 'modality'>[],
): NewWorkModality | null {
  const modalities = blockModalities(kept)
  return modalities.length === 1 && isNewWorkModality(modalities[0]) ? modalities[0] : null
}

/**
 * A single swap's replacements against the block they join: in a conditioning
 * block, the modality the staying movements already prescribe. A unit swap
 * replaces every member, so `conditioningModalityViolations` already holds its
 * block to one modality.
 */
export function swapModalityViolations(
  replacements: readonly Pick<Prescription, 'exercise_id' | 'modality'>[],
  context: {
    readonly sectionType: SectionType
    readonly kept: readonly Pick<Prescription, 'modality'>[]
    /** Where the replacement block sits in the returned workout. */
    readonly path: string
  },
): ModalityViolation[] {
  if (context.sectionType !== CONDITIONING_SECTION) return []
  const modality = keptModality(context.kept)
  if (modality === null) return []

  return replacements.flatMap((exercise, index) =>
    exercise.modality === modality
      ? []
      : [{
          rule: 'one_modality' as const,
          path: `${context.path}.exercises[${index}].modality`,
          message:
            `the movements staying in this conditioning block prescribe ${modality}; the ` +
            `replacement ${exercise.exercise_id} must prescribe ${modality} too, not ` +
            `${exercise.modality}` +
            (modality === 'reps' && isTimedCarry(exercise.exercise_id)
              ? ' (a carry is timed, so choose another movement)'
              : ''),
        }],
  )
}

/**
 * Whether a movement can take over a slot's prescription as it stands — which
 * is what Review's swap does: only the movement and its equipment change.
 *
 * A carry takes only a timed slot, never reps. A legacy distance slot takes no
 * replacement at all: the replacement would be new work prescribed in distance,
 * and its metres cannot become seconds.
 */
export function takesPrescription(modality: PrescriptionModality, exerciseId: string): boolean {
  if (!isNewWorkModality(modality)) return false
  return modality === 'time' || !isTimedCarry(exerciseId)
}
