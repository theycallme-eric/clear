/**
 * V4 TASK-015 (REQ-015, UI-D04) — the composition, the range and the stored
 * prepared records the conditioning-range proofs use, shared by
 * `src/state/v4-load-range.test.ts` and the route proof
 * `e2e/v4/task-015-ranges.spec.ts`.
 *
 * TASK-014's Home-gym, Full-body Balanced composition, with its conditioning
 * section a three-round circuit of the gallery's kind (UI-D04's "Thruster
 * 8 reps · 20–25 lb per hand"):
 *
 *   * **DB thruster**, dumbbells, 8 reps a round — the loaded conditioning
 *     movement a reviewed range could guide;
 *   * **Burpees**, bodyweight, 10 reps a round — the body is the load, so no
 *     numeric range ever applies.
 *
 * `RANGE` is a reviewed source's range as TASK-002's `load_range` stores it,
 * under a test-only source version. No production producer emits one: the
 * range rule (`LOAD_RANGE_RULE`) ships switched off. The proofs place it where
 * a source-supported composition would carry it, to prove the readers,
 * validation, persistence and display that ship.
 */
import { randomUUID } from 'node:crypto'

import type {
  GenerationOutput,
  LoadRange,
  MovementContextPayload,
  Prescription,
  TrainingContextRow,
  WorkoutSection,
} from '../state/schemas'
import { ADVISORY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { anchor, cooldown, warmup } from './v4-guide-fixtures'
import { TARGETS_MINUTES, targetAccessories } from './v4-target-fixtures'

export const RANGES_TITLE = 'V4 TASK-015 Balanced full body'
export const RANGES_MINUTES = TARGETS_MINUTES

/** Sections of `rangeWorkout()`: the same order as TASK-014's composition. */
export const CONDITIONING_INDEX = 3
export const ACCESSORY_INDEX = 2

/** The source version the test-only reviewed rule names. Never a production version. */
export const RANGE_SOURCE_VERSION = 'test-reviewed-range.1'

/** The loaded conditioning movement. */
export const THRUSTER = { exerciseId: 'db-thruster', equipment: 'dumbbells', name: 'db thruster' } as const

/** The bodyweight conditioning movement. */
export const BURPEES = { exerciseId: 'burpees', equipment: 'bodyweight', name: 'burpees' } as const

/** UI-D04's supported conditioning guidance: 20–25 lb per hand. */
export const RANGE: LoadRange = {
  version: 1,
  lower: 20,
  upper: 25,
  unit: 'lb',
  per_hand: true,
  source_version: RANGE_SOURCE_VERSION,
}

const member = {
  anchor_relationship: 'complementary',
  session_function: 'conditioning',
  modality: 'reps',
  sets: null,
  per_side: false,
  distance_unit: null,
  rest_seconds: null,
  tempo: null,
  load_value: null,
  is_interval_exercise: false,
  target_kind: 'fixed',
  target_min: null,
  target_max: null,
  target_sequence: null,
} as const

/** The thruster as composed: no load stated, and the range only when one is given. */
export function thruster(range: LoadRange | null = null): Prescription {
  return {
    ...member,
    exercise_id: THRUSTER.exerciseId,
    equipment: THRUSTER.equipment,
    target_value: 8,
    load_type: 'none',
    ...(range === null ? {} : { load_range: range }),
  } as Prescription
}

export function burpees(): Prescription {
  return { ...member, exercise_id: BURPEES.exerciseId, equipment: BURPEES.equipment, target_value: 10, load_type: 'bodyweight' } as Prescription
}

/** The conditioning circuit, 3 rounds, 60 s between rounds. */
export function rangedConditioning(range: LoadRange | null = null): WorkoutSection {
  return {
    section_type: 'conditioning',
    section_title: 'Conditioning',
    section_notes: null,
    blocks: [{
      structure_type: 'circuit', rounds: 3, timer_type: 'none', timer_seconds: null,
      round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
      exercises: [thruster(range), burpees()],
    }],
  }
}

/** The ordinary 45-minute composition with the circuit; the range only when one is given. */
export function rangeWorkout(range: LoadRange | null = null): GenerationOutput {
  return {
    title: RANGES_TITLE,
    overview: null,
    sections: [warmup(), anchor(), targetAccessories(), rangedConditioning(range), cooldown()],
    estimated_duration_mins: RANGES_MINUTES,
  }
}

/**
 * A composition the way a source-supported producer would deliver it: the
 * thruster carries `range`, and states no scalar load (TASK-002).
 */
export function withThrusterRange<T extends { workout: GenerationOutput }>(acceptance: T, range: LoadRange = RANGE): T {
  return {
    ...acceptance,
    workout: {
      ...acceptance.workout,
      sections: acceptance.workout.sections.map((section) => section.section_type !== 'conditioning' ? section : {
        ...section,
        blocks: section.blocks.map((block) => ({
          ...block,
          exercises: block.exercises.map((exercise) => exercise.exercise_id !== THRUSTER.exerciseId ? exercise : {
            ...exercise, load_type: 'none', load_value: null, load_range: range,
          } as Prescription),
        })),
      }),
    },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Stored prepared records for the thruster's conditioning context
// ─────────────────────────────────────────────────────────────────────────────

const DIGEST = 'd'.repeat(64)

/** The thruster's circuit context, in TASK-011's key shape. */
export const THRUSTER_CONTEXT_KEY = 'movement|db-thruster|dumbbells|conditioning|circuit|lb|fixed:8'

export function thrusterPayload(overrides: Partial<MovementContextPayload> = {}): MovementContextPayload {
  return {
    version: 1,
    role: 'conditioning',
    structure_type: 'circuit',
    evidence: { first_date: '2026-11-02', last_date: '2026-11-30', session_count: 3, complete_attempt_count: 3, observation_count: 9 },
    reference: { load: { value: 25, unit: 'lb', per_hand: true }, reps: 8, date: '2026-11-30' },
    decision: null,
    conditioning_range: RANGE,
    increase_valid_through: null,
    ...overrides,
  }
}

/** A stored record with every column, as PostgREST answers `select=*`. */
export function thrusterRecord(
  userId: string,
  overrides: Partial<TrainingContextRow> & { readonly payload?: unknown } = {},
): TrainingContextRow {
  return {
    id: randomUUID(),
    user_id: userId,
    kind: 'movement',
    context_key: THRUSTER_CONTEXT_KEY,
    exercise_id: THRUSTER.exerciseId,
    equipment_used: THRUSTER.equipment,
    policy_version: ADVISORY_POLICY_VERSION,
    status: 'ready',
    source_revision: 2,
    evidence_digest: DIGEST,
    payload: thrusterPayload(),
    error_code: null,
    requested_at: '2026-11-30T18:00:00.000Z',
    processed_at: '2026-11-30T18:00:01.000Z',
    created_at: '2026-11-02T18:00:00.000Z',
    updated_at: '2026-11-30T18:00:01.000Z',
    ...overrides,
  }
}
