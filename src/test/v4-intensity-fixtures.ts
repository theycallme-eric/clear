/**
 * V4 TASK-007 (REQ-007) — the compositions the Intensity-separation proofs play
 * through the offline generation test double (`composition-lane.ts`): the
 * shipped `generate-workout` pipeline with recorded model replies, the
 * committed seed's candidates and the transcribed `persist_session`.
 *
 * Shared by `src/data/v4-intensity-separation.test.ts` and the route proof
 * `e2e/v4/task-007-intensity.spec.ts`. One Home-gym, Full-body, 45-minute
 * Balanced composition whose lifting — Warm-up, the anchor, the accessory
 * superset and the Cooldown — is identical in every variant. Only the
 * conditioning differs:
 *
 *   * `lowerDemandWorkout` (Intensity 3): a timed circuit (carry, mountain
 *     climbers, jump rope; 40 s each, 60 s between rounds) and the Alchemy
 *     ladder 1→5 burpees / 5→1 push-ups on a five-minute schedule;
 *   * `higherDemandWorkout` (Intensity 9): the same circuit clock with a
 *     kettlebell swing in place of the mountain climbers (movement mix), and the
 *     same five-minute schedule at 3→7 / 7→3 (more work per unit time) — the
 *     same conditioning time, higher demand;
 *   * `omittedConditioningWorkout`: the conditioning pool was offered, and the
 *     composition omitted it.
 *
 * The anchor and the first accessory carry `prior_session` (the model states
 * no RIR), so a load suggestion for them is inverted at whatever RIR code
 * supplies — the case intensity used to reach. The second accessory states
 * `rir 2`, which is honoured as it stands.
 */
