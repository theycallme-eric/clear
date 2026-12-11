/**
 * V4 TASK-012 fixtures: `session_as_performed` payloads built row by row and
 * parsed with TASK-008's `performedEvidenceSchema`, so the prepared-context
 * tests run the real reader derivation and the real advisory engine.
 */
import type { Enums } from '../data/database.types'
import {
  performedEvidenceSchema,
  type BlockResultRow,
  type ExerciseSetLogRow,
  type PerformedEvidence,
  type WorkoutBlockRow,
  type WorkoutExerciseRow,
  type WorkoutSessionRow,
} from '../state/schemas'
import { observationEvidence, type ObservationEvidence } from '../state/v4-observation-evidence'

let sequence = 0
/** A fresh, valid, ordered uuid. */
export function fixtureUuid(): string {
  sequence += 1
  return `${String(sequence).padStart(8, '0')}-0000-4000-8000-0000000012aa`
}

export const FIXTURE_USER = 'a0000012-0000-4000-8000-000000000000'

export interface FixtureExercise {
  readonly row?: Partial<WorkoutExerciseRow>
  readonly sets?: readonly Partial<ExerciseSetLogRow>[]
}
export interface FixtureBlock {
  readonly block?: Partial<WorkoutBlockRow>
  readonly result?: Partial<BlockResultRow> | null
  readonly exercises: readonly FixtureExercise[]
}
export interface FixtureSection {
  readonly type: Enums<'section_type'>
  readonly blocks: readonly FixtureBlock[]
}

export type SessionOverrides = Partial<WorkoutSessionRow & { is_deload: boolean }> & {
  readonly state?: Enums<'session_state'>
}

/** One session's `session_as_performed` payload, completed unless `state` says otherwise. */
export function performedSession(date: string, sections: readonly FixtureSection[], overrides: SessionOverrides = {}): PerformedEvidence {
  const { state = 'completed', ...session } = overrides
  const sessionId = session.id ?? fixtureUuid()
  const at = (minute: number) => `${date}T10:${String(minute).padStart(2, '0')}:00.000Z`
  return performedEvidenceSchema.parse({
    reconstruction: 'performed',
    as_of: state === 'completed' ? at(50) : null,
    state,
    session: {
      id: sessionId,
      user_id: FIXTURE_USER,
      location_id: null,
      created_at: at(0),
      updated_at: at(50),
      date,
      title: 'Prepared context probe',
      overview: null,
      session_focus: 'lower_body',
      goal_preset: 'balanced',
      requested_duration_mins: 45,
      effective_duration_target_mins: 45,
      computed_duration_mins: 44,
      actual_duration_mins: state === 'completed' ? 46 : null,
      requested_intensity: 6,
      effective_intensity: 6,
      adjustment_reason: null,
      generation_notes: null,
      prompt_version: '5.7.0',
      contract_version: '4.2.0',
      started_at: state === 'prescribed' ? null : at(1),
      completed_at: state === 'completed' ? at(50) : null,
      abandoned_at: state === 'abandoned' ? at(40) : null,
      mood: null,
      session_notes: null,
      counts_for_streak: true,
      request_meaning: null,
      is_deload: false,
      ...session,
    },
    sections: sections.map((section, sectionIndex) => {
      const sectionId = fixtureUuid()
      return {
        section: {
          id: sectionId,
          session_id: sessionId,
          created_at: at(0),
          updated_at: at(0),
          section_type: section.type,
          order_index: sectionIndex,
          section_title: section.type,
          section_notes: null,
          preparation_guide: null,
        },
        blocks: section.blocks.map((spec, blockIndex) => {
          const blockId = fixtureUuid()
          return {
            block: {
              id: blockId,
              section_id: sectionId,
              created_at: at(0),
              order_index: blockIndex,
              structure_type: 'standard',
              rounds: null,
              timer_type: 'none',
              timer_seconds: null,
              round_rest_seconds: null,
              rep_scheme: 'fixed',
              block_notes: null,
              ladder_timing: null,
              ...spec.block,
            },
            block_result:
              spec.result === undefined || spec.result === null
                ? null
                : {
                    id: fixtureUuid(),
                    block_id: blockId,
                    elapsed_seconds: null,
                    completed_under_cap: null,
                    rounds_completed: null,
                    partial_round_reps: null,
                    minutes_completed: null,
                    highest_rung: null,
                    perceived_effort: null,
                    notes: null,
                    created_at: at(30),
                    effort: null,
                    ...spec.result,
                  },
            exercises: spec.exercises.map((exercise, exerciseIndex) => {
              const exerciseId = exercise.row?.id ?? fixtureUuid()
              const row = {
                id: exerciseId,
                block_id: blockId,
                exercise_id: 'back-squat',
                order_index: exerciseIndex,
                modality: 'reps',
                sets: 3,
                target_kind: 'fixed',
                target_value: 5,
                target_min: null,
                target_max: null,
                target_sequence: null,
                per_side: false,
                distance_unit: null,
                rest_seconds: 150,
                tempo: null,
                load_type: 'absolute',
                load_value: 100,
                equipment_used: 'barbell',
                is_interval_exercise: false,
                slot_id: fixtureUuid(),
                replaces_id: null,
                origin: 'generated',
                created_at: at(0),
                superseded_at: null,
                revision_status: 'active',
                execution_status: 'completed',
                exercise_notes: null,
                load_range: null,
                load_recommendation: null,
                ...exercise.row,
              }
              return {
                exercise: row,
                set_logs: (exercise.sets ?? []).map((set, setIndex) => ({
                  id: fixtureUuid(),
                  workout_exercise_id: exerciseId,
                  prescription_revision_status: row.revision_status,
                  set_number: setIndex + 1,
                  actual_reps: null,
                  actual_duration_seconds: null,
                  actual_distance: null,
                  actual_distance_unit: null,
                  weight: null,
                  weight_unit: 'lb',
                  rpe: null,
                  is_warmup_set: false,
                  created_at: at(10 + setIndex),
                  effort: null,
                  mutation_revision: 1,
                  last_mutation_id: fixtureUuid(),
                  ...set,
                })),
                movement_result: null,
              }
            }),
          }
        }),
      }
    }),
  })
}

