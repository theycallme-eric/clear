/**
 * V4 TASK-018 (REQ-018, JOURNEY-011) — the old and new sessions the History,
 * favorite and repeat proofs read, shared by `src/state/v4-history-repeat.test.ts`
 * and the route proof `e2e/v4/task-018-history.spec.ts`. Non-personal,
 * synthetic workouts only.
 *
 *   * **The legacy session** (contract 4.2.0, before V4): a structured Warm-up,
 *     the dumbbell RDL anchor at one prescribed weight (`absolute` 60 — the
 *     legacy single-weight prescription), the row/press superset, a 10-minute
 *     conditioning AMRAP holding a **500 m rowing-machine piece** (legacy
 *     distance) with burpees, scored at 5 rounds, and the Cooldown. Its sets are logged the legacy way: the RDL with
 *     a numeric RPE, the row in metres.
 *   * **The V4 session** (contract 4.3.0): generated for the V4 reader by the
 *     offline generation test double, so Warm-up and Cooldown are saved guides;
 *     the three point row accepted at its prepared 25 lb per hand (TASK-014's
 *     provenance); the db thruster carrying the reviewed 20–25 lb per hand range
 *     (TASK-015, placed where a supported composition would carry it). Its sets
 *     carry categorical Effort and single actual weights, one outside the range.
 *
 * `legacyChangedConditioning` is the conditioning section regenerated on Review
 * for a reps-or-time version of the legacy favorite: the explicit compatible
 * changed version (TASK-016's section regeneration, recorded reply).
 */
import type { LoadOverrides } from '../state/load-suggestions'
import {
  GENERATION_V4_ACCEPT,
  sessionAcceptanceSchema,
  type GenerationOutput,
  type Prescription,
  type SessionAcceptance,
  type TrainingContextRow,
  type WorkoutSection,
} from '../state/schemas'
import { acceptTargets, preparedTargets } from '../state/v4-accepted-target'
import {
  completion,
  createCompositionLane,
} from './generation-reliability/composition-lane'
import {
  GUIDE_LANE,
  accessories,
  anchor,
  conditioning,
  cooldown,
  guideRequest,
  warmup,
} from './v4-guide-fixtures'
import { RANGE, rangeWorkout, withThrusterRange } from './v4-range-fixtures'
import { ROW, rowDecision, rowPayload, targetContextRow } from './v4-target-fixtures'

export const HISTORY_MINUTES = 45
export const LEGACY_TITLE = 'V4 TASK-018 legacy row session'
export const V4_TITLE = 'V4 TASK-018 guided session'

/** The legacy distance movement: a rowing machine, 500 m. */
export const ROWER = { exerciseId: 'rowing-machine', equipment: 'rowing_machine', name: 'rowing machine', metres: 500 } as const

/** The legacy single prescribed weight on the anchor. */
export const LEGACY_ANCHOR_WEIGHT = 60

/** Sections of both sessions: the same five places. */
export const ANCHOR_INDEX = 1
export const ACCESSORY_INDEX = 2
export const CONDITIONING_INDEX = 3

const rower: Prescription = {
  exercise_id: ROWER.exerciseId,
  equipment: ROWER.equipment,
  session_function: 'conditioning',
  anchor_relationship: 'complementary',
  modality: 'distance',
  sets: null,
  target_kind: 'fixed',
  target_value: ROWER.metres,
  target_min: null,
  target_max: null,
  target_sequence: null,
  per_side: false,
  distance_unit: 'm',
  rest_seconds: null,
  tempo: null,
  load_type: 'none',
  load_value: null,
  is_interval_exercise: false,
}

const burpees: Prescription = {
  ...rower,
  exercise_id: 'burpees',
  equipment: 'bodyweight',
  modality: 'reps',
  target_value: 10,
  distance_unit: null,
  load_type: 'bodyweight',
}

