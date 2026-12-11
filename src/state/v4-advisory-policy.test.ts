/**
 * Workout v4 TASK-011 (REQ-012; AC-V4-012-01 … 07) — the advisory load policy,
 * offline.
 *
 * Most cases build comparable attempts directly, so each rule is one table of
 * dates, loads, reps and Effort. The cases under "TASK-008 evidence" build a
 * `session_as_performed` payload parsed with the reader's own boundary schema
 * and run it through `observationEvidence` → `advisoryAttempts`, so the engine
 * is held to the evidence it will actually receive.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { Enums } from '../data/database.types'
import { EQUIPMENT_INCREMENTS, KETTLEBELL_LADDER } from './progression'
import {
  advisoryDecisionSchema,
  compactTrainingContextSchema,
  loadRecommendationSchema,
  movementContextPayloadSchema,
  performedEvidenceSchema,
  type BlockResultRow,
  type ExerciseSetLogRow,
  type LoadRecommendation,
  type PerformedEvidence,
  type WorkoutBlockRow,
  type WorkoutExerciseRow,
  type WorkoutSessionRow,
} from './schemas'
import {
  ADVISORY_EQUIPMENT_STEPS,
  ADVISORY_POLICY,
  ADVISORY_POLICY_VERSION,
  advisoryAttempts,
  advisoryContextKey,
  advisoryContexts,
  advisoryDecisionOf,
  contextExclusions,
  decideAdvisoryLoad,
  equipmentStepsFor,
  evaluateAdvisoryPolicy,
  isCurrentAdvisoryDecision,
  nextStepAbove,
  nextStepBelow,
  type AdvisoryAttempt,
  type AdvisoryInput,
  type AdvisoryOutcome,
  type AttemptSet,
  type ComparableContext,
  type EquipmentStepConfig,
} from './v4-advisory-policy'
import { evidenceDigest } from './v4-contracts'
import { observationEvidence } from './v4-observation-evidence'

type SetEffort = Enums<'set_effort'>

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures: comparable attempts, one line each
// ─────────────────────────────────────────────────────────────────────────────

const AS_OF = '2026-12-01'
const DAY_MS = 86_400_000

function daysBefore(days: number, from = AS_OF): string {
  return new Date(Date.parse(`${from}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10)
}

const SQUAT: ComparableContext = {
  exerciseId: 'back-squat',
  equipment: 'barbell',
  role: 'primary_lift',
  format: 'standard',
  unit: 'lb',
  band: { kind: 'fixed', reps: 5 },
}

const CURL: ComparableContext = {
  exerciseId: 'dumbbell-curl',
  equipment: 'dumbbells',
  role: 'accessory',
  format: 'standard',
  unit: 'lb',
  band: { kind: 'range', min: 8, max: 12 },
}

let sequence = 0
const nextId = (prefix: string) => {
  sequence += 1
  return `${prefix}-${String(sequence).padStart(5, '0')}`
}

interface AttemptSpec {
  readonly daysAgo: number
  /** Reps per intended set; `null` is a set logged with no reps. */
  readonly reps: readonly (number | null)[]
  /** One load for every set, or one per set; `null` is a set logged with no weight. */
  readonly load?: number | null | readonly (number | null)[]
  readonly effort?: SetEffort | null | readonly (SetEffort | null)[]
  /** Prescribed working sets; defaults to the number of reps given. */
  readonly sets?: number | null
  /** The accepted absolute target, in the context's unit. */
  readonly prescribed?: number | null
  /** Set numbers with no row at all. */
  readonly absent?: readonly number[]
  readonly context?: ComparableContext
  readonly revision?: number
  readonly unit?: Enums<'weight_unit'>
}

function attempt(spec: AttemptSpec): AdvisoryAttempt {
  const context = spec.context ?? SQUAT
  const unit = spec.unit ?? context.unit
  const absent = new Set(spec.absent ?? [])
  const perSet = <T,>(value: T | readonly T[] | undefined, index: number, fallback: T): T =>
    Array.isArray(value) ? (value as readonly T[])[index] : value === undefined ? fallback : (value as T)
  const sets: AttemptSet[] = []
  spec.reps.forEach((reps, index) => {
    const setNumber = index + 1
    if (absent.has(setNumber)) return
    const load = perSet<number | null>(spec.load, index, 100)
    sets.push({
      id: nextId('set'),
      revision: spec.revision ?? 1,
      setNumber,
      reps,
      load: load === null ? null : { value: load, unit },
      effort: perSet<SetEffort | null>(spec.effort, index, null),
    })
  })
  const date = daysBefore(spec.daysAgo)
  return {
    sessionId: nextId('session'),
    prescriptionId: nextId('prescription'),
    date,
    completedAt: `${date}T11:00:00.000Z`,
    context,
    intendedSets: spec.sets === undefined ? spec.reps.length : spec.sets,
    prescribedLoad: spec.prescribed === undefined || spec.prescribed === null ? null : { value: spec.prescribed, unit },
    sets,
  }
}

/** Three sets of five at `load`, `daysAgo` days before the evaluation date. */
const fives = (daysAgo: number, load = 100, extra: Partial<AttemptSpec> = {}) =>
  attempt({ daysAgo, reps: [5, 5, 5], load, prescribed: load, ...extra })

