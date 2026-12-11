/**
 * Workout v4 TASK-008 (REQ-010; AC-V4-010-01 … 04) — the confirmed observation
 * evidence derivation, offline.
 *
 * Every case reads a `session_as_performed` payload parsed with the reader's
 * own boundary schema (`performedEvidenceSchema`), so a fixture the database
 * could not answer with is refused here too. The same obligations are proved
 * against the disposable backend, through the product's own writers, in
 * `src/data/v4-observation-reader.integration.test.ts`.
 */
import { describe, expect, it } from 'vitest'

import type { Enums } from '../data/database.types'
import { LOGGING_MOMENT_IDS } from '../data/refinement-logging-contract'
import {
  performedEvidenceSchema,
  type BlockMovementResultRow,
  type BlockResultRow,
  type ExerciseSetLogRow,
  type LoadRange,
  type LoadRecommendation,
  type PerformedEvidence,
  type RestDayRow,
  type WorkoutBlockRow,
  type WorkoutExerciseRow,
  type WorkoutSessionRow,
} from './schemas'
import { canonicalEvidence } from './v4-contracts'
import {
  CONTEXT_TREATMENT,
  OBSERVATION_CONTEXTS,
  evidenceIdentities,
  formatFamilyOf,
  observationEvidence,
  sessionEvidence,
  setEvidence,
  type BlockEvidence,
  type PrescriptionEvidence,
  type SessionEvidence,
} from './v4-observation-evidence'

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures: one performed session, built row by row and parsed at the boundary
// ─────────────────────────────────────────────────────────────────────────────

let sequence = 0
const uid = () => {
  sequence += 1
  return `${String(sequence).padStart(8, '0')}-0000-4000-8000-000000000000`
}
const at = (minute: number) => `2026-11-02T10:${String(minute).padStart(2, '0')}:00.000Z`

const USER = 'a0000001-0000-4000-8000-000000000000'

interface ExerciseSpec {
  readonly row?: Partial<WorkoutExerciseRow>
  readonly sets?: readonly Partial<ExerciseSetLogRow>[]
  readonly movement?: Partial<BlockMovementResultRow> | null
}
interface BlockSpec {
  readonly block?: Partial<WorkoutBlockRow>
  readonly result?: Partial<BlockResultRow> | null
  readonly exercises: readonly ExerciseSpec[]
}
interface SectionSpec {
  readonly type: Enums<'section_type'>
  readonly blocks: readonly BlockSpec[]
}

function performed(
  sections: readonly SectionSpec[],
  session: Partial<WorkoutSessionRow & { is_deload: boolean }> = {},
  state: PerformedEvidence['state'] = 'completed',
): PerformedEvidence {
  const sessionId = uid()
  const completedAt = state === 'completed' ? at(50) : null
  return performedEvidenceSchema.parse({
    reconstruction: 'performed',
    as_of: completedAt ?? at(55),
    state,
    session: {
      id: sessionId,
      user_id: USER,
      location_id: null,
      created_at: at(0),
      updated_at: at(50),
      date: '2026-11-02',
      title: 'Evidence probe',
      overview: null,
      session_focus: 'upper_body',
      goal_preset: 'balanced',
      requested_duration_mins: 45,
      effective_duration_target_mins: 45,
      computed_duration_mins: 44,
      actual_duration_mins: state === 'completed' ? 47 : null,
      requested_intensity: 6,
      effective_intensity: 6,
      adjustment_reason: null,
      generation_notes: null,
      prompt_version: '5.4.0',
      contract_version: '4.2.0',
      started_at: at(1),
      completed_at: completedAt,
      abandoned_at: state === 'abandoned' ? at(55) : null,
      mood: null,
      session_notes: null,
      counts_for_streak: true,
      request_meaning: null,
      is_deload: false,
      ...session,
    },
    sections: sections.map((section, sectionIndex) => {
      const sectionId = uid()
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
          const blockId = uid()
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
                    id: uid(),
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
              const exerciseId = uid()
              const row = {
                id: exerciseId,
                block_id: blockId,
                exercise_id: 'bench-press',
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
                rest_seconds: 120,
                tempo: null,
                load_type: 'absolute',
                load_value: 60,
                equipment_used: 'barbell',
                is_interval_exercise: false,
                slot_id: uid(),
                replaces_id: null,
                origin: 'generated',
                created_at: at(0),
                superseded_at: null,
                revision_status: 'active',
                execution_status: 'not_started',
                exercise_notes: null,
                load_range: null,
                load_recommendation: null,
                ...exercise.row,
              }
              return {
                exercise: row,
                set_logs: (exercise.sets ?? []).map((set, setIndex) => ({
                  id: uid(),
                  workout_exercise_id: exerciseId,
                  prescription_revision_status: row.revision_status,
                  set_number: setIndex + 1,
                  actual_reps: null,
                  actual_duration_seconds: null,
                  actual_distance: null,
                  actual_distance_unit: null,
                  weight: null,
                  weight_unit: 'kg',
                  rpe: null,
                  is_warmup_set: false,
                  created_at: at(10 + setIndex),
                  effort: null,
                  mutation_revision: 1,
                  last_mutation_id: uid(),
                  ...set,
                })),
                movement_result:
                  exercise.movement === undefined || exercise.movement === null
                    ? null
                    : {
                        id: uid(),
                        workout_exercise_id: exerciseId,
                        prescription_revision_status: 'active',
                        round_number: null,
                        actual_reps: null,
                        actual_duration_seconds: null,
                        actual_distance: null,
                        actual_distance_unit: null,
                        weight: null,
                        weight_unit: 'kg',
                        created_at: at(31),
                        updated_at: at(31),
                        ...exercise.movement,
                      },
              }
            }),
          }
        }),
      }
    }),
  })
}

