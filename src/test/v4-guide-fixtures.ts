/**
 * V4 TASK-016 (REQ-016, REQ-008) — the compositions the guide and Review
 * composition proofs play through the offline generation test double
 * (`composition-lane.ts`): the shipped `generate-workout` and
 * `generate-section` pipelines with recorded model replies over the committed
 * seed's candidates. No model is called and nothing is metered.
 *
 * Shared by `src/state/v4-preparation-guide.test.ts`,
 * `src/data/v4-section-regeneration.test.ts` and the route proofs
 * `e2e/v4/task-016-guides.spec.ts` and `e2e/v4/task-009-composition.spec.ts`.
 *
 * One Home-gym, Full-body Balanced athlete:
 *
 *   * `ordinaryWorkout` (45 min): Warm-up (cat-cow, leg swings), the anchor
 *     (dumbbell RDL about 3×5, 150 s rest), the first accessory grouping (a
 *     row/press superset), a substantive conditioning circuit and the Cooldown.
 *     No standalone core and no second accessory grouping: neither earned time.
 *   * `shortOverrunWorkout` / `shortWorkout` (25 min): the model first squeezes
 *     a conditioning piece and core in past the honest budget, which the
 *     existing duration check refuses; the corrected composition keeps the
 *     Warm-up, the anchor and its rest and the first accessory grouping and
 *     omits conditioning rather than adding a token finisher.
 *   * `regeneratedAccessories`: the accessory section, regenerated on Review —
 *     another row/press pairing, its role kept.
 *   * `oversizedConditioning`: a conditioning replacement that would push the
 *     whole session past its limit — the recovery path.
 */
import { EQUIPMENT_BY_TIER, SECTIONS_BY_GOAL } from '../state/onboarding'
import type {
  GenerationOutput,
  GenerationRequest,
  Prescription,
  WorkoutBlock,
  WorkoutSection,
} from '../state/schemas'
import { LANE_LOCATION_ID, type LaneConfiguration } from './generation-reliability/composition-lane'

/** A Home gym: dumbbells and kettlebells, the Balanced program's pools. */
export const GUIDE_LANE: LaneConfiguration = {
  enabledSections: [...SECTIONS_BY_GOAL.balanced],
  equipment: EQUIPMENT_BY_TIER.home,
}

export const GUIDE_TITLE = 'V4 TASK-016 Balanced full body'
export const GUIDE_DATE = '2026-12-07'
export const ORDINARY_MINUTES = 45
export const SHORT_MINUTES = 25

export function guideRequest(minutes: number, overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return {
    request_id: `req_task016_m${minutes}`,
    goal: 'balanced',
    date: GUIDE_DATE,
    focus: 'full_body',
    requested_intensity: 5,
    requested_duration_mins: minutes,
    location_id: LANE_LOCATION_ID,
    notes: null,
    deload: false,
    ...overrides,
  }
}

const base = {
  anchor_relationship: 'complementary',
  per_side: false,
  distance_unit: null,
  rest_seconds: null,
  tempo: null,
  load_type: 'bodyweight',
  load_value: null,
  is_interval_exercise: false,
} as const

function fixed(
  exerciseId: string,
  modality: Prescription['modality'],
  value: number,
  overrides: Partial<Prescription> = {},
): Prescription {
  return {
    ...base,
    exercise_id: exerciseId,
    equipment: 'bodyweight',
    session_function: 'conditioning',
    modality,
    sets: null,
    target_kind: 'fixed',
    target_value: value,
    target_min: null,
    target_max: null,
    target_sequence: null,
    ...overrides,
  } as Prescription
}

const standard = {
  structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
  round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
} as const

/** Relevant concise preparation: two mobility/heat movements from the warm-up pool. */
export function warmup(): WorkoutSection {
  return {
    section_type: 'warmup',
    section_title: 'Prepare to hinge',
    section_notes: 'A paragraph the guide never shows.',
    blocks: [{
      ...standard,
      exercises: [
        fixed('cat-cow', 'reps', 8, { session_function: 'prep', sets: 1 }),
        fixed('leg-swings', 'reps', 10, { session_function: 'prep', sets: 1, per_side: true }),
      ],
    }],
  }
}