function evaluate(attempts: readonly AdvisoryAttempt[], extra: Partial<AdvisoryInput> = {}): AdvisoryOutcome {
  return evaluateAdvisoryPolicy({ context: attempts[0]?.context ?? SQUAT, attempts, asOf: AS_OF, ...extra })
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures: TASK-008 evidence, built row by row and parsed at the boundary
// ─────────────────────────────────────────────────────────────────────────────

let uuidSequence = 0
const uid = () => {
  uuidSequence += 1
  return `${String(uuidSequence).padStart(8, '0')}-0000-4000-8000-0000000000aa`
}
const USER = 'a0000011-0000-4000-8000-000000000000'

interface EvidenceExercise {
  readonly row?: Partial<WorkoutExerciseRow>
  readonly sets?: readonly Partial<ExerciseSetLogRow>[]
}
interface EvidenceBlock {
  readonly block?: Partial<WorkoutBlockRow>
  readonly result?: Partial<BlockResultRow> | null
  readonly exercises: readonly EvidenceExercise[]
}
interface EvidenceSection {
  readonly type: Enums<'section_type'>
  readonly blocks: readonly EvidenceBlock[]
}

function performed(
  date: string,
  sections: readonly EvidenceSection[],
  session: Partial<WorkoutSessionRow & { is_deload: boolean }> = {},
): PerformedEvidence {
  const sessionId = uid()
  const at = (minute: number) => `${date}T10:${String(minute).padStart(2, '0')}:00.000Z`
  return performedEvidenceSchema.parse({
    reconstruction: 'performed',
    as_of: at(50),
    state: 'completed',
    session: {
      id: sessionId,
      user_id: USER,
      location_id: null,
      created_at: at(0),
      updated_at: at(50),
      date,
      title: 'Advisory probe',
      overview: null,
      session_focus: 'lower_body',
      goal_preset: 'balanced',
      requested_duration_mins: 45,
      effective_duration_target_mins: 45,
      computed_duration_mins: 44,
      actual_duration_mins: 46,
      requested_intensity: 6,
      effective_intensity: 6,
      adjustment_reason: null,
      generation_notes: null,
      prompt_version: '5.7.0',
      contract_version: '4.2.0',
      started_at: at(1),
      completed_at: at(50),
      abandoned_at: null,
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
                slot_id: uid(),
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
                  id: uid(),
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
                  last_mutation_id: uid(),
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

/** A primary-lift squat block: three sets of five at `weight` lb. */
function squatSection(
  weight = 100,
  sets: readonly Partial<ExerciseSetLogRow>[] = [{}, {}, {}],
  row: Partial<WorkoutExerciseRow> = {},
  block: Partial<WorkoutBlockRow> = {},
): EvidenceSection {
  return {
    type: 'primary_lift',
    blocks: [
      {
        block,
        exercises: [{ row: { load_value: weight, ...row }, sets: sets.map((set) => ({ actual_reps: 5, weight, ...set })) }],
      },
    ],
  }
}

function evidenceOf(...reconstructions: readonly PerformedEvidence[]) {
  return observationEvidence({
    userId: USER,
    window: { offset: 0, limit: 30, sessionsRead: reconstructions.length, hasMore: false },
    reconstructions,
    restDays: [],
  })
}

/** The engine over TASK-008's evidence: the squat context's outcome. */
function squatOutcomeFrom(evidence: ReturnType<typeof evidenceOf>, extra: Partial<AdvisoryInput> = {}): AdvisoryOutcome {
  const { attempts } = advisoryAttempts(evidence)
  return evaluateAdvisoryPolicy({ context: SQUAT, attempts, asOf: AS_OF, ...extra })
}

const decisionShape = (outcome: AdvisoryOutcome) => ({
  kind: outcome.kind,
  suggested: outcome.suggested,
  reason: outcome.reason,
  reference: outcome.reference?.load ?? null,
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-01 — the conservative untried increase
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-01 the untried increase needs three complete comparable upper-target dates', () => {
  it('suggests the next available step after three upper-target dates at one load within eight weeks, the newest within 14 days', () => {
    const outcome = evaluate([fives(2), fives(9), fives(20)])
    expect(outcome.kind).toBe('increase')
    expect(outcome.suggested).toEqual({ value: 105, unit: 'lb', per_hand: false })
    expect(outcome.reason).toBe('increase_supported')
    expect(outcome.reference?.load).toEqual({ value: 100, unit: 'lb', per_hand: false })
    expect(outcome.band).toEqual({ kind: 'fixed', reps: 5 })
    // The increase stands only while its newest attempt is within 14 days.
    expect(outcome.increaseValidThrough).toBe(daysBefore(2 - 14))
  })

  it('preserves an 8–12 band: the top of the band is the target, more reps never widen it', () => {
    const curls = [12, 13, 14].map((top, index) =>
      attempt({ context: CURL, daysAgo: 3 + index * 7, reps: [top, 12, 12], load: 25, prescribed: 25 }),
    )
    const outcome = evaluate(curls)
    expect(outcome.kind).toBe('increase')
    expect(outcome.suggested).toEqual({ value: 30, unit: 'lb', per_hand: true })
    expect(outcome.band).toEqual({ kind: 'range', min: 8, max: 12 })
    expect(outcome.context.band).toEqual({ kind: 'range', min: 8, max: 12 })
    // The policy moves load only; it has no rep lever to widen a band with.
    expect(Object.keys(outcome)).not.toContain('repDelta')
    expect(Object.keys(outcome)).not.toContain('repTarget')
  })

  it('does not treat reps inside the band below its top as upper-target attempts', () => {
    const curls = [3, 10, 17].map((daysAgo) => attempt({ context: CURL, daysAgo, reps: [11, 12, 12], load: 25, prescribed: 25 }))
    const outcome = evaluate(curls)
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested).toEqual({ value: 25, unit: 'lb', per_hand: true })
  })

  it('holds with only two upper-target dates', () => {
    expect(evaluate([fives(2), fives(9)]).kind).toBe('hold')
  })

  it('counts separate dates, not attempts: two attempts on one day are one date', () => {
    const outcome = evaluate([fives(2), fives(9), fives(9)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.reason).toBe('hold_reference')
  })

  it('needs every one of the three within eight weeks (56 days counts, 57 does not)', () => {
    expect(evaluate([fives(2), fives(30), fives(56)]).kind).toBe('increase')
    expect(evaluate([fives(2), fives(30), fives(57)]).kind).toBe('hold')
  })

  it('needs the newest within 14 days (14 counts, 15 does not)', () => {
    expect(evaluate([fives(14), fives(21), fives(28)]).kind).toBe('increase')
    const stale = evaluate([fives(15), fives(22), fives(29)])
    expect(stale.kind).toBe('hold')
    expect(stale.suggested?.value).toBe(100)
    expect(stale.reason).toBe('hold_after_gap')
  })

  it('needs the three at the same load', () => {
    const outcome = evaluate([fives(2, 100), fives(9, 100), fives(16, 95)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('is stopped by an intervening comparable miss', () => {
    const miss = attempt({ daysAgo: 6, reps: [5, 4, 5], load: 100, prescribed: 100 })
    const outcome = evaluate([fives(2), miss, fives(9), fives(16)])
    expect(outcome.kind).toBe('hold')
    // An ordinary miss never lowers the load.
    expect(outcome.suggested?.value).toBe(100)
  })

  it('is stopped by a supplied too-hard result even when every rep was made', () => {
    const hard = fives(9, 100, { effort: [null, 'too_hard', null] })
    expect(evaluate([fives(2), hard, fives(16)]).kind).toBe('hold')
    const hardElsewhere = attempt({ daysAgo: 5, reps: [5, 5, 5], load: 100, effort: 'too_hard', absent: [3] })
    expect(evaluate([fives(2), hardElsewhere, fives(9), fives(16)]).kind).toBe('hold')
  })

  it('reads a missing Effort as unknown: it neither blocks nor enables the increase', () => {
    const unknown = evaluate([fives(2), fives(9), fives(16)])
    const easy = evaluate([fives(2, 100, { effort: 'too_easy' }), fives(9, 100, { effort: 'about_right' }), fives(16)])
    expect(unknown.kind).toBe('increase')
    expect(easy.kind).toBe('increase')
  })

  it('does not count an incomplete attempt toward the three', () => {
    const partial = attempt({ daysAgo: 9, reps: [5, 5, 5], load: 100, absent: [3] })
    const unmeasured = attempt({ daysAgo: 12, reps: [5, null, 5], load: 100 })
    expect(evaluate([fives(2), partial, unmeasured, fives(16)]).kind).toBe('hold')
  })

  it('is stopped by a failed self-chosen heavier attempt, which never becomes the reference', () => {
    // Three upper-target dates at 100, then a self-chosen 110 that missed a rep.
    const heavier = attempt({ daysAgo: 1, reps: [5, 5, 4], load: 110, prescribed: 100 })
    const outcome = evaluate([heavier, fives(2), fives(9), fives(16)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reference?.load.value).toBe(100)
    expect(outcome.lastActual?.load?.value).toBe(110)
  })

  it('cannot be got round by choosing a heavier load and missing (review probe S2)', () => {
    // Prescribed 100, the athlete chose 105 and missed: the next suggestion is not 105.
    const chose = attempt({ daysAgo: 1, reps: [5, 4, 4], load: 105, prescribed: 100 })
    const outcome = evaluate([chose, fives(5), fives(12)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reference?.load.value).toBe(100)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-02 — demonstrated higher actuals
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-02 a fully measured successful higher actual is recognized at once', () => {
  const curlAt = (daysAgo: number, load: number | null | readonly (number | null)[], prescribed: number | null = 25, extra: Partial<AttemptSpec> = {}) =>
    attempt({ context: CURL, daysAgo, reps: [10, 9, 8], load, prescribed, ...extra })

  it('recognizes a higher working load the athlete chose, from one attempt, without the three-date gate', () => {
    const outcome = evaluate([curlAt(1, 30, 25), curlAt(8, 25, 25)])
    expect(outcome.kind).toBe('recognized_higher_actual')
    expect(outcome.suggested).toEqual({ value: 30, unit: 'lb', per_hand: true })
    expect(outcome.reference?.load.value).toBe(30)
    expect(outcome.priorSuccessful?.load.value).toBe(30)
  })

  it('recognizes it even as the first evidence of the context, against its accepted target', () => {
    const outcome = evaluate([curlAt(1, 30, 25)])
    expect(outcome.kind).toBe('recognized_higher_actual')
    expect(outcome.suggested?.value).toBe(30)
  })

  it('recognizes it against the previous working load when no absolute target was prescribed', () => {
    const outcome = evaluate([curlAt(1, 30, null), curlAt(8, 25, null)])
    expect(outcome.kind).toBe('recognized_higher_actual')
    expect(outcome.suggested?.value).toBe(30)
  })

  it('never lets one heavier set fill unknown sets', () => {
    const outcome = evaluate([curlAt(1, [30, null, null], 25), curlAt(8, 25)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(25)
    expect(outcome.priorSuccessful?.load.value).toBe(25)
    expect(outcome.lastActual?.load).toBeNull()
    expect(outcome.lastActual?.setLoads).toEqual([{ value: 30, unit: 'lb' }, null, null])
  })

  it('never lets one heavier set stand for mixed sets', () => {
    const outcome = evaluate([curlAt(1, [30, 25, 25], 25), curlAt(8, 25)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(25)
    expect(outcome.lastActual?.complete).toBe(true)
    expect(outcome.lastActual?.load).toBeNull()
  })

  it('never lets one heavier set stand for absent sets', () => {
    const outcome = evaluate([curlAt(1, 30, 25, { absent: [2, 3] }), curlAt(8, 25)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(25)
  })

  it('does not recognize a higher load whose reps fell below the band, nor suggest it', () => {
    const outcome = evaluate([curlAt(1, 30, 25, { reps: [9, 8, 7] }), curlAt(8, 25)])
    expect(outcome.kind).toBe('hold')
    // The unsuccessful 30 is the last actual only; the demonstrated 25 is held.
    expect(outcome.suggested?.value).toBe(25)
    expect(outcome.reference?.load.value).toBe(25)
    expect(outcome.priorSuccessful?.load.value).toBe(25)
    expect(outcome.lastActual?.load?.value).toBe(30)
  })

  it('never suggests a heavier load failed with every set too hard (review probe S2b)', () => {
    const failed = attempt({ daysAgo: 1, reps: [3, 3, 3], load: 120, prescribed: 100, effort: 'too_hard' })
    const outcome = evaluate([failed, fives(8)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reference?.load.value).toBe(100)
    expect(outcome.priorSuccessful?.load.value).toBe(100)
  })

  it('never suggests it again after the athlete accepts it and fails it a second time (review probe M2)', () => {
    const first = attempt({ daysAgo: 5, reps: [3, 3, 3], load: 120, prescribed: 100, effort: 'too_hard' })
    const again = attempt({ daysAgo: 1, reps: [3, 3, 3], load: 120, prescribed: 120, effort: 'too_hard' })
    const outcome = evaluate([again, first, fives(10)])
    expect(outcome.suggested?.value).not.toBe(120)
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reference?.load.value).toBe(100)
  })

  it('keeps a recognized load as the reference, and labels a later attempt at it a hold', () => {
    const missed = curlAt(1, 30, 30, { reps: [9, 8, 7] })
    const outcome = evaluate([missed, curlAt(4, 30, 25), curlAt(8, 25)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(30)
    expect(outcome.reference).toMatchObject({ load: { value: 30 }, date: daysBefore(4) })
  })

  it('suggests no number when no attempt was ever successful (never an unsuccessful load)', () => {
    const ordinary = (daysAgo: number) => attempt({ daysAgo, reps: [5, 4, 4], load: 100, prescribed: 100, effort: 'about_right' })
    const outcome = evaluate([ordinary(1), ordinary(5)])
    expect(outcome.kind).toBe('none')
    expect(outcome.suggested).toBeNull()
    expect(outcome.reference).toBeNull()
    expect(outcome.reason).toBe('no_successful_load')
  })

  it('never turns an unperformed suggestion into a demonstrated baseline', () => {
    // The accepted target was a 30 lb suggestion; the athlete logged reps but no weight.
    const repsOnly = curlAt(1, null, 30)
    const outcome = evaluate([repsOnly, curlAt(8, 25)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(25)
    expect(outcome.reference?.load.value).toBe(25)
    expect(outcome.priorSuccessful?.load.value).toBe(25)

    // Accepted 30, performed 25: the performed load is the reference.
    const lighter = evaluate([curlAt(1, 25, 30), curlAt(8, 25)])
    expect(lighter.kind).toBe('hold')
    expect(lighter.suggested?.value).toBe(25)

    // Accepted 30 with nothing logged: no attempt, no reference.
    const nothing = evaluate([curlAt(1, 30, 30, { absent: [1, 2, 3] }), curlAt(8, 25)])
    expect(nothing.suggested?.value).toBe(25)
    expect(nothing.priorSuccessful?.load.value).toBe(25)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-03 — the contextual decrease
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-03 the contextual decrease', () => {
  /** A majority of sets below five, each marked too hard. */
  const failing = (daysAgo: number, load = 100) =>
    attempt({ daysAgo, reps: [4, 3, 5], load, prescribed: load, effort: ['too_hard', 'too_hard', null] })

  it('suggests the next lower available step when two of the latest three at the prescribed load fail, the latest included', () => {
    const outcome = evaluate([failing(1), fives(5), failing(9)])
    expect(outcome.kind).toBe('decrease')
    expect(outcome.suggested).toEqual({ value: 95, unit: 'lb', per_hand: false })
    expect(outcome.reason).toBe('decrease_to_lower_step')
    expect(outcome.band).toEqual({ kind: 'fixed', reps: 5 })
  })

  it('prefers a supported lower successful actual', () => {
    const outcome = evaluate([failing(1), failing(5), fives(30, 90), fives(60, 85)])
    expect(outcome.kind).toBe('decrease')
    expect(outcome.suggested?.value).toBe(90)
    expect(outcome.reason).toBe('decrease_to_lower_successful_actual')
  })

  it('retains the band and the history: the heaviest success stays dated and the inputs are untouched', () => {
    const attempts = deepFreeze([failing(1), failing(5), fives(20)])
    const before = JSON.stringify(attempts)
    const outcome = evaluate(attempts)
    expect(outcome.kind).toBe('decrease')
    expect(outcome.priorSuccessful).toMatchObject({ load: { value: 100 }, date: daysBefore(20) })
    expect(outcome.attemptsRead).toBe(3)
    expect(JSON.stringify(attempts)).toBe(before)
  })

  it('reads fewer than three when fewer exist: two of two, the latest included, qualifies', () => {
    expect(evaluate([failing(1), failing(5)]).kind).toBe('decrease')
  })

  it('does not qualify an isolated miss', () => {
    const outcome = evaluate([failing(1), fives(5), fives(9)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('does not qualify when the latest attempt is not one of the two', () => {
    const outcome = evaluate([fives(1), failing(5), failing(9)])
    expect(outcome.kind).not.toBe('decrease')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('does not qualify high effort with the reps made', () => {
    const hard = (daysAgo: number) => fives(daysAgo, 100, { effort: 'too_hard' })
    const outcome = evaluate([hard(1), hard(5), hard(9)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('does not qualify misses without a too-hard Effort on those sets', () => {
    const ordinary = (daysAgo: number) => attempt({ daysAgo, reps: [4, 3, 5], load: 100, prescribed: 100, effort: [null, 'about_right', 'too_hard'] })
    const outcome = evaluate([ordinary(1), ordinary(5), ordinary(9), fives(20)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('does not qualify a minority of failing sets', () => {
    const one = (daysAgo: number) => attempt({ daysAgo, reps: [4, 5, 5], load: 100, prescribed: 100, effort: ['too_hard', null, null] })
    expect(evaluate([one(1), one(5), one(9), fives(20)]).kind).toBe('hold')
  })

  it('does not qualify incomplete evidence', () => {
    const partial = (daysAgo: number) =>
      attempt({ daysAgo, reps: [4, 3, 5], load: 100, prescribed: 100, effort: 'too_hard', absent: [3] })
    const unweighed = (daysAgo: number) =>
      attempt({ daysAgo, reps: [4, 3, 5], load: [100, null, 100], prescribed: 100, effort: 'too_hard' })
    expect(evaluate([partial(1), partial(5), fives(9)]).kind).toBe('hold')
    expect(evaluate([unweighed(1), unweighed(5), fives(9)]).kind).toBe('hold')
  })

  it('reads the latest three at the same prescribed load only', () => {
    // Two failures, but at two prescribed loads: one each.
    const outcome = evaluate([failing(1, 100), fives(5, 100), failing(9, 105)])
    expect(outcome.kind).toBe('hold')
  })

  it('looks past an older failure outside the latest three', () => {
    const outcome = evaluate([failing(1), fives(5), fives(9), failing(13)])
    expect(outcome.kind).toBe('hold')
  })

  it('does not count a failure performed above the prescribed load', () => {
    const above = (daysAgo: number) =>
      attempt({ daysAgo, reps: [4, 3, 5], load: 110, prescribed: 100, effort: ['too_hard', 'too_hard', null] })
    expect(evaluate([above(1), above(5)]).kind).not.toBe('decrease')
  })

  it('decreases below a load the athlete dropped to and still failed (review probe M1)', () => {
    // Prescribed 100; sets at 100, 95, 95 with 4, 3, 3 reps, all too hard — twice.
    const dropped = (daysAgo: number) =>
      attempt({ daysAgo, reps: [4, 3, 3], load: [100, 95, 95], prescribed: 100, effort: 'too_hard' })
    const outcome = evaluate([dropped(1), dropped(5), fives(20)])
    expect(outcome.kind).toBe('decrease')
    expect(outcome.suggested?.value).toBe(90)
    expect(outcome.reason).toBe('decrease_to_lower_step')
    // A supported lower success below the failed loads is preferred.
    const supported = evaluate([dropped(1), dropped(5), fives(20, 85), fives(30, 95)])
    expect(supported.suggested?.value).toBe(85)
    expect(supported.reason).toBe('decrease_to_lower_successful_actual')
  })

  it('decreases below the load actually performed when it was under the prescribed load (review probe S4)', () => {
    const under = (daysAgo: number) =>
      attempt({ daysAgo, reps: [4, 3, 3], load: 95, prescribed: 100, effort: 'too_hard' })
    const outcome = evaluate([under(1), under(5)])
    expect(outcome.kind).toBe('decrease')
    expect(outcome.suggested?.value).toBe(90)
  })

  it('holds the lower load once it is demonstrated after a decrease, rather than returning to the failed one', () => {
    const outcome = evaluate([fives(2, 95), failing(6), failing(10), fives(20)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(95)
    expect(outcome.reference?.load.value).toBe(95)
    // The heaviest success keeps its own date and meaning.
    expect(outcome.priorSuccessful).toMatchObject({ load: { value: 100 }, date: daysBefore(20) })
    // Choosing and making the old load again is recognized at once.
    const back = evaluate([fives(1, 100, { prescribed: 95 }), fives(2, 95), failing(6), failing(10), fives(20)])
    expect(back.kind).toBe('recognized_higher_actual')
    expect(back.suggested?.value).toBe(100)
  })

  it('invents no lower load when availability is unknown and no lower success exists', () => {
    const steps: EquipmentStepConfig = {}
    const outcome = evaluate([failing(1), failing(5)], { steps })
    expect(outcome.kind).toBe('none')
    expect(outcome.suggested).toBeNull()
    expect(outcome.reason).toBe('decrease_without_available_step')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-04 — configured equipment steps, unit and per-hand meaning
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-04 increments use configured available equipment steps', () => {
  const upward = (context: ComparableContext, load: number, extra: Partial<AdvisoryInput> = {}) =>
    evaluate(
      [2, 9, 16].map((daysAgo) => attempt({ context, daysAgo, reps: context.band.kind === 'fixed' ? [5, 5, 5] : [12, 12, 12], load, prescribed: load })),
      extra,
    )

  it('steps a barbell by its plates in each unit, never by a percentage', () => {
    expect(upward(SQUAT, 315).suggested).toEqual({ value: 320, unit: 'lb', per_hand: false })
    expect(upward({ ...SQUAT, unit: 'kg' }, 100).suggested).toEqual({ value: 102.5, unit: 'kg', per_hand: false })
    // An off-grid load moves to the next available step, not by 10% and not to the nearest.
    expect(upward(SQUAT, 102).suggested?.value).toBe(105)
  })

  it('steps dumbbells per hand, never as a pair total', () => {
    expect(upward(CURL, 30).suggested).toEqual({ value: 35, unit: 'lb', per_hand: true })
    expect(upward({ ...CURL, unit: 'kg' }, 12).suggested).toEqual({ value: 14, unit: 'kg', per_hand: true })
  })

  it('moves a kettlebell to the next bell that exists, and invents none past the last', () => {
    const bell: ComparableContext = { ...CURL, exerciseId: 'goblet-squat', equipment: 'kettlebells', unit: 'kg' }
    expect(upward(bell, 16).suggested).toEqual({ value: 20, unit: 'kg', per_hand: true })
    expect(upward({ ...bell, unit: 'lb' }, 35).suggested?.value).toBe(44)
    const top = upward(bell, 32)
    expect(top.kind).toBe('hold')
    expect(top.suggested?.value).toBe(32)
    expect(top.reason).toBe('increase_without_available_step')
  })

  it('steps a machine stack as a total', () => {
    const cable: ComparableContext = { ...CURL, exerciseId: 'cable-row', equipment: 'cable_machine' }
    expect(upward(cable, 100).suggested).toEqual({ value: 110, unit: 'lb', per_hand: false })
  })

  it('invents no next load for an implement whose availability is unknown (no universal 5 lb rule)', () => {
    const sandbag: ComparableContext = { ...SQUAT, exerciseId: 'sandbag-squat', equipment: 'sandbag' }
    const outcome = upward(sandbag, 100)
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested).toEqual({ value: 100, unit: 'lb', per_hand: null })
    expect(outcome.reason).toBe('increase_without_available_step')
  })

  it('invents no next load in a unit with no configured steps, and never converts units', () => {
    const steps: EquipmentStepConfig = { barbell: { kg: { kind: 'increment', increment: 2.5, perHand: false } } }
    const outcome = upward(SQUAT, 225, { steps })
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested).toEqual({ value: 225, unit: 'lb', per_hand: null })
    expect(outcome.reason).toBe('increase_without_available_step')
  })

  it('uses a caller-configured set of available loads, skipping loads that are not there', () => {
    const steps: EquipmentStepConfig = { dumbbells: { lb: { kind: 'loads', loads: [35, 10, 15, 20, 25], perHand: true } } }
    expect(upward(CURL, 25, { steps }).suggested).toEqual({ value: 35, unit: 'lb', per_hand: true })
    expect(upward(CURL, 35, { steps }).kind).toBe('hold')
  })

  it('answers the next and previous available steps exactly', () => {
    const barbell = equipmentStepsFor(ADVISORY_EQUIPMENT_STEPS, 'barbell', 'lb')
    const bells = equipmentStepsFor(ADVISORY_EQUIPMENT_STEPS, 'kettlebells', 'kg')
    expect(barbell).not.toBeNull()
    expect(bells).not.toBeNull()
    if (barbell === null || bells === null) return
    expect(nextStepAbove(barbell, 100)).toBe(105)
    expect(nextStepBelow(barbell, 100)).toBe(95)
    expect(nextStepBelow(barbell, 102)).toBe(100)
    expect(nextStepBelow(barbell, 5)).toBeNull()
    expect(nextStepAbove(bells, 23)).toBe(24)
    expect(nextStepBelow(bells, 16)).toBe(12)
    expect(nextStepBelow(bells, 8)).toBeNull()
    expect(equipmentStepsFor(ADVISORY_EQUIPMENT_STEPS, 'sandbag', 'lb')).toBeNull()
    expect(equipmentStepsFor(ADVISORY_EQUIPMENT_STEPS, 'bodyweight', 'lb')).toBeNull()
    expect(equipmentStepsFor({ barbell: { lb: { kind: 'increment', increment: 0, perHand: false } } }, 'barbell', 'lb')).toBeNull()
    expect(equipmentStepsFor({ barbell: { lb: { kind: 'loads', loads: [], perHand: false } } }, 'barbell', 'lb')).toBeNull()
  })

  it('takes its default steps from the existing OVR-01 equipment increments, with no fallback and no assisted machine', () => {
    for (const [equipment, units] of Object.entries(ADVISORY_EQUIPMENT_STEPS)) {
      for (const unit of ['lb', 'kg'] as const) {
        const steps = units[unit]
        expect(steps, `${equipment} ${unit}`).toBeDefined()
        if (steps === undefined) continue
        if (steps.kind === 'loads') expect(steps.loads).toEqual(KETTLEBELL_LADDER[unit])
        else expect(steps.increment).toBe(EQUIPMENT_INCREMENTS[equipment]?.[unit])
      }
    }
    expect(Object.keys(ADVISORY_EQUIPMENT_STEPS).sort()).toEqual(
      Object.keys(EQUIPMENT_INCREMENTS).filter((equipment) => equipment !== 'assisted_pullup_dip').sort(),
    )
    expect(ADVISORY_EQUIPMENT_STEPS.dumbbells.lb?.perHand).toBe(true)
    expect(ADVISORY_EQUIPMENT_STEPS.kettlebells.kg?.perHand).toBe(true)
    expect(ADVISORY_EQUIPMENT_STEPS.barbell.lb?.perHand).toBe(false)
  })

  it('applies a decrease on the same configured steps', () => {
    const bell: ComparableContext = { ...SQUAT, exerciseId: 'kettlebell-front-squat', equipment: 'kettlebells', unit: 'kg' }
    const fail = (daysAgo: number) =>
      attempt({ context: bell, daysAgo, reps: [3, 3, 5], load: 16, prescribed: 16, effort: ['too_hard', 'too_hard', null] })
    expect(evaluate([fail(1), fail(4)]).suggested).toEqual({ value: 12, unit: 'kg', per_hand: true })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-05 — gaps, return actuals, explicit Recovery, separate meanings
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-05 dated prior performance is kept without age-only decay', () => {
  it('holds the prior load exactly after a gap, and withholds the increase', () => {
    const outcome = evaluate([fives(30), fives(37), fives(44)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reason).toBe('hold_after_gap')
    expect(outcome.gap).toBe(true)
    expect(outcome.priorSuccessful).toMatchObject({ load: { value: 100 }, date: daysBefore(30) })
  })

  it('never decays or discards a reference for age alone', () => {
    for (const daysAgo of [22, 45, 90, 200, 400]) {
      const outcome = evaluate([fives(daysAgo, 185)])
      expect(outcome.kind, `${daysAgo} days`).toBe('hold')
      expect(outcome.suggested?.value, `${daysAgo} days`).toBe(185)
      expect(outcome.reference?.date).toBe(daysBefore(daysAgo))
    }
  })

  it('lets return actuals reassess the working load while the prior success stays dated and separate', () => {
    const outcome = evaluate([fives(2, 90, { prescribed: 100 }), fives(80, 100), fives(87, 100), fives(94, 100)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(90)
    expect(outcome.reference).toMatchObject({ load: { value: 90 }, date: daysBefore(2) })
    expect(outcome.priorSuccessful).toMatchObject({ load: { value: 100 }, date: daysBefore(80) })
    expect(outcome.lastActual).toMatchObject({ load: { value: 90 }, date: daysBefore(2) })
    expect(outcome.gap).toBe(false)
  })

  it('does not lower the held reference for one lighter session without a gap (review reading S1)', () => {
    const lighter = fives(1, 90, { prescribed: 100 })
    const outcome = evaluate([lighter, fives(4), fives(8)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reference).toMatchObject({ load: { value: 100 }, date: daysBefore(4) })
    expect(outcome.lastActual).toMatchObject({ load: { value: 90 }, date: daysBefore(1) })
    expect(outcome.reason).toBe('hold_reference')
  })

  it('withholds a fresh increase that the return actuals do not yet support', () => {
    // One return date at 100 after old upper-target dates outside the window.
    const outcome = evaluate([fives(1), fives(70), fives(77)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('withholds an increase for an explicit Recovery request, without inventing a Recovery number', () => {
    const outcome = evaluate([fives(2), fives(9), fives(16)], { recovery: true })
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
    expect(outcome.reason).toBe('increase_withheld_for_recovery')
    // Recovery does not lower, and does not reach a decision with no increase in it.
    expect(evaluate([fives(30)], { recovery: true }).suggested?.value).toBe(100)
  })

  it('keeps the load_anchors estimate as its own meaning, never read by the decision', () => {
    const attempts = [fives(2), fives(9), fives(16)]
    const without = evaluate(attempts)
    const anchor = { anchor_value: 160, unit: 'lb' as const, confidence: 'high' as const, session_count: 9, last_session_date: daysBefore(2) }
    const withAnchor = evaluate(attempts, { capacityEstimate: anchor })
    const wildAnchor = evaluate(attempts, { capacityEstimate: { ...anchor, anchor_value: 400 } })
    expect(decisionShape(withAnchor)).toEqual(decisionShape(without))
    expect(decisionShape(wildAnchor)).toEqual(decisionShape(without))
    expect(without.capacityEstimate).toBeNull()
    expect(withAnchor.capacityEstimate).toEqual({
      meaning: 'estimated_one_rep_max',
      source: 'load_anchors',
      value: 160,
      unit: 'lb',
      confidence: 'high',
      sessionCount: 9,
      lastSessionDate: daysBefore(2),
    })
  })

  it('reports prior successful load, last actual and the working reference as distinct values', () => {
    const outcome = evaluate([
      attempt({ daysAgo: 1, reps: [5, 5, 5], load: [110, 100, null], prescribed: 100 }),
      fives(4, 100),
      fives(30, 105),
    ])
    expect(outcome.lastActual).toMatchObject({ complete: false, load: null, date: daysBefore(1) })
    expect(outcome.reference).toMatchObject({ load: { value: 100 }, date: daysBefore(4) })
    expect(outcome.priorSuccessful).toMatchObject({ load: { value: 105 }, date: daysBefore(30) })
    expect(outcome.suggested?.value).toBe(100)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-06 — scope, cap misses, no mood or permission gate
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-06 excluded work, cap misses and editable guidance', () => {
  const inScope = [fives(2), fives(9), fives(16)]
  const outOf = (context: ComparableContext) =>
    evaluate(inScope.map((entry) => ({ ...entry, context })), { context })

  it('excludes Power, assisted load and unlike conditioning from the numeric algorithm', () => {
    const cases: [ComparableContext, string][] = [
      [{ ...SQUAT, role: 'skill_power' }, 'power_role'],
      [{ ...SQUAT, equipment: 'assisted_pullup_dip' }, 'assisted_load'],
      [{ ...SQUAT, format: 'circuit' }, 'conditioning_format'],
      [{ ...SQUAT, format: 'emom' }, 'conditioning_format'],
      [{ ...SQUAT, format: 'amrap' }, 'conditioning_format'],
      [{ ...SQUAT, format: 'for_time' }, 'conditioning_format'],
      [{ ...SQUAT, format: 'ladder' }, 'conditioning_format'],
      [{ ...SQUAT, role: 'conditioning' }, 'conditioning_section'],
      [{ ...SQUAT, role: 'warmup' }, 'preparation_section'],
    ]
    for (const [context, exclusion] of cases) {
      const outcome = outOf(context)
      expect(outcome.kind, exclusion).toBe('none')
      expect(outcome.suggested, exclusion).toBeNull()
      expect(outcome.reason, exclusion).toBe('out_of_scope')
      expect(outcome.exclusions, exclusion).toContain(exclusion)
      expect(outcome.observations, exclusion).toEqual([])
      expect(contextExclusions(context)).toContain(exclusion)
    }
    expect(contextExclusions(SQUAT)).toEqual([])
    expect(contextExclusions({ ...SQUAT, format: 'superset' })).toEqual([])
  })

  it('keeps top/back-off, pyramids, sequences, Power movements and conditioning ranges out through the evidence adapter', () => {
    const range = { version: 1, lower: 40, upper: 50, unit: 'lb', per_hand: true, source_version: 'range.1' } as const
    const evidence = evidenceOf(
      performed(daysBefore(2), [
        squatSection(100, [{}, {}, {}], {}, { rep_scheme: 'pyramid' }),
        squatSection(100, [{}, {}, {}], { exercise_id: 'power-clean', target_kind: 'sequence', target_value: null, target_sequence: [5, 3, 1] }),
        squatSection(100, [{}, {}, {}], { exercise_id: 'hang-clean' }),
        squatSection(100, [{}, {}, {}], { exercise_id: 'assisted-dip', equipment_used: 'assisted_pullup_dip' }),
        {
          type: 'accessory',
          blocks: [
            {
              exercises: [
                {
                  row: { exercise_id: 'kb-swing', equipment_used: 'kettlebells', load_type: 'none', load_value: null, load_range: range },
                  sets: [{ actual_reps: 5, weight: 44 }],
                },
              ],
            },
          ],
        },
        { type: 'skill_power', blocks: [{ exercises: [{ row: { exercise_id: 'box-jump-squat' }, sets: [{ actual_reps: 5, weight: 60 }] }] }] },
        { type: 'conditioning', blocks: [{ block: { structure_type: 'circuit' }, exercises: [{ row: { exercise_id: 'thruster' }, sets: [{ actual_reps: 5, weight: 65 }] }] }] },
      ]),
    )
    const { attempts, excluded } = advisoryAttempts(evidence, {
      movementPatternOf: (exerciseId) => (exerciseId === 'hang-clean' ? 'power' : 'squat'),
    })
    expect(attempts).toEqual([])
    const reasons = Object.fromEntries(excluded.map((entry) => [entry.exerciseId, entry.exclusions]))
    expect(reasons['back-squat']).toContain('top_back_off')
    expect(reasons['power-clean']).toContain('sequence_target')
    expect(reasons['hang-clean']).toEqual(['power_pattern'])
    expect(reasons['assisted-dip']).toContain('assisted_load')
    expect(reasons['kb-swing']).toContain('conditioning_range')
    expect(reasons['box-jump-squat']).toContain('power_role')
    expect(reasons['thruster']).toEqual(expect.arrayContaining(['conditioning_format', 'conditioning_section']))
  })

  it('never lowers lifting load for a cap miss or a hard conditioning piece', () => {
    const forTime: EvidenceSection = {
      type: 'conditioning',
      blocks: [
        {
          block: { structure_type: 'for_time', timer_type: 'count_up', timer_seconds: 600 },
          result: { completed_under_cap: false, elapsed_seconds: 600, effort: 'too_hard', perceived_effort: 10 },
          exercises: [{ row: { exercise_id: 'thruster', load_value: 95 }, sets: [{ actual_reps: 3, weight: 95, effort: 'too_hard' }] }],
        },
      ],
    }
    const plain = evidenceOf(...[2, 9, 16].map((daysAgo) => performed(daysBefore(daysAgo), [squatSection()])))
    const capped = evidenceOf(...[2, 9, 16].map((daysAgo) => performed(daysBefore(daysAgo), [squatSection(), forTime])))
    expect(squatOutcomeFrom(plain).kind).toBe('increase')
    expect(decisionShape(squatOutcomeFrom(capped))).toEqual(decisionShape(squatOutcomeFrom(plain)))
  })

  it('never lowers lifting load for ordinary difficulty', () => {
    const hardDay = (daysAgo: number) => attempt({ daysAgo, reps: [5, 4, 3], load: 100, prescribed: 100, effort: 'about_right' })
    const outcome = evaluate([hardDay(1), hardDay(4), hardDay(8), fives(12)])
    expect(outcome.kind).toBe('hold')
    expect(outcome.suggested?.value).toBe(100)
  })

  it('substitutes no mood, note or numeric RPE for Effort', () => {
    const quiet = evidenceOf(...[2, 9, 16].map((daysAgo) => performed(daysBefore(daysAgo), [squatSection()])))
    const loud = evidenceOf(
      ...[2, 9, 16].map((daysAgo) =>
        performed(
          daysBefore(daysAgo),
          [squatSection(100, [{ rpe: 10 }, { rpe: 9.5 }, { rpe: 10 }], { exercise_notes: 'brutal, drop it to 80' })],
          { mood: 1, session_notes: 'Terrible day, everything felt too hard' },
        ),
      ),
    )
    expect(decisionShape(squatOutcomeFrom(loud))).toEqual(decisionShape(squatOutcomeFrom(quiet)))
    for (const entry of advisoryAttempts(loud).attempts) {
      for (const set of entry.sets) expect(Object.keys(set).sort()).toEqual(['effort', 'id', 'load', 'reps', 'revision', 'setNumber'])
    }
  })

  it('states every suggestion as editable guidance, with no permission, compliance or questionnaire gate', () => {
    const outcomes = [
      evaluate([fives(2), fives(9), fives(16)]),
      evaluate([attempt({ context: CURL, daysAgo: 1, reps: [10, 9, 8], load: 30, prescribed: 25 })]),
      evaluate([fives(30)]),
      evaluate([]),
    ]
    for (const outcome of outcomes) {
      expect(outcome.guidance).toBe('editable')
      for (const key of Object.keys(outcome)) {
        expect(key).not.toMatch(/permi|complian|allow|lock|require|question|reason_prompt|mood/i)
      }
    }
    // An athlete who logs something other than the suggestion is read, never refused.
    expect(outcomes[1].kind).toBe('recognized_higher_actual')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-012-07 — one versioned decision with its evidence identity
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-012-07 every decision records its policy version, evidence identity and kind', () => {
  const failing = (daysAgo: number) =>
    attempt({ daysAgo, reps: [4, 3, 5], load: 100, prescribed: 100, effort: ['too_hard', 'too_hard', null] })
  const byKind = {
    increase: [fives(2), fives(9), fives(16)],
    hold: [fives(2)],
    decrease: [failing(1), failing(5)],
    recognized_higher_actual: [fives(1, 110, { prescribed: 100 })],
    none: [attempt({ daysAgo: 1, reps: [5, 5, 5], load: null })],
  } as const

  it('produces each of the five kinds as a valid TASK-002 decision', async () => {
    for (const [kind, attempts] of Object.entries(byKind)) {
      const { outcome, decision } = await decideAdvisoryLoad({ context: SQUAT, attempts, asOf: AS_OF, sourceRevision: 7 })
      expect(outcome.kind, kind).toBe(kind)
      expect(advisoryDecisionSchema.parse(decision), kind).toEqual(decision)
      expect(decision.rule_version).toBe(ADVISORY_POLICY_VERSION)
      expect(decision.kind).toBe(kind)
      expect(decision.suggested).toEqual(outcome.suggested)
      expect(decision.evidence.context_key).toBe(advisoryContextKey(SQUAT))
      expect(decision.evidence.source_revision).toBe(7)
      expect(decision.evidence.digest).toBe(await evidenceDigest(outcome.observations))
      expect(isCurrentAdvisoryDecision(decision)).toBe(true)
    }
    expect(ADVISORY_POLICY.version).toBe(ADVISORY_POLICY_VERSION)
    expect(isCurrentAdvisoryDecision({ rule_version: 'v4-advisory-load.0' })).toBe(false)
  })

  it('identifies the evidence by the observations it read and their revisions: a correction moves it, a replay does not', async () => {
    const attempts = [fives(2), fives(9), fives(16)]
    const first = await decideAdvisoryLoad({ context: SQUAT, attempts, asOf: AS_OF })
    const replay = await decideAdvisoryLoad({ context: SQUAT, attempts: [...attempts].reverse(), asOf: AS_OF })
    expect(replay).toEqual(first)
    expect(first.outcome.observations).toHaveLength(9)

    const corrected = attempts.map((entry, index) =>
      index === 1 ? { ...entry, sets: entry.sets.map((set) => (set.setNumber === 2 ? { ...set, revision: 2 } : set)) } : entry,
    )
    const after = await decideAdvisoryLoad({ context: SQUAT, attempts: corrected, asOf: AS_OF })
    expect(after.decision.kind).toBe('increase')
    expect(after.decision.evidence.digest).not.toBe(first.decision.evidence.digest)
    expect(first.decision.evidence.source_revision).toBeNull()
  })

  it('reads only its own context: other movements, units and bands are neither decided on nor identified', async () => {
    const own = [fives(2), fives(9), fives(16)]
    const others = [
      fives(3, 100, { context: { ...SQUAT, unit: 'kg' } }),
      fives(4, 100, { context: { ...SQUAT, band: { kind: 'fixed', reps: 3 } } }),
      fives(5, 100, { context: { ...SQUAT, format: 'superset' } }),
      fives(6, 100, { context: { ...SQUAT, role: 'accessory' } }),
      fives(7, 100, { context: { ...SQUAT, exerciseId: 'front-squat' } }),
    ]
    const alone = await decideAdvisoryLoad({ context: SQUAT, attempts: own, asOf: AS_OF })
    const mixed = await decideAdvisoryLoad({ context: SQUAT, attempts: [...others, ...own], asOf: AS_OF })
    expect(mixed).toEqual(alone)
    expect(new Set([SQUAT, ...others.map((entry) => entry.context)].map(advisoryContextKey)).size).toBe(6)
  })

  it('is the decision every consumer stores and reads: prepared context, generation input and accepted provenance', async () => {
    const { outcome, decision } = await decideAdvisoryLoad({ context: CURL, attempts: [attempt({ context: CURL, daysAgo: 1, reps: [10, 9, 8], load: 30, prescribed: 25 })], asOf: AS_OF, sourceRevision: 3 })
    expect(decision.kind).toBe('recognized_higher_actual')
    const reference = outcome.reference
    expect(reference).not.toBeNull()
    if (reference === null) return
    const payload = movementContextPayloadSchema.parse({
      version: 1,
      role: 'accessory',
      structure_type: 'standard',
      evidence: { first_date: reference.date, last_date: reference.date, session_count: 1, complete_attempt_count: 1, observation_count: outcome.observations.length },
      reference: { load: reference.load, reps: reference.reps, date: reference.date },
      decision,
      conditioning_range: null,
    })
    expect(payload.decision).toEqual(decision)
    compactTrainingContextSchema.parse({
      version: 1,
      summary: null,
      movements: [{ exercise_id: 'dumbbell-curl', equipment: 'dumbbells', status: 'ready', role: 'accessory', reference: payload.reference, decision, conditioning_range: null }],
    })
    const accepted: LoadRecommendation = loadRecommendationSchema.parse({
      version: 1,
      decision,
      accepted: { source: 'suggestion', load: decision.suggested },
    })
    expect(accepted.decision).toEqual(decision)
  })

  it('builds the same decision from a digest the caller already holds, and refuses one with no identity', async () => {
    const attempts = [fives(2)]
    const outcome = evaluate(attempts)
    const digest = await evidenceDigest(outcome.observations)
    const decided = await decideAdvisoryLoad({ context: SQUAT, attempts, asOf: AS_OF, sourceRevision: 4 })
    expect(advisoryDecisionOf(outcome, { digest, sourceRevision: 4 })).toEqual(decided.decision)
    expect(advisoryDecisionOf(outcome, { digest: null, sourceRevision: 4 }).evidence).toEqual({
      context_key: advisoryContextKey(SQUAT),
      source_revision: 4,
      digest: null,
    })
    expect(() => advisoryDecisionOf(outcome, { digest: null, sourceRevision: null })).toThrow()
  })

  it('is deterministic and pure: same input, same answer; inputs untouched; no clock or randomness read', () => {
    const attempts = deepFreeze([fives(2), fives(9), fives(16), failing(30)])
    expect(evaluate(attempts)).toEqual(evaluate(attempts))
    expect(() => evaluateAdvisoryPolicy({ context: SQUAT, attempts, asOf: '2026-13-40' })).toThrow(RangeError)
    // Evidence dated after the evaluation date has not happened yet.
    expect(evaluate([fives(-3), fives(-10), fives(2)]).kind).toBe('hold')

    const source = readFileSync(resolve(import.meta.dirname, 'v4-advisory-policy.ts'), 'utf8')
    expect(source).not.toMatch(/Date\.now|new Date\(\)|Math\.random|performance\.now/)
    // A separate meaning: the load_anchors estimate and its arithmetic are not used here.
    expect(source).not.toMatch(/from '\.\/(anchors|progression|load-suggestions|anchor-queries)'/)
    expect(source).not.toMatch(/invertAnchor|suggestLoad|SAFETY_CLAMP|stalenessOf|DECAY_|e1rm|epley/i)
  })

  it('groups TASK-008 evidence into comparable contexts and decides each one end to end', async () => {
    const evidence = evidenceOf(
      ...[2, 9, 16].map((daysAgo) =>
        performed(daysBefore(daysAgo), [
          squatSection(),
          {
            type: 'accessory',
            blocks: [
              {
                exercises: [
                  {
                    row: { exercise_id: 'dumbbell-curl', equipment_used: 'dumbbells', target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_value: 25 },
                    sets: [{ actual_reps: 10, weight: 25 }, { actual_reps: 9, weight: 25 }, { actual_reps: 9, weight: 25, effort: 'about_right' }],
                  },
                ],
              },
            ],
          },
        ]),
      ),
      performed(daysBefore(4), [squatSection(60, [{}, {}, {}])], { is_deload: true }),
      performed(daysBefore(5), [squatSection(60, [{}, {}, {}])], { request_meaning: { version: 1, program: 'balanced', program_source: 'default', recovery: true, intensity_meaning: 'conditioning_demand', policy_version: 'v4-composition.1' } }),
    )
    const { attempts, excluded } = advisoryAttempts(evidence)
    expect(excluded.map((entry) => entry.exclusions)).toEqual(
      expect.arrayContaining([expect.arrayContaining(['deload_session']), expect.arrayContaining(['recovery_session'])]),
    )
    const contexts = advisoryContexts(attempts)
    expect(contexts.map((entry) => entry.key)).toEqual([advisoryContextKey(CURL), advisoryContextKey(SQUAT)].sort())

    const decided = await Promise.all(
      contexts.map((entry) => decideAdvisoryLoad({ context: entry.context, attempts: entry.attempts, asOf: AS_OF })),
    )
    const squat = decided.find((entry) => entry.outcome.contextKey === advisoryContextKey(SQUAT))
    const curl = decided.find((entry) => entry.outcome.contextKey === advisoryContextKey(CURL))
    // Recovery and deload sets at 60 lb neither count nor lower the 100 lb reference.
    expect(squat?.decision).toMatchObject({ kind: 'increase', suggested: { value: 105, unit: 'lb', per_hand: false } })
    expect(squat?.outcome.reference?.load.value).toBe(100)
    expect(curl?.decision).toMatchObject({ kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true } })
    // The accepted target is read from the prescription: a legacy absolute target in the set unit.
    expect(attempts.find((entry) => entry.context.exerciseId === 'back-squat')?.prescribedLoad).toEqual({ value: 100, unit: 'lb' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Superset rounds (2026-12-09): three logged rounds are a complete attempt
// ─────────────────────────────────────────────────────────────────────────────

describe('Superset rounds: a superset member with no sets is a complete attempt after its rounds', () => {
  const SUPERSET_CURL: ComparableContext = { ...CURL, format: 'superset' }

  /** The V4 accessory shape: `rounds` on the superset, the curl's own `sets` as given. */
  function curlSuperset(rounds: number | null, sets: number | null): EvidenceSection {
    return {
      type: 'accessory',
      blocks: [
        {
          block: { structure_type: 'superset', rounds, round_rest_seconds: 60 },
          exercises: [
            {
              row: { exercise_id: 'dumbbell-curl', equipment_used: 'dumbbells', sets, target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_value: 25 },
              sets: [{ actual_reps: 12, weight: 25 }, { actual_reps: 12, weight: 25 }, { actual_reps: 12, weight: 25 }],
            },
          ],
        },
      ],
    }
  }

  const outcomeOf = (rounds: number | null, sets: number | null) => {
    const { attempts } = advisoryAttempts(evidenceOf(...[2, 9, 16].map((daysAgo) => performed(daysBefore(daysAgo), [curlSuperset(rounds, sets)]))))
    return { attempts, outcome: evaluateAdvisoryPolicy({ context: SUPERSET_CURL, attempts, asOf: AS_OF }) }
  }

  it('reads three logged rounds of `rounds: 3`, `sets: null` as three complete intended sets', () => {
    const { attempts, outcome } = outcomeOf(3, null)

    expect(attempts.map((entry) => entry.intendedSets)).toEqual([3, 3, 3])
    expect(outcome.kind).toBe('increase')
    expect(outcome.suggested).toEqual({ value: 30, unit: 'lb', per_hand: true })
    // The same work written with the member's sets stated decides the same.
    expect(decisionShape(outcomeOf(3, 3).outcome)).toEqual(decisionShape(outcome))
  })

  it('keeps a member’s own sets as its intended sets', () => {
    const { attempts, outcome } = outcomeOf(3, 4)

    expect(attempts.map((entry) => entry.intendedSets)).toEqual([4, 4, 4])
    // Three of four stated sets is not a complete attempt.
    expect(outcome.kind).not.toBe('increase')
  })

  it('states no intended sets where neither the member nor the superset says how many', () => {
    const { attempts, outcome } = outcomeOf(null, null)

    expect(attempts.map((entry) => entry.intendedSets)).toEqual([null, null, null])
    expect(outcome.kind).not.toBe('increase')
  })
})