/** The legacy conditioning piece: a 10-minute AMRAP of a 500 m row and 10 burpees. */
export function legacyConditioning(): WorkoutSection {
  return {
    section_type: 'conditioning',
    section_title: 'Engine',
    section_notes: null,
    blocks: [{
      structure_type: 'amrap', rounds: null, timer_type: 'countdown', timer_seconds: LEGACY_AMRAP_SECONDS,
      round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
      exercises: [rower, burpees],
    }],
  }
}

/** The AMRAP's clock, and the rounds the legacy session scored. */
export const LEGACY_AMRAP_SECONDS = 600
export const LEGACY_AMRAP_ROUNDS = 5

/** The anchor at one prescribed weight, as legacy compositions stated it. */
function singleWeightAnchor(): WorkoutSection {
  const section = anchor()
  return {
    ...section,
    blocks: section.blocks.map((block) => ({
      ...block,
      exercises: block.exercises.map((exercise) => ({
        ...exercise, load_type: 'absolute' as const, load_value: LEGACY_ANCHOR_WEIGHT,
      })),
    })),
  }
}

export function legacyWorkout(): GenerationOutput {
  return {
    title: LEGACY_TITLE,
    overview: null,
    sections: [warmup(), singleWeightAnchor(), accessories(), legacyConditioning(), cooldown()],
    estimated_duration_mins: HISTORY_MINUTES,
  }
}

/** The legacy session's acceptance, as a 4.2.0 client accepted it. */
export function legacyAcceptance(place: string, date: string): SessionAcceptance {
  return sessionAcceptanceSchema.parse({
    date,
    location_id: place,
    session_focus: 'full_body',
    goal_preset: 'balanced',
    requested_duration_mins: HISTORY_MINUTES,
    effective_duration_target_mins: HISTORY_MINUTES,
    computed_duration_mins: HISTORY_MINUTES,
    requested_intensity: 6,
    effective_intensity: 6,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.3.0',
    contract_version: '4.2.0',
    is_deload: false,
    workout: legacyWorkout(),
  }) as SessionAcceptance
}

/** The conditioning section regenerated on Review: reps-or-time work, as V4 composes it. */
export function legacyChangedConditioning(): WorkoutSection {
  return conditioning()
}

/** The three point row's stored record: a ready `hold` of `value` lb per hand. */
export function rowRecord(owner: string, value = 25, overrides: Partial<TrainingContextRow> = {}): TrainingContextRow {
  const decision = rowDecision(value === 25 ? 'hold' : 'increase', value)
  return targetContextRow(owner, {
    payload: rowPayload({
      decision,
      increase_valid_through: value === 25 ? null : '2099-12-31',
    }),
    ...overrides,
  })
}

/**
 * The V4 session's acceptance: generated for the 4.3.0 reader through the
 * shipped pipeline (guides), the thruster's range placed, and the row's
 * prepared 25 lb per hand accepted as Review accepts it.
 */
export async function v4Acceptance(place: string, date: string, owner: string): Promise<SessionAcceptance> {
  const workout = { ...rangeWorkout(), title: V4_TITLE }
  const lane = createCompositionLane(GUIDE_LANE, [completion(workout)])
  const answer = await lane.generate(guideRequest(HISTORY_MINUTES, { date }), undefined, GENERATION_V4_ACCEPT)
  if (answer.status !== 200) throw new Error(`the V4 history composition was refused (${answer.status})`)
  const generated = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance
  const ranged = withThrusterRange({ ...generated, location_id: place }, RANGE)
  const targets = preparedTargets({ acceptance: ranged, contexts: [rowRecord(owner)], weightUnit: 'lb' })
  return sessionAcceptanceSchema.parse(acceptTargets(ranged, targets, new Map() as LoadOverrides)) as SessionAcceptance
}

/** The row's prescription in an acceptance. */
export function rowPrescription(acceptance: SessionAcceptance): Prescription {
  const found = acceptance.workout.sections
    .flatMap((section) => section.blocks.flatMap((block) => block.exercises))
    .find((exercise) => exercise.exercise_id === ROW.exerciseId)
  if (found === undefined) throw new Error('the row is not in this composition')
  return found
}