/** The anchor about 3×5 with its 150 s rest. */
export function anchor(): WorkoutSection {
  return {
    section_type: 'primary_lift',
    section_title: 'Anchor',
    section_notes: null,
    blocks: [{
      ...standard,
      exercises: [
        fixed('rdl', 'reps', 5, {
          equipment: 'dumbbells', session_function: 'primary', anchor_relationship: 'direct',
          sets: 3, rest_seconds: 150, load_type: 'rir', load_value: 3,
        }),
      ],
    }],
  }
}

function superset(first: string, second: string): WorkoutBlock {
  return {
    structure_type: 'superset', rounds: 3, timer_type: 'none', timer_seconds: null,
    round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
    exercises: [
      fixed(first, 'reps', 10, {
        equipment: 'dumbbells', session_function: 'accessory', rest_seconds: 0, load_type: 'rir', load_value: 2,
      }),
      fixed(second, 'reps', 10, {
        equipment: 'dumbbells', session_function: 'accessory', rest_seconds: 0, load_type: 'rir', load_value: 2,
      }),
    ],
  }
}

/** The first useful accessory grouping: a row/press superset, 3 rounds of 10. */
export function accessories(): WorkoutSection {
  return {
    section_type: 'accessory',
    section_title: 'Accessories',
    section_notes: null,
    blocks: [superset('three-point-row', 'db-incline-press')],
  }
}

/** The accessory section regenerated on Review: its role kept, other movements. */
export function regeneratedAccessories(): WorkoutSection {
  return {
    section_type: 'accessory',
    section_title: 'Accessories',
    section_notes: null,
    blocks: [superset('goblet-reverse-lunges', 'arnold-press')],
  }
}

/** A substantive conditioning piece: a timed three-movement circuit, 3 rounds. */
export function conditioning(rounds = 3): WorkoutSection {
  return {
    section_type: 'conditioning',
    section_title: 'Conditioning',
    section_notes: null,
    blocks: [{
      structure_type: 'circuit', rounds, timer_type: 'none', timer_seconds: null,
      round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
      exercises: [
        fixed('farmers-carry', 'time', 40, { equipment: 'dumbbells', load_type: 'none' }),
        fixed('mountain-climbers', 'time', 40),
        fixed('jump-rope', 'time', 40),
      ],
    }],
  }
}

/** A conditioning replacement far past the session's budget: the recovery path. */
export function oversizedConditioning(): WorkoutSection {
  return conditioning(16)
}

/** Standalone core: the lowest priority, here only where the model overreaches. */
export function core(): WorkoutSection {
  return {
    section_type: 'core',
    section_title: 'Core',
    section_notes: null,
    blocks: [{
      ...standard,
      exercises: [fixed('dead-bugs', 'reps', 10, { session_function: 'accessory', sets: 3, per_side: true, rest_seconds: 45 })],
    }],
  }
}

export function cooldown(): WorkoutSection {
  return {
    section_type: 'cooldown',
    section_title: 'Unwind',
    section_notes: null,
    blocks: [{
      ...standard,
      exercises: [
        fixed('pigeon-stretch', 'time', 60, { session_function: 'recovery', sets: 1, per_side: true }),
        fixed('childs-pose', 'time', 60, { session_function: 'recovery', sets: 1 }),
      ],
    }],
  }
}

function workout(sections: readonly WorkoutSection[], estimate: number): GenerationOutput {
  return { title: GUIDE_TITLE, overview: null, sections: [...sections], estimated_duration_mins: estimate }
}

/** The ordinary 45-minute Balanced composition. */
export function ordinaryWorkout(): GenerationOutput {
  return workout([warmup(), anchor(), accessories(), conditioning(), cooldown()], ORDINARY_MINUTES)
}

/** A shorter request answered first with extras squeezed past the honest budget. */
export function shortOverrunWorkout(): GenerationOutput {
  return workout([warmup(), anchor(), accessories(), conditioning(5), core(), cooldown()], SHORT_MINUTES)
}

/** The corrected shorter session: extras and conditioning dropped, protected work kept. */
export function shortWorkout(): GenerationOutput {
  return workout([warmup(), anchor(), accessories(), cooldown()], SHORT_MINUTES)
}

/** A model reply holding one regenerated section, as `generate-section` expects. */
export function sectionReply(section: WorkoutSection): GenerationOutput {
  return workout([section], 10)
}