/** A primary-lift squat block: three sets of five at `weight` lb, Effort as given. */
export function squat(weight = 100, sets: readonly Partial<ExerciseSetLogRow>[] = [{}, {}, {}], row: Partial<WorkoutExerciseRow> = {}): FixtureSection {
  return {
    type: 'primary_lift',
    blocks: [{ exercises: [{ row: { load_value: weight, ...row }, sets: sets.map((set) => ({ actual_reps: 5, weight, ...set })) }] }],
  }
}

/** An accessory curl block: three sets in an 8–12 band at `weight` lb (per hand). */
export function curls(weight = 25, reps = 10): FixtureSection {
  return {
    type: 'accessory',
    blocks: [
      {
        exercises: [
          {
            row: { exercise_id: 'bicep-curls', equipment_used: 'dumbbells', target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_value: weight },
            sets: [{ actual_reps: reps, weight }, { actual_reps: reps, weight }, { actual_reps: reps, weight }],
          },
        ],
      },
    ],
  }
}

/** A conditioning AMRAP with a measured clock and a loaded movement. */
export function amrap(seconds: number | null, options: { readonly basis?: 'measured' | 'unmeasured' } = {}): FixtureSection {
  return {
    type: 'conditioning',
    blocks: [
      {
        block: { structure_type: 'amrap', timer_type: 'countdown', timer_seconds: 600 },
        result: options.basis === 'unmeasured' ? { rounds_completed: 4 } : { elapsed_seconds: seconds, rounds_completed: 4 },
        exercises: [
          {
            row: { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', sets: null, target_value: 10, load_value: 35, is_interval_exercise: true },
            sets: [{ actual_reps: 10, weight: 35 }],
          },
        ],
      },
    ],
  }
}

/** A core section performed. */
export function plank(): FixtureSection {
  return {
    type: 'core',
    blocks: [
      {
        exercises: [
          {
            row: { exercise_id: 'plank', equipment_used: 'bodyweight', modality: 'time', sets: 2, target_value: 30, load_type: 'bodyweight', load_value: null },
            sets: [{ actual_duration_seconds: 30 }, { actual_duration_seconds: 30 }],
          },
        ],
      },
    ],
  }
}

/** TASK-008's evidence over completed reconstructions, newest first. */
export function evidenceFrom(reconstructions: readonly PerformedEvidence[], hasMore = false): ObservationEvidence {
  return observationEvidence({
    userId: FIXTURE_USER,
    window: { offset: 0, limit: 30, sessionsRead: reconstructions.length, hasMore },
    reconstructions,
    restDays: [],
  })
}

/** The session row attendance reads, from a reconstruction. */
export function rowOf(reconstruction: PerformedEvidence): WorkoutSessionRow {
  return reconstruction.session
}

/** The catalog's primary patterns for the fixture movements. */
export const FIXTURE_PATTERNS: Readonly<Record<string, Enums<'movement_pattern'>>> = {
  'back-squat': 'squat',
  'bicep-curls': 'pull',
  'goblet-squat': 'squat',
  'hang-clean': 'power',
}

export const fixturePatternOf = (exerciseId: string) => FIXTURE_PATTERNS[exerciseId] ?? null

/**
 * A reconstruction as PostgREST answers the window's embedded read
 * (`WINDOW_TREE`): the session row with its sections, blocks (`block_results`
 * one-to-one, as an object), prescriptions and their set logs and movement
 * results (one-to-many, as arrays). Children are reversed so a reader must
 * restore the order itself, as it must against a real response.
 */
export function windowTreeOf(reconstruction: PerformedEvidence): Record<string, unknown> {
  return {
    ...reconstruction.session,
    workout_sections: [...reconstruction.sections].reverse().map(({ section, blocks }) => ({
      ...section,
      workout_blocks: [...blocks].reverse().map(({ block, block_result, exercises }) => ({
        ...block,
        block_results: block_result,
        workout_exercises: [...exercises].reverse().map(({ exercise, set_logs, movement_result }) => ({
          ...exercise,
          exercise_set_logs: [...set_logs].reverse(),
          block_movement_results: movement_result === null ? [] : [movement_result],
        })),
      })),
    })),
  }
}