import { EQUIPMENT_BY_TIER, SECTIONS_BY_GOAL } from '../state/onboarding'
import type {
  AnchorEvidenceRow,
  GenerationOutput,
  GenerationRequest,
  LoadAnchorRow,
  Prescription,
  TrainingContextRow,
  WorkoutBlock,
  WorkoutSection,
} from '../state/schemas'
import { ADVISORY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { LANE_LOCATION_ID, LANE_USER_ID, type LaneConfiguration } from './generation-reliability/composition-lane'
import { rowPayload, targetContextRow } from './v4-target-fixtures'

/** A Home gym: dumbbells and kettlebells, the Balanced program's pools. */
export const INTENSITY_LANE: LaneConfiguration = {
  enabledSections: [...SECTIONS_BY_GOAL.balanced],
  equipment: EQUIPMENT_BY_TIER.home,
}

export const INTENSITY_TITLE = 'V4 TASK-007 Balanced full body'
export const LOWER_INTENSITY = 3
export const HIGHER_INTENSITY = 9
export const INTENSITY_DATE = '2026-12-07'

export function intensityRequest(
  requestedIntensity: number,
  overrides: Partial<GenerationRequest> = {},
): GenerationRequest {
  return {
    request_id: `req_task007_i${requestedIntensity}`,
    goal: 'balanced',
    date: INTENSITY_DATE,
    focus: 'full_body',
    requested_intensity: requestedIntensity,
    requested_duration_mins: 45,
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

function sequence(exerciseId: string, rungs: readonly number[]): Prescription {
  return {
    ...base,
    exercise_id: exerciseId,
    equipment: 'bodyweight',
    session_function: 'conditioning',
    modality: 'reps',
    sets: null,
    target_kind: 'sequence',
    target_value: null,
    target_min: null,
    target_max: null,
    target_sequence: [...rungs],
  } as Prescription
}

const standard = {
  structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
  round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
} as const

/** Preparation and the protected lifting, identical in every variant. */
function warmup(): WorkoutSection {
  return {
    section_type: 'warmup',
    section_title: 'Warm-up',
    section_notes: null,
    blocks: [{
      ...standard,
      exercises: [
        fixed('cat-cow', 'reps', 8, { session_function: 'prep', sets: 1 }),
        fixed('leg-swings', 'reps', 10, { session_function: 'prep', sets: 1, per_side: true }),
      ],
    }],
  }
}

/** The anchor about 3×5 with 150 s rest; the load is the code's to fill. */
function anchor(): WorkoutSection {
  return {
    section_type: 'primary_lift',
    section_title: 'Anchor',
    section_notes: null,
    blocks: [{
      ...standard,
      exercises: [
        fixed('rdl', 'reps', 5, {
          equipment: 'dumbbells', session_function: 'primary', anchor_relationship: 'direct',
          sets: 3, rest_seconds: 150, load_type: 'prior_session', load_value: null,
        }),
      ],
    }],
  }
}

/** The first accessory grouping, 3 rounds of 10 with 60 s between rounds. */
function accessories(): WorkoutSection {
  return {
    section_type: 'accessory',
    section_title: 'Accessories',
    section_notes: null,
    blocks: [{
      structure_type: 'superset', rounds: 3, timer_type: 'none', timer_seconds: null,
      round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
      exercises: [
        fixed('three-point-row', 'reps', 10, {
          equipment: 'dumbbells', session_function: 'accessory', rest_seconds: 0,
          load_type: 'prior_session', load_value: null,
        }),
        fixed('db-incline-press', 'reps', 10, {
          equipment: 'dumbbells', session_function: 'accessory', rest_seconds: 0,
          load_type: 'rir', load_value: 2,
        }),
      ],
    }],
  }
}

function cooldown(): WorkoutSection {
  return {
    section_type: 'cooldown',
    section_title: 'Cooldown',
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

/** The lifting sections, by type: everything a variant shares. */
export const LIFTING_SECTION_TYPES = ['warmup', 'primary_lift', 'accessory', 'cooldown'] as const

/** A timed circuit: three movements of 40 s, 60 s between rounds, at any demand. */
function circuit(second: Prescription): WorkoutBlock {
  return {
    structure_type: 'circuit',
    rounds: 3,
    timer_type: 'none',
    timer_seconds: null,
    round_rest_seconds: CIRCUIT_ROUND_REST,
    rep_scheme: 'fixed',
    block_notes: null,
    exercises: [
      fixed('farmers-carry', 'time', CIRCUIT_WORK, { equipment: 'dumbbells', load_type: 'none' }),
      second,
      fixed('jump-rope', 'time', CIRCUIT_WORK),
    ],
  }
}

export const CIRCUIT_WORK = 40
export const CIRCUIT_ROUND_REST = 60

/** A five-minute minute-start ladder with both movements in every window. */
function ladder(burpees: readonly number[], pushUps: readonly number[]): WorkoutBlock {
  return {
    structure_type: 'emom',
    rounds: null,
    timer_type: 'interval',
    timer_seconds: burpees.length * 60,
    round_rest_seconds: null,
    rep_scheme: 'inverse',
    block_notes: null,
    exercises: [sequence('burpees', burpees), sequence('push-ups', pushUps)],
    ladder_timing: { mode: 'scheduled_starts', rounds: burpees.length, interval_seconds: 60, cap_seconds: null },
  }
}

export const LOWER_DEMAND = {
  circuitMovement: 'mountain-climbers', burpees: [1, 2, 3, 4, 5], pushUps: [5, 4, 3, 2, 1],
} as const
export const HIGHER_DEMAND = {
  circuitMovement: 'swing', burpees: [3, 4, 5, 6, 7], pushUps: [7, 6, 5, 4, 3],
} as const

function conditioning(demand: typeof LOWER_DEMAND | typeof HIGHER_DEMAND): WorkoutSection {
  const second = demand.circuitMovement === 'swing'
    ? fixed('swing', 'time', CIRCUIT_WORK, { equipment: 'kettlebells', load_type: 'none' })
    : fixed('mountain-climbers', 'time', CIRCUIT_WORK)
  return {
    section_type: 'conditioning',
    section_title: 'Conditioning',
    section_notes: null,
    blocks: [circuit(second), ladder(demand.burpees, demand.pushUps)],
  }
}

function workout(conditioningSection: WorkoutSection | null): GenerationOutput {
  return {
    title: INTENSITY_TITLE,
    overview: null,
    sections: [
      warmup(),
      anchor(),
      accessories(),
      ...(conditioningSection === null ? [] : [conditioningSection]),
      cooldown(),
    ],
    estimated_duration_mins: 45,
  }
}

/** Intensity 3: lower conditioning demand, the same lifting. */
export function lowerDemandWorkout(): GenerationOutput {
  return workout(conditioning(LOWER_DEMAND))
}

/** Intensity 9: higher conditioning demand in the same conditioning time, the same lifting. */
export function higherDemandWorkout(): GenerationOutput {
  return workout(conditioning(HIGHER_DEMAND))
}

/** Conditioning eligible and offered, omitted from the final composition. */
export function omittedConditioningWorkout(): GenerationOutput {
  return workout(null)
}

// ─────────────────────────────────────────────────────────────────────────────
// The athlete's anchors, for Review's load suggestions
// ─────────────────────────────────────────────────────────────────────────────

const LAST_SESSION_ID = '00000000-0000-4000-8000-0000000007e1'
const LAST_SESSION_DATE = '2026-12-03'

/** One anchor per dumbbell lift the lifting holds, in pounds. */
export function intensityAnchors(): LoadAnchorRow[] {
  return [
    ['rdl', 50],
    ['three-point-row', 40],
    ['db-incline-press', 35],
  ].map(([exerciseId, value]) => ({
    user_id: LANE_USER_ID,
    exercise_id: exerciseId as string,
    equipment_used: 'dumbbells',
    anchor_value: value as number,
    unit: 'lb' as const,
    confidence: 'high' as const,
    session_count: 4,
    last_session_date: LAST_SESSION_DATE,
    updated_at: `${LAST_SESSION_DATE}T18:00:00.000Z`,
  }))
}

/** The working sets each anchor was read from: on target, RPE 7.5. */
export function intensityEvidence(): AnchorEvidenceRow[] {
  return [
    ['rdl', 45, 5],
    ['three-point-row', 35, 10],
    ['db-incline-press', 30, 10],
  ].flatMap(([exerciseId, weight, reps]) =>
    [1, 2, 3].map((setNumber) => ({
      session_id: LAST_SESSION_ID,
      session_date: LAST_SESSION_DATE,
      logged_at: `${LAST_SESSION_DATE}T17:0${setNumber}:00.000Z`,
      exercise_id: exerciseId as string,
      equipment_used: 'dumbbells',
      set_number: setNumber,
      actual_reps: reps as number,
      prescribed_reps: reps as number,
      weight: weight as number,
      weight_unit: 'lb' as const,
      rpe: 7.5,
    })),
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// The athlete's prepared records, for Review's suggested targets (V4 TASK-014)
// ─────────────────────────────────────────────────────────────────────────────

/** Each lift's comparable context: its section, block format and rep band. */
const LIFT_CONTEXTS = {
  rdl: { section: 'primary_lift', format: 'standard', band: 'fixed:5', value: 50 },
  'three-point-row': { section: 'accessory', format: 'superset', band: 'fixed:10', value: 40 },
  'db-incline-press': { section: 'accessory', format: 'superset', band: 'fixed:10', value: 35 },
} as const

export type IntensityLift = keyof typeof LIFT_CONTEXTS

/**
 * The stored prepared movement records Review reads since V4 TASK-014 (in
 * place of the anchors above): for each named lift, a ready hold of the load
 * its anchor stood for, per hand, in pounds. A lift left out has no record, so
 * its row keeps the composed guidance.
 */
export function intensityContexts(
  lifts: readonly IntensityLift[] = ['rdl', 'three-point-row', 'db-incline-press'],
): TrainingContextRow[] {
  return lifts.map((exerciseId) => {
    const { section, format, band, value } = LIFT_CONTEXTS[exerciseId]
    const contextKey = ['movement', exerciseId, 'dumbbells', section, format, 'lb', band].join('|')
    const load = { value, unit: 'lb' as const, per_hand: true }
    return targetContextRow(LANE_USER_ID, {
      context_key: contextKey,
      exercise_id: exerciseId,
      equipment_used: 'dumbbells',
      payload: rowPayload({
        structure_type: format,
        reference: { load, reps: null, date: LAST_SESSION_DATE },
        decision: {
          rule_version: ADVISORY_POLICY_VERSION, kind: 'hold', suggested: load,
          evidence: { context_key: contextKey, source_revision: 1, digest: null },
        },
      }),
    })
  })
}