const range: LoadRange = { version: 1, lower: 12, upper: 16, unit: 'kg', per_hand: true, source_version: 'range.1' }
const recommendation: LoadRecommendation = {
  version: 1,
  decision: {
    rule_version: 'advisory.1',
    kind: 'increase',
    suggested: { value: 57.5, unit: 'kg', per_hand: false },
    evidence: { context_key: 'movement:bench-press:barbell:primary', source_revision: 4, digest: null },
  },
  accepted: { source: 'override', load: { value: 60, unit: 'kg', per_hand: false } },
}

/**
 * The full spread: every set moment, every timed family, a superseded
 * prescription, a skipped and an unreached block — one completed session.
 */
function spectrum(): PerformedEvidence {
  return performed([
    {
      type: 'warmup',
      blocks: [
        {
          exercises: [
            {
              row: { sets: 2, load_type: 'none', load_value: null },
              sets: [
                { actual_reps: 5, weight: 20, is_warmup_set: true },
                { actual_reps: 5, weight: 40 },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'primary_lift',
      blocks: [
        {
          result: {},
          exercises: [
            {
              row: { load_recommendation: recommendation, exercise_notes: 'Felt heavy, maybe 70 next time' },
              sets: [
                { actual_reps: 5, weight: 60, effort: 'about_right', rpe: 8 },
                { actual_reps: 4, weight: 62.5, effort: 'too_hard', mutation_revision: 2 },
                { actual_reps: 5, weight: 60, effort: null },
                { set_number: 4, actual_reps: 0, weight: 60, effort: 'too_hard' },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'accessory',
      blocks: [
        {
          block: { structure_type: 'superset', rounds: 2 },
          exercises: [
            {
              row: { exercise_id: 'bicep-curls', equipment_used: 'dumbbells', sets: 2, target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_value: 12 },
              sets: [{ actual_reps: 10, weight: 12, effort: 'too_easy' }, {}],
            },
            {
              row: { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', sets: 2, target_value: 10, load_value: 16 },
              sets: [{ actual_reps: 10, weight: 16, effort: 'about_right' }],
            },
          ],
        },
        {
          exercises: [
            {
              row: {
                exercise_id: 'goblet-squat',
                equipment_used: 'dumbbells',
                revision_status: 'superseded',
                superseded_at: at(20),
                execution_status: 'not_started',
                target_value: 10,
                load_value: 16,
              },
              sets: [{ actual_reps: 10, weight: 16, prescription_revision_status: 'superseded' }],
            },
            {
              row: { exercise_id: 'goblet-squat', equipment_used: 'kettlebells', origin: 'revised', target_value: 10, load_value: 16 },
              sets: [{ actual_reps: 9, weight: 16 }],
            },
          ],
        },
      ],
    },
    {
      type: 'core',
      blocks: [
        {
          exercises: [
            { row: { exercise_id: 'plank', equipment_used: 'bodyweight', modality: 'time', sets: 2, target_value: 30, load_type: 'bodyweight', load_value: null, execution_status: 'skipped' } },
          ],
        },
        {
          exercises: [
            {
              row: { exercise_id: 'farmers-carry', equipment_used: 'dumbbells', modality: 'time', sets: 1, target_value: 40, load_value: 24 },
              sets: [{ actual_duration_seconds: 40, weight: 24 }],
            },
          ],
        },
      ],
    },
    {
      type: 'conditioning',
      blocks: [
        {
          block: { structure_type: 'circuit', rounds: 3, timer_type: 'count_up' },
          result: { rounds_completed: 2, elapsed_seconds: 300 },
          exercises: [
            {
              row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, target_value: 10, load_type: 'bodyweight', load_value: null },
              sets: [{ actual_reps: 10 }, { actual_reps: 8 }],
            },
            {
              row: { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', sets: null, target_value: 12, load_type: 'none', load_value: null, load_range: range },
              sets: [{ actual_reps: 12, weight: 14 }],
            },
          ],
        },
        {
          block: { structure_type: 'for_time', timer_type: 'count_up', timer_seconds: 600 },
          result: { elapsed_seconds: 420, completed_under_cap: false, effort: 'too_hard' },
          exercises: [
            { row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, target_value: 20, load_type: 'bodyweight', load_value: null }, movement: { round_number: 1, actual_reps: 12 } },
            { row: { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', sets: null, target_value: 15, load_value: 16 }, movement: { weight: 16 } },
          ],
        },
        {
          block: { structure_type: 'amrap', timer_type: 'countdown', timer_seconds: 480 },
          result: { rounds_completed: 0, elapsed_seconds: 480 },
          exercises: [{ row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, load_type: 'bodyweight', load_value: null }, movement: { round_number: 1, actual_reps: 3 } }],
        },
        {
          block: { structure_type: 'emom', timer_type: 'per_minute', timer_seconds: 300 },
          result: { notes: 'Missed minute four', effort: 'about_right' },
          exercises: [{ row: { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', sets: null, target_value: 8, load_value: 16 }, movement: { weight: 16 } }],
        },
        {
          block: {
            structure_type: 'for_time',
            timer_type: 'count_up',
            timer_seconds: 600,
            rep_scheme: 'ladder_up',
            ladder_timing: { mode: 'for_time', rounds: 5, interval_seconds: null, cap_seconds: null },
          },
          result: { highest_rung: 3, elapsed_seconds: 600, completed_under_cap: false },
          exercises: [
            {
              row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, target_kind: 'sequence', target_value: null, target_sequence: [1, 2, 3, 4, 5], load_type: 'bodyweight', load_value: null },
              movement: { round_number: 4, actual_reps: 2 },
            },
          ],
        },
        {
          block: { structure_type: 'for_time', timer_type: 'count_up', timer_seconds: 300 },
          exercises: [{ row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, load_type: 'bodyweight', load_value: null } }],
        },
        {
          exercises: [
            {
              row: { exercise_id: 'rowing-machine', equipment_used: 'rowing_machine', modality: 'distance', sets: 2, target_value: 500, distance_unit: 'm', load_type: 'none', load_value: null },
              sets: [{ actual_distance: 480, actual_distance_unit: 'm' }],
            },
          ],
        },
      ],
    },
  ], { mood: 4, session_notes: 'Good day' })
}

const blocksOf = (session: SessionEvidence) => session.blocks
const blockIn = (session: SessionEvidence, role: Enums<'section_type'>, index = 0): BlockEvidence =>
  blocksOf(session).filter((block) => block.role === role)[index]
const only = (block: BlockEvidence, index = 0): PrescriptionEvidence => block.prescriptions[index]

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-010-01 — the final confirmed revision with its immutable context
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-010-01: each observation’s final revision with its immutable prescription', () => {
  it('returns the prescription, role, format, units, equipment, target, date, coverage and per-set Effort', () => {
    const session = sessionEvidence(spectrum())
    const bench = only(blockIn(session, 'primary_lift'))

    expect(session.date).toBe('2026-11-02')
    expect(bench).toMatchObject({
      exerciseId: 'bench-press',
      equipment: 'barbell',
      role: 'primary_lift',
      modality: 'reps',
      target: { kind: 'fixed', value: 5, min: null, max: null, sequence: null, sets: 3, perSide: false, distanceUnit: null },
      load: { kind: 'scalar', loadType: 'absolute', value: 60 },
      accepted: { kind: 'recommendation', recommendation, target: 60 },
      revisionStatus: 'active',
      lineage: 'prescribed',
    })
    expect(blockIn(session, 'primary_lift').format).toMatchObject({ family: 'standard', structure: 'standard', repScheme: 'fixed' })
    expect(bench.coverage).toEqual({
      prescribedSets: 3,
      workingSetNumbers: [1, 2, 3, 4],
      warmupSetNumbers: [],
      extraSetNumbers: [4],
      unmeasuredSetNumbers: [],
      absentSetNumbers: [],
      status: 'complete',
    })
    expect(bench.sets.map((set) => [set.setNumber, set.reps, set.load, set.effort])).toEqual([
      [1, 5, { value: 60, unit: 'kg' }, 'about_right'],
      [2, 4, { value: 62.5, unit: 'kg' }, 'too_hard'],
      [3, 5, { value: 60, unit: 'kg' }, null],
      [4, 0, { value: 60, unit: 'kg' }, 'too_hard'],
    ])
  })

  it('identifies each observation by id and migration 28 revision, and marks a correction as the final one', () => {
    const reconstruction = spectrum()
    const benchRows = reconstruction.sections[1].blocks[0].exercises[0].set_logs
    const bench = only(blockIn(sessionEvidence(reconstruction), 'primary_lift'))

    expect(bench.sets.map((set) => [set.id, set.revision, set.mutationId, set.corrected])).toEqual(
      benchRows.map((row) => [row.id, row.mutation_revision, row.last_mutation_id, row.mutation_revision > 1]),
    )
    expect(bench.sets[1]).toMatchObject({ revision: 2, corrected: true, reps: 4 })
  })

  it('reads a conditioning range and a distance with their own units, never as a performed load', () => {
    const session = sessionEvidence(spectrum())
    const circuit = blockIn(session, 'conditioning', 0)
    const goblet = circuit.prescriptions[1]
    expect(goblet.load).toEqual({ kind: 'range', range })
    // The actual stays the one value the athlete logged, never a bound or a midpoint.
    expect(goblet.sets[0].load).toEqual({ value: 14, unit: 'kg' })

    const row = blockIn(session, 'conditioning', 6).prescriptions[0]
    expect(row.target).toMatchObject({ value: 500, distanceUnit: 'm' })
    expect(row.sets[0]).toMatchObject({ distance: { value: 480, unit: 'm' }, load: null, context: 'distance-movement' })
  })

  it('keeps a superseded prescription with the sets performed against it, marked replaced', () => {
    const accessory = blockIn(sessionEvidence(spectrum()), 'accessory', 1)
    const [outgoing, incoming] = accessory.prescriptions
    expect(outgoing).toMatchObject({ revisionStatus: 'superseded', lineage: 'replaced', equipment: 'dumbbells' })
    expect(outgoing.sets.map((set) => set.reps)).toEqual([10])
    // Real work, kept — but, as anchor evidence has it (EXE-06), not capacity evidence.
    expect(outgoing.sets[0].evidence).toEqual({ class: 'working', workingCapacity: false, comparableLoad: false, exclusions: ['superseded_prescription'] })
    expect(incoming).toMatchObject({ revisionStatus: 'active', lineage: 'substituted', equipment: 'kettlebells' })
    expect(incoming.sets.map((set) => [set.reps, set.evidence.comparableLoad])).toEqual([[9, true]])
  })

  it('feeds the TASK-002 evidence identity: a correction moves it, the same revisions do not', () => {
    const reconstruction = spectrum()
    const before = canonicalEvidence(evidenceIdentities(setEvidence(observationEvidence({ userId: USER, window: window(1), reconstructions: [reconstruction], restDays: [] }))))
    const same = canonicalEvidence(evidenceIdentities(setEvidence(observationEvidence({ userId: USER, window: window(1), reconstructions: [structuredClone(reconstruction)], restDays: [] }))))
    expect(same).toBe(before)

    const corrected = structuredClone(reconstruction)
    corrected.sections[1].blocks[0].exercises[0].set_logs[0].mutation_revision = 2
    const after = canonicalEvidence(evidenceIdentities(setEvidence(observationEvidence({ userId: USER, window: window(1), reconstructions: [corrected], restDays: [] }))))
    expect(after).not.toBe(before)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-010-02 — the 16 logging contexts stay distinct
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-010-02: the 16 logging contexts stay distinct', () => {
  it('names exactly TASK-030’s 16 moments, each with its own treatment', () => {
    expect([...OBSERVATION_CONTEXTS]).toEqual([...LOGGING_MOMENT_IDS])
    expect(new Set(OBSERVATION_CONTEXTS).size).toBe(16)
    expect(Object.keys(CONTEXT_TREATMENT).sort()).toEqual([...LOGGING_MOMENT_IDS].sort())
    // Only set moments can be lifting-load evidence; nothing timed, no circuit, no prose.
    const loadCapable = OBSERVATION_CONTEXTS.filter((context) => CONTEXT_TREATMENT[context].comparableLoad)
    expect(loadCapable).toEqual(['anchor', 'other-lift', 'extra-set', 'superset'])
    for (const context of ['circuit-round', 'circuit-movement', 'emom', 'amrap', 'for_time', 'ladder'] as const) {
      expect(CONTEXT_TREATMENT[context]).toMatchObject({ workingCapacity: false, comparableLoad: false })
    }
    for (const context of ['movement-note', 'workout-feedback', 'rest-day'] as const) {
      expect(CONTEXT_TREATMENT[context]).toMatchObject({ measurement: false, workingCapacity: false, comparableLoad: false })
    }
    // A correction is the final revision of the set it corrects: no work of its own.
    expect(CONTEXT_TREATMENT['set-correction']).toMatchObject({ sources: ['set-revision'], workingCapacity: false })
    // Round identity: a superset's set number is its round; a circuit's ordinal never is.
    expect(CONTEXT_TREATMENT.superset.round).toBe('set_number')
    expect(CONTEXT_TREATMENT['circuit-movement'].round).toBe('none')
  })

  it('places every observation in the context it was logged in', () => {
    const session = sessionEvidence(spectrum())
    const contexts = setEvidence({ userId: USER, window: window(1), sessions: [session], restDays: [] }).map(({ set }) => set.context)
    expect(new Set(contexts)).toEqual(
      new Set(['other-lift', 'anchor', 'extra-set', 'superset', 'timed-movement', 'circuit-movement', 'distance-movement']),
    )
    expect(blockIn(session, 'conditioning', 0).result?.context).toBe('circuit-round')
    expect([1, 2, 3, 4].map((index) => blockIn(session, 'conditioning', index).result?.context)).toEqual([
      'for_time',
      'amrap',
      'emom',
      'ladder',
    ])
    expect(blockIn(session, 'primary_lift').result?.context).toBeNull()
    expect(only(blockIn(session, 'primary_lift')).note).toEqual({ context: 'movement-note', text: 'Felt heavy, maybe 70 next time' })
    expect(session.feedback).toEqual({ context: 'workout-feedback', mood: 4, notes: 'Good day' })
  })

  it('excludes rehearsal and warm-up sets from working-capacity evidence', () => {
    const warmup = only(blockIn(sessionEvidence(spectrum()), 'warmup'))
    expect(warmup.sets.map((set) => set.evidence)).toEqual([
      { class: 'rehearsal', workingCapacity: false, comparableLoad: false, exclusions: ['warmup_set', 'preparation_section'] },
      { class: 'rehearsal', workingCapacity: false, comparableLoad: false, exclusions: ['preparation_section'] },
    ])
    expect(warmup.coverage).toMatchObject({ workingSetNumbers: [2], warmupSetNumbers: [1], status: 'partial' })
  })

  it('never treats conditioning, AMRAP, For Time, EMOM or ladder results as comparable lifting-load evidence', () => {
    const session = sessionEvidence(spectrum())
    const conditioning = blocksOf(session).filter((block) => block.role === 'conditioning')
    expect(conditioning.map((block) => block.format.family)).toEqual(['circuit', 'for_time', 'amrap', 'emom', 'ladder', 'for_time', 'standard'])
    for (const block of conditioning) {
      for (const prescription of block.prescriptions) {
        for (const set of prescription.sets) expect(set.evidence).toMatchObject({ workingCapacity: false, comparableLoad: false })
        if (prescription.movementResult !== null) {
          expect(prescription.movementResult.evidence).toMatchObject({ class: 'conditioning', workingCapacity: false, comparableLoad: false })
        }
      }
    }
    // The loaded movement in the EMOM recorded 16 kg — still not lifting-load evidence.
    expect(only(conditioning[3]).movementResult).toMatchObject({ load: { value: 16, unit: 'kg' }, context: 'emom', round: null })
    // A standard block in a conditioning section is conditioning by role, not by format.
    expect(only(conditioning[6]).sets[0].evidence.exclusions).toEqual(['conditioning_section', 'not_reps', 'unloaded'])
  })

  it('treats a circuit as conditioning by its format, wherever it sits', () => {
    const session = sessionEvidence(
      performed([
        {
          type: 'accessory',
          blocks: [
            {
              block: { structure_type: 'circuit', rounds: 3 },
              exercises: [
                {
                  row: { exercise_id: 'bicep-curls', equipment_used: 'dumbbells', sets: null, target_value: 10, load_value: 12 },
                  sets: [{ actual_reps: 10, weight: 12, effort: 'about_right' }],
                },
              ],
            },
          ],
        },
      ]),
    )
    expect(only(session.blocks[0]).sets[0]).toMatchObject({
      context: 'circuit-movement',
      round: null,
      evidence: { class: 'conditioning', workingCapacity: false, comparableLoad: false, exclusions: ['conditioning_format'] },
    })
  })

  it('never reads a circuit set ordinal as a round; rounds come from the recorded round or the superset round', () => {
    const session = sessionEvidence(spectrum())
    const circuit = blockIn(session, 'conditioning', 0)
    expect(only(circuit).sets.map((set) => [set.setNumber, set.round])).toEqual([[1, null], [2, null]])
    expect(circuit.result).toMatchObject({ roundsCompleted: 2 })

    const superset = blockIn(session, 'accessory', 0)
    expect(superset.prescriptions.map((p) => p.sets.map((set) => set.round))).toEqual([[1, 2], [1]])

    const ladder = blockIn(session, 'conditioning', 4)
    expect(only(ladder).movementResult).toMatchObject({ round: 4, reps: 2, context: 'ladder' })
  })

  it('never fills a missing actual from a timer, rest, prescription or scheduled block', () => {
    const session = sessionEvidence(spectrum())
    const superset = blockIn(session, 'accessory', 0)
    // The curl's round 2 was performed with nothing measured: no target reps, no planned 12 kg.
    expect(superset.prescriptions[0].sets[1]).toMatchObject({ reps: null, seconds: null, distance: null, load: null, measured: false })
    // The For Time's loaded movement logged a load only: no amount from its 15-rep target.
    expect(blockIn(session, 'conditioning', 1).prescriptions[1].movementResult).toMatchObject({ round: null, reps: null, load: { value: 16, unit: 'kg' } })
    // The EMOM's schedule is assumed, never measured: no minutes, no seconds.
    expect(blockIn(session, 'conditioning', 3).time).toEqual({ scheduledSeconds: 300, performedSeconds: null, basis: 'schedule_assumed' })
    // A prescription with no row has no observation at all.
    expect(blockIn(session, 'conditioning', 5).prescriptions[0]).toMatchObject({ sets: [], movementResult: null })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-010-03 — null, zero, performed-unmeasured and absent; Effort; revisions
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-010-03: null, zero, unmeasured and absent stay distinct; Effort is never a number', () => {
  it('keeps zero as a measurement, null as not recorded, a blank performed set as unmeasured and a gap as absent', () => {
    const session = sessionEvidence(spectrum())
    const bench = only(blockIn(session, 'primary_lift'))
    expect(bench.sets[3]).toMatchObject({ reps: 0, measured: true })

    const [curls, squat] = blockIn(session, 'accessory', 0).prescriptions
    expect(curls.sets[1]).toMatchObject({ reps: null, load: null, measured: false })
    expect(curls.coverage).toMatchObject({ workingSetNumbers: [1, 2], unmeasuredSetNumbers: [2], absentSetNumbers: [], status: 'complete' })
    // The omitted superset partner has no row for round 2: absent, not zero, not unmeasured.
    expect(squat.coverage).toMatchObject({ workingSetNumbers: [1], unmeasuredSetNumbers: [], absentSetNumbers: [2], status: 'partial' })

    // An AMRAP that completed no rounds recorded 0, distinct from an unreported count.
    expect(blockIn(session, 'conditioning', 2).result).toMatchObject({ roundsCompleted: 0, partialRoundReps: null })
  })

  it('keeps an unrecorded measurement unrecorded beside a recorded one, whatever the target says', () => {
    const session = sessionEvidence(
      performed([
        {
          type: 'primary_lift',
          blocks: [
            {
              exercises: [
                {
                  row: { sets: 3, target_value: 5, load_value: 60, rest_seconds: 180 },
                  sets: [{ weight: 60 }, { actual_reps: 5 }, {}],
                },
              ],
            },
          ],
        },
      ]),
    )
    const sets = only(session.blocks[0]).sets
    expect(sets.map((set) => [set.reps, set.seconds, set.load, set.measured])).toEqual([
      [null, null, { value: 60, unit: 'kg' }, true],
      [5, null, null, true],
      [null, null, null, false],
    ])
    expect(only(session.blocks[0]).coverage).toMatchObject({ workingSetNumbers: [1, 2, 3], unmeasuredSetNumbers: [3], status: 'complete' })
  })

  it('reads missing Effort as unknown without erasing the measured reps and load', () => {
    const set = only(blockIn(sessionEvidence(spectrum()), 'primary_lift')).sets[2]
    expect(set).toMatchObject({ effort: null, reps: 5, load: { value: 60, unit: 'kg' }, measured: true })
    expect(set.evidence).toEqual({ class: 'working', workingCapacity: true, comparableLoad: true, exclusions: [] })
  })

  it('preserves numeric historical RPE and never derives RPE or an e1RM from a category', () => {
    const sets = only(blockIn(sessionEvidence(spectrum()), 'primary_lift')).sets
    expect(sets.map((set) => [set.effort, set.rpe])).toEqual([
      ['about_right', 8],
      ['too_hard', null],
      [null, null],
      ['too_hard', null],
    ])
    for (const set of sets) {
      expect(Object.keys(set).filter((key) => /e1rm|estimate|anchor|score/i.test(key))).toEqual([])
    }
    // The block's categorical effort is a category beside, never inside, the legacy 1–10 number.
    expect(blockIn(sessionEvidence(spectrum()), 'conditioning', 1).result).toMatchObject({ effort: 'too_hard', perceivedEffort: null })
  })

  it('counts each observation once at its final revision: no superseded values, no cleared set, no retry', () => {
    const reconstruction = spectrum()
    const evidence = observationEvidence({ userId: USER, window: window(1), reconstructions: [reconstruction], restDays: [] })
    const entries = setEvidence(evidence)
    const ids = entries.map(({ set }) => set.id)
    expect(new Set(ids).size).toBe(ids.length)
    const rows = reconstruction.sections.flatMap((s) => s.blocks.flatMap((b) => b.exercises.flatMap((e) => e.set_logs)))
    expect(ids.sort()).toEqual(rows.map((row) => row.id).sort())
    // The corrected set carries only its final values (4 × 62.5), never the first save's.
    expect(entries.filter(({ set }) => set.corrected).map(({ set }) => [set.reps, set.load?.value])).toEqual([[4, 62.5]])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-010-04 — skipped, partial and earlier-finished blocks
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-010-04: skipped, partial or earlier-finished work is not performed scheduled time', () => {
  it('reads only measured time, and nothing for a skipped or unrecorded block', () => {
    const session = sessionEvidence(spectrum())
    const core = blockIn(session, 'core', 0)
    expect(core).toMatchObject({ performance: 'skipped', time: { scheduledSeconds: null, performedSeconds: null, basis: 'not_performed' } })
    expect(only(core).coverage).toMatchObject({ status: 'skipped', absentSetNumbers: [1, 2] })

    const [circuit, forTime, amrap, emom, ladder, unreached] = blocksOf(session).filter((block) => block.role === 'conditioning')
    expect(circuit.time).toEqual({ scheduledSeconds: null, performedSeconds: 300, basis: 'measured' })
    // Stopped Incomplete at 7:00 of a 10:00 cap: 420 s performed, never 600.
    expect(forTime.time).toEqual({ scheduledSeconds: 600, performedSeconds: 420, basis: 'measured' })
    expect(forTime.result).toMatchObject({ completedUnderCap: false })
    expect(amrap.time).toEqual({ scheduledSeconds: 480, performedSeconds: 480, basis: 'measured' })
    expect(emom.time.performedSeconds).toBeNull()
    expect(ladder.time).toEqual({ scheduledSeconds: 600, performedSeconds: 600, basis: 'measured' })
    // The session finished before this block: nothing recorded, nothing counted.
    expect(unreached).toMatchObject({ performance: 'not_recorded', time: { scheduledSeconds: 300, performedSeconds: null, basis: 'not_performed' } })

    // A standard block's sets are real work with no clock of their own.
    expect(blockIn(session, 'primary_lift').time).toEqual({ scheduledSeconds: null, performedSeconds: null, basis: 'unmeasured' })

    expect(session.time).toEqual({
      scheduledSeconds: 600 + 480 + 300 + 600 + 300,
      measuredSeconds: 300 + 420 + 480 + 600,
      // Warm-up, primary, superset, swapped accessory, carry, row and the EMOM.
      unmeasuredBlocks: 7,
      notPerformedBlocks: 2,
    })
  })

  it('reads a finish under the cap at its own time, not the cap', () => {
    const session = sessionEvidence(
      performed([
        {
          type: 'conditioning',
          blocks: [
            {
              block: { structure_type: 'for_time', timer_type: 'count_up', timer_seconds: 720 },
              result: { elapsed_seconds: 515, completed_under_cap: true },
              exercises: [{ row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, load_type: 'bodyweight', load_value: null } }],
            },
          ],
        },
      ]),
    )
    expect(session.blocks[0].time).toEqual({ scheduledSeconds: 720, performedSeconds: 515, basis: 'measured' })
  })

  it('reads a legacy EMOM minute count as measured, and an unanswered For Time time as unmeasured', () => {
    const session = sessionEvidence(
      performed([
        {
          type: 'conditioning',
          blocks: [
            {
              block: { structure_type: 'emom', timer_type: 'per_minute', timer_seconds: 600 },
              result: { minutes_completed: 8 },
              exercises: [{ row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, load_type: 'bodyweight', load_value: null } }],
            },
            {
              block: { structure_type: 'for_time', timer_type: 'count_up', timer_seconds: 600 },
              result: { completed_under_cap: true },
              exercises: [{ row: { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, load_type: 'bodyweight', load_value: null } }],
            },
          ],
        },
      ]),
    )
    expect(session.blocks.map((block) => block.time)).toEqual([
      { scheduledSeconds: 600, performedSeconds: 480, basis: 'measured' },
      { scheduledSeconds: 600, performedSeconds: null, basis: 'unmeasured' },
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Session exclusions, the window and rest days
// ─────────────────────────────────────────────────────────────────────────────

describe('session context: deload, recovery, completion and rest days', () => {
  const benchOnly = (session: Partial<WorkoutSessionRow & { is_deload: boolean }>, state: PerformedEvidence['state'] = 'completed') =>
    performed([{ type: 'primary_lift', blocks: [{ exercises: [{ sets: [{ actual_reps: 5, weight: 60 }] }] }] }], session, state)

  it('excludes a deload and a recovery session from capacity evidence, keeping the observations', () => {
    const deload = sessionEvidence(benchOnly({ is_deload: true }))
    expect(only(deload.blocks[0]).sets[0].evidence).toMatchObject({ workingCapacity: false, exclusions: ['deload_session'] })

    const legacyRecovery = sessionEvidence(benchOnly({ goal_preset: 'active_recovery' }))
    expect(legacyRecovery.recovery).toBe(true)
    expect(only(legacyRecovery.blocks[0]).sets[0].evidence.exclusions).toEqual(['recovery_session'])

    const v4Recovery = sessionEvidence(
      benchOnly({
        request_meaning: {
          version: 1,
          program: 'balanced',
          program_source: 'default',
          recovery: true,
          intensity_meaning: 'conditioning_demand',
          policy_version: 'balanced-policy.1',
        },
      }),
    )
    expect(v4Recovery.request).toMatchObject({ kind: 'v4' })
    expect(only(v4Recovery.blocks[0]).sets[0].evidence.exclusions).toEqual(['recovery_session'])
  })

  it('reads only completed sessions, newest first, and rest days as rest days', () => {
    const older = benchOnly({ date: '2026-10-30' })
    const newer = benchOnly({ date: '2026-11-03' })
    const abandoned = benchOnly({ date: '2026-11-01' }, 'abandoned')
    const restDay: RestDayRow = {
      id: uid(),
      user_id: USER,
      day: '2026-10-31',
      reason: 'injury',
      note: null,
      created_at: at(0),
      updated_at: at(0),
    }
    const evidence = observationEvidence({ userId: USER, window: window(3), reconstructions: [older, abandoned, newer], restDays: [restDay] })
    expect(evidence.sessions.map((session) => session.date)).toEqual(['2026-11-03', '2026-10-30'])
    expect(evidence.restDays).toEqual([{ context: 'rest-day', day: '2026-10-31', reason: 'injury' }])
    // A rest day is not an attempt: it adds no session, no set and no time.
    expect(setEvidence(evidence)).toHaveLength(2)
  })

  it('classifies formats the way the shell performs them', () => {
    const block = (overrides: Partial<WorkoutBlockRow>) => ({
      structure_type: 'standard' as const,
      rep_scheme: 'fixed' as const,
      ladder_timing: null,
      ...overrides,
    })
    expect(formatFamilyOf(block({ structure_type: 'for_time', rep_scheme: 'pyramid' }))).toBe('ladder')
    expect(
      formatFamilyOf(block({ structure_type: 'emom', rep_scheme: 'ladder_up', ladder_timing: { mode: 'scheduled_starts', rounds: 3, interval_seconds: 60, cap_seconds: null } })),
    ).toBe('ladder')
    // A pyramid of standard sets is set work, and `n_plus_one` is not a ladder.
    expect(formatFamilyOf(block({ rep_scheme: 'pyramid' }))).toBe('standard')
    expect(formatFamilyOf(block({ structure_type: 'for_time', rep_scheme: 'n_plus_one' }))).toBe('for_time')
  })
})

function window(completedSessions: number) {
  return { offset: 0, limit: 30, sessionsRead: completedSessions, hasMore: false }
}

// ─────────────────────────────────────────────────────────────────────────────
// Superset rounds (2026-12-09): a member with no sets is its superset's rounds
// ─────────────────────────────────────────────────────────────────────────────

describe('Superset rounds: a superset member with no sets is read as its block’s rounds', () => {
  it('counts the rounds Review stated as the prescribed sets, with a fourth round as an extra set', () => {
    const session = sessionEvidence(
      performed([
        {
          type: 'accessory',
          blocks: [
            {
              block: { structure_type: 'superset', rounds: 3, round_rest_seconds: 60 },
              exercises: [
                {
                  row: { exercise_id: 'three-point-row', equipment_used: 'dumbbells', sets: null, target_value: 10, load_type: 'rir', load_value: 2 },
                  sets: [1, 2, 3, 4].map(() => ({ actual_reps: 10, weight: 20 })),
                },
                {
                  row: { exercise_id: 'db-incline-press', equipment_used: 'dumbbells', sets: 4, target_value: 10, load_type: 'rir', load_value: 2 },
                  sets: [1, 2, 3].map(() => ({ actual_reps: 10, weight: 18 })),
                },
              ],
            },
          ],
        },
      ]),
    )
    const [row, press] = blockIn(session, 'accessory').prescriptions

    expect(row.target.sets).toBe(3)
    expect(row.coverage).toMatchObject({ prescribedSets: 3, workingSetNumbers: [1, 2, 3, 4], extraSetNumbers: [4], absentSetNumbers: [], status: 'complete' })
    expect(row.sets.map((set) => [set.round, set.extra])).toEqual([[1, false], [2, false], [3, false], [4, true]])
    // A member's own sets still win: four stated, three logged.
    expect(press.target.sets).toBe(4)
    expect(press.coverage).toMatchObject({ prescribedSets: 4, absentSetNumbers: [4], status: 'partial' })
  })

  it('leaves a circuit member with no sets open: its rounds are the block’s recorded outcome', () => {
    const session = sessionEvidence(
      performed([
        {
          type: 'conditioning',
          blocks: [
            {
              block: { structure_type: 'circuit', rounds: 3, round_rest_seconds: 60 },
              result: { rounds_completed: 3 },
              exercises: [{ row: { exercise_id: 'kettlebell-swing', equipment_used: 'kettlebell', sets: null, target_value: 15 }, sets: [{ actual_reps: 15, weight: 16 }] }],
            },
          ],
        },
      ]),
    )
    const swing = only(blockIn(session, 'conditioning'))

    expect(swing.target.sets).toBeNull()
    expect(swing.coverage).toMatchObject({ prescribedSets: null, absentSetNumbers: [], status: 'open' })
    expect(swing.sets[0].extra).toBe(false)
  })
})
