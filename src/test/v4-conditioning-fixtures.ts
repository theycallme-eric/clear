/**
 * V4 TASK-010 (REQ-009) — the conditioning compositions the focused proofs
 * play through the offline generation test double (`composition-lane.ts`):
 * the shipped `generate-workout` pipeline with recorded model replies, the
 * committed seed's candidates and the transcribed `persist_session`.
 *
 * Shared by `src/data/v4-conditioning-modality.test.ts` and the route proof
 * `e2e/v4/task-010-modality.spec.ts`, so the workout Review and Workout show is
 * the one the validator accepted. Every id and equipment value is one the seed
 * offers a Home-tier, full-body Balanced request in that section.
 */
import { EQUIPMENT_BY_TIER, SECTIONS_BY_GOAL } from '../state/onboarding'
import type { GenerationOutput, GenerationRequest, Prescription, WorkoutBlock } from '../state/schemas'
import { LANE_LOCATION_ID, type LaneConfiguration } from './generation-reliability/composition-lane'

/** A Home gym: dumbbells and kettlebells, so the carry is a candidate. */
export const MODALITY_LANE: LaneConfiguration = {
  enabledSections: [...SECTIONS_BY_GOAL.balanced],
  equipment: EQUIPMENT_BY_TIER.home,
}

export const MODALITY_REQUEST_ID = 'req_task010_modality'
export const MODALITY_TITLE = 'V4 TASK-010 conditioning'

export function modalityRequest(overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return {
    request_id: MODALITY_REQUEST_ID,
    goal: 'balanced',
    date: '2026-12-07',
    focus: 'full_body',
    requested_intensity: 7,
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

/** The carry's timed target, in seconds. */
export const CARRY_SECONDS = 40

/**
 * The owner's Alchemy illustration (BRIEF §3.2): a short minute-start ladder
 * moving from one burpee and five push-ups toward five burpees and one push-up.
 * Fifteen reps of each — a short ladder, sized to its own clock.
 */
export const ALCHEMY_BURPEES = [1, 2, 3, 4, 5] as const
export const ALCHEMY_PUSH_UPS = [5, 4, 3, 2, 1] as const

/** A timed circuit: every movement in seconds, the carry included. */
export function timedCircuit(): WorkoutBlock {
  return {
    structure_type: 'circuit',
    rounds: 3,
    timer_type: 'none',
    timer_seconds: null,
    round_rest_seconds: 60,
    rep_scheme: 'fixed',
    block_notes: null,
    exercises: [
      fixed('farmers-carry', 'time', CARRY_SECONDS, { equipment: 'dumbbells', load_type: 'none' }),
      fixed('mountain-climbers', 'time', 30),
      fixed('jump-rope', 'time', 40),
    ],
  }
}

/** Both movements in every minute, on the supported scheduled representation. */
export function scheduledLadder(): WorkoutBlock {
  return {
    structure_type: 'emom',
    rounds: null,
    timer_type: 'interval',
    timer_seconds: ALCHEMY_BURPEES.length * 60,
    round_rest_seconds: null,
    rep_scheme: 'inverse',
    block_notes: null,
    exercises: [sequence('burpees', ALCHEMY_BURPEES), sequence('push-ups', ALCHEMY_PUSH_UPS)],
    ladder_timing: {
      mode: 'scheduled_starts',
      rounds: ALCHEMY_BURPEES.length,
      interval_seconds: 60,
      cap_seconds: null,
    },
  }
}

/** The same ladder written as a plain EMOM, which alternates its movements by minute. */
export function alternatedLadder(): WorkoutBlock {
  const { ladder_timing: _timing, ...block } = scheduledLadder()
  void _timing
  return { ...block, timer_type: 'per_minute' }
}

/** A conditioning circuit mixing a metred carry, reps and seconds. */
export function mixedCircuit(): WorkoutBlock {
  return {
    ...timedCircuit(),
    exercises: [
      fixed('farmers-carry', 'distance', 40, {
        equipment: 'dumbbells', load_type: 'none', distance_unit: 'm',
      }),
      fixed('burpees', 'reps', 10),
      fixed('mountain-climbers', 'time', 30),
    ],
  }
}

/** The protected work around the conditioning: preparation, anchor, accessories, cooldown. */
function workout(conditioning: readonly WorkoutBlock[]): GenerationOutput {
  return {
    title: MODALITY_TITLE,
    overview: null,
    sections: [
      {
        section_type: 'warmup',
        section_title: 'Warm-up',
        section_notes: null,
        blocks: [{
          structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
          round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
          exercises: [
            fixed('cat-cow', 'reps', 8, { session_function: 'prep', sets: 1 }),
            fixed('leg-swings', 'reps', 10, { session_function: 'prep', sets: 1, per_side: true }),
          ],
        }],
      },
      {
        section_type: 'primary_lift',
        section_title: 'Anchor',
        section_notes: null,
        blocks: [{
          structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
          round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
          exercises: [
            fixed('rdl', 'reps', 5, {
              equipment: 'dumbbells', session_function: 'primary', anchor_relationship: 'direct',
              sets: 3, rest_seconds: 150, load_type: 'rir', load_value: 2,
            }),
          ],
        }],
      },
      {
        section_type: 'accessory',
        section_title: 'Accessories',
        section_notes: null,
        blocks: [{
          structure_type: 'superset', rounds: 3, timer_type: 'none', timer_seconds: null,
          round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
          exercises: [
            fixed('three-point-row', 'reps', 10, {
              equipment: 'dumbbells', session_function: 'accessory', load_type: 'rir', load_value: 2,
            }),
            fixed('db-incline-press', 'reps', 10, {
              equipment: 'dumbbells', session_function: 'accessory', load_type: 'rir', load_value: 2,
            }),
          ],
        }],
      },
      {
        section_type: 'conditioning',
        section_title: 'Conditioning',
        section_notes: null,
        blocks: [...conditioning],
      },
      {
        section_type: 'cooldown',
        section_title: 'Cooldown',
        section_notes: null,
        blocks: [{
          structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
          round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
          exercises: [
            fixed('pigeon-stretch', 'time', 60, { session_function: 'recovery', sets: 1, per_side: true }),
            fixed('childs-pose', 'time', 60, { session_function: 'recovery', sets: 1 }),
          ],
        }],
      },
    ],
    estimated_duration_mins: 45,
  }
}

/** Accepted: a timed circuit with the carry, then the scheduled Alchemy ladder. */
export function conditioningWorkout(): GenerationOutput {
  return workout([timedCircuit(), scheduledLadder()])
}

/** Refused: a metred carry in a mixed-modality block, and the ladder as a plain EMOM. */
export function mixedModalityWorkout(): GenerationOutput {
  return workout([mixedCircuit(), alternatedLadder()])
}
