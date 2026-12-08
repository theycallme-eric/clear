/**
 * V4 TASK-019 (REQ-019, JOURNEY-012) — the representative, non-personal
 * fixture athlete the end-to-end adaptive-loop proof (`e2e/v4/task-019-adaptive-loop.spec.ts`)
 * builds on the disposable backend, and the same plan read offline.
 *
 * One plan drives both readings, so what the live proof expects is what the
 * shipped derivation and engine say about exactly this history:
 *
 *   · **live** — `loopAcceptance` is the acceptance `persist_session` saves, and
 *     each planned set is one `mutate_set_observation` insert through the
 *     product's own writers (`createWorkoutClients`), completed with the
 *     prepared-context refresh in the saving call (TASK-012);
 *   · **offline** — `loopPerformed` is the same session as `session_as_performed`
 *     answers it, for TASK-008's derivation and TASK-011's engine
 *     (`preparedContextRecords`), with no database.
 *
 * The history, dated back from the proof's own day (`today`), all Home-gym
 * work in lb unless said otherwise:
 *
 *   S1  40 days ago  three point row 3 × 12 at 35 lb per hand (Effort about right) and
 *                    kettlebell goblet squat 3 × 10 at 26 lb — before a 28-day gap.
 *   S2  12 days ago  the row 3 × 12 at 25 lb (the return after the gap reassesses the
 *                    reference to 25); the DB incline press partial and unmeasured
 *                    (10 reps at 40, then a set with nothing measured, then no third
 *                    set); the goblet squat 3 × 10 at 26; and, at a travel gym in kg,
 *                    a barbell superset — bench press 3 × 12 at 40 kg about right, its
 *                    partner barbell row 10 and 10 at 35 kg too hard and omitted in
 *                    round 3.
 *   S3   8 days ago  the row 3 × 12 at 25; the press a zero (0 reps at 40, too hard), a
 *                    set with no Effort (8 at 40) and a set with a weight but no reps;
 *                    the goblet squat 3 × 10 at 26 (its third upper-target date: an
 *                    increase to the next kettlebell, 35 lb, not +5); the superset's
 *                    bench 3 × 12 at 40 kg with its partner omitted altogether.
 *   S4   4 days ago  conditioning only: a three-round circuit (a 50 lb dumbbell farmers
 *                    carry, mountain climbers, jump rope) measured at 20 minutes of a
 *                    30-minute request — an incomparable result that informs the
 *                    session summary (66.7%, substantial) and touches no lifting record.
 *   S5   yesterday   the row (its accepted target: the stored hold, 25 lb per hand) and
 *                    the press — accepted and started, left active for the browser,
 *                    where the athlete logs, clears, corrects and finishes it.
 *
 * Expected, and asserted offline by the spec before anything is written: after
 * S4 the row holds 25, the goblet squat increases to 35 (kettlebell step), the
 * bench holds 40 kg (barbell, a total), the partner row and the press have no
 * number (incomplete evidence) and no conditioning movement has a record; after
 * S5 as finished (3 × 12 at 25) the row increases to 30 lb per hand (dumbbell
 * step) — and only because the clear and the correction are read: S5 as first
 * logged (a 45 lb set 1 never cleared, set 2 at 20) holds 25.
 */
import type { Enums } from '../data/database.types'
import {
  CONTRACT_VERSION,
  sessionAcceptanceSchema,
  type ExerciseSetLogRow,
  type PerformedEvidence,
  type Prescription,
  type SessionAcceptance,
  type WorkoutBlock,
  type WorkoutExerciseRow,
  type WorkoutSection,
} from '../state/schemas'
import type { SetObservationValues } from '../state/set-observation-mutation'
import { performedSession, type FixtureSection } from './v4-prepared-context-fixtures'
import { PRESS, ROW } from './v4-target-fixtures'

type SectionType = Enums<'section_type'>
type SetEffort = Enums<'set_effort'>
type WeightUnit = Enums<'weight_unit'>

export const LOOP_TITLE = 'V4 TASK-019 adaptive loop'

/** One logged set as planned: what the athlete entered. */
export interface PlannedSet {
  readonly reps?: number | null
  readonly weight?: number | null
  /** The unit the set was logged in; lb when not said. */
  readonly unit?: WeightUnit
  readonly effort?: SetEffort | null
  readonly seconds?: number | null
}

export interface PlannedMovement {
  readonly prescription: Prescription
  /** Index i is set number i + 1; `null` is a set never logged (omitted or absent). */
  readonly sets: readonly (PlannedSet | null)[]
}

export interface PlannedBlock {
  readonly block: Omit<WorkoutBlock, 'exercises'>
  readonly movements: readonly PlannedMovement[]
  /** The block's own result (a circuit's rounds and measured clock). */
  readonly result?: { readonly roundsCompleted: number; readonly elapsedSeconds: number }
}

export interface PlannedSection {
  readonly type: SectionType
  readonly title: string
  readonly blocks: readonly PlannedBlock[]
}

export interface PlannedSession {
  readonly label: string
  readonly daysAgo: number
  readonly focus: Enums<'session_focus'>
  readonly minutes: number
  readonly sections: readonly PlannedSection[]
}

// ─────────────────────────────────────────────────────────────────────────────
// Dates
// ─────────────────────────────────────────────────────────────────────────────

/** `YYYY-MM-DD`, `days` before `today`. */
export function daysBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

/** Today's training day in UTC (the proof runs its browser in UTC). */
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

// ─────────────────────────────────────────────────────────────────────────────
// Prescriptions
// ─────────────────────────────────────────────────────────────────────────────

const standard = {
  structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
  round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
} as const satisfies Omit<WorkoutBlock, 'exercises'>

/** An accessory lift in an 8–12 band, three sets, as Review composes them (2 RIR). */
function range812(exerciseId: string, equipment: string, overrides: Partial<Prescription> = {}): Prescription {
  return {
    exercise_id: exerciseId,
    equipment,
    session_function: 'accessory',
    anchor_relationship: 'complementary',
    modality: 'reps',
    sets: 3,
    target_kind: 'range',
    target_value: null,
    target_min: 8,
    target_max: 12,
    target_sequence: null,
    per_side: false,
    distance_unit: null,
    rest_seconds: 75,
    tempo: null,
    load_type: 'rir',
    load_value: 2,
    is_interval_exercise: false,
    ...overrides,
  } as Prescription
}

/** The supported movement of the journey (TASK-014's row): Accessory, dumbbells, 3 × 8–12. */
export const rowRx = (): Prescription => range812(ROW.exerciseId, ROW.equipment)
/** The movement with only partial, zero and unmeasured evidence. */
export const pressRx = (): Prescription => range812(PRESS.exerciseId, PRESS.equipment)

export const GOBLET = {
  exerciseId: 'goblet-squat',
  equipment: 'kettlebells',
  contextKey: 'movement|goblet-squat|kettlebells|accessory|standard|lb|fixed:10',
} as const
const gobletRx = (): Prescription =>
  range812(GOBLET.exerciseId, GOBLET.equipment, { target_kind: 'fixed', target_value: 10, target_min: null, target_max: null } as Partial<Prescription>)

export const BENCH = {
  exerciseId: 'bench-press',
  equipment: 'barbell',
  contextKey: 'movement|bench-press|barbell|accessory|superset|kg|range:8-12',
} as const
export const PARTNER = {
  exerciseId: 'barbell-row',
  equipment: 'barbell',
  contextKey: 'movement|barbell-row|barbell|accessory|superset|kg|range:8-12',
} as const
const supersetBlock = { ...standard, structure_type: 'superset', rounds: 3, round_rest_seconds: 90 } as const

/** Everything conditioning: a timed circuit member, no sets of its own. */
function conditioningRx(exerciseId: string, equipment: string, overrides: Partial<Prescription> = {}): Prescription {
  return {
    exercise_id: exerciseId,
    equipment,
    session_function: 'conditioning',
    anchor_relationship: 'neutral',
    modality: 'time',
    sets: null,
    target_kind: 'fixed',
    target_value: 40,
    target_min: null,
    target_max: null,
    target_sequence: null,
    per_side: false,
    distance_unit: null,
    rest_seconds: null,
    tempo: null,
    load_type: 'bodyweight',
    load_value: null,
    is_interval_exercise: true,
    ...overrides,
  } as Prescription
}

export const CONDITIONING_MOVEMENTS = ['farmers-carry', 'mountain-climbers', 'jump-rope'] as const

// ─────────────────────────────────────────────────────────────────────────────
// The history
// ─────────────────────────────────────────────────────────────────────────────

const lb = (reps: number | null, weight: number | null, effort: SetEffort | null = 'about_right'): PlannedSet => ({ reps, weight, effort })
const kg = (reps: number, weight: number, effort: SetEffort | null = 'about_right'): PlannedSet => ({ reps, weight, unit: 'kg', effort })
const three = (set: PlannedSet) => [set, set, set]

const accessory = (blocks: readonly PlannedBlock[]): PlannedSection => ({ type: 'accessory', title: 'Accessories', blocks })
const single = (movement: PlannedMovement): PlannedBlock => ({ block: standard, movements: [movement] })

/** S1–S4, oldest first: completed before the browser opens. */
export function loopHistory(): readonly PlannedSession[] {
  return [
    {
      label: 'S1',
      daysAgo: 40,
      focus: 'upper_body',
      minutes: 45,
      sections: [accessory([
        single({ prescription: rowRx(), sets: three(lb(12, 35)) }),
        single({ prescription: gobletRx(), sets: three(lb(10, 26)) }),
      ])],
    },
    {
      label: 'S2',
      daysAgo: 12,
      focus: 'upper_body',
      minutes: 45,
      sections: [accessory([
        single({ prescription: rowRx(), sets: three(lb(12, 25)) }),
        // Partial and unmeasured: one measured set, one with nothing measured, no third.
        single({ prescription: pressRx(), sets: [lb(10, 40), {}, null] }),
        single({ prescription: gobletRx(), sets: three(lb(10, 26)) }),
        {
          block: supersetBlock,
          movements: [
            { prescription: range812(BENCH.exerciseId, BENCH.equipment, { rest_seconds: 0 }), sets: three(kg(12, 40)) },
            // The partner's own weight and Effort, and omitted in round 3.
            { prescription: range812(PARTNER.exerciseId, PARTNER.equipment, { rest_seconds: 0 }), sets: [kg(10, 35, 'too_hard'), kg(10, 35, 'too_hard'), null] },
          ],
        },
      ])],
    },
    {
      label: 'S3',
      daysAgo: 8,
      focus: 'upper_body',
      minutes: 45,
      sections: [accessory([
        single({ prescription: rowRx(), sets: three(lb(12, 25)) }),
        // A zero, a set with no Effort, and a weight with no reps.
        single({ prescription: pressRx(), sets: [lb(0, 40, 'too_hard'), lb(8, 40, null), { weight: 40, reps: null, effort: null }] }),
        single({ prescription: gobletRx(), sets: three(lb(10, 26)) }),
        {
          block: supersetBlock,
          movements: [
            { prescription: range812(BENCH.exerciseId, BENCH.equipment, { rest_seconds: 0 }), sets: three(kg(12, 40)) },
            // The partner omitted altogether.
            { prescription: range812(PARTNER.exerciseId, PARTNER.equipment, { rest_seconds: 0 }), sets: [null, null, null] },
          ],
        },
      ])],
    },
    {
      label: 'S4',
      daysAgo: 4,
      focus: 'full_body',
      minutes: 30,
      sections: [{
        type: 'conditioning',
        title: 'Conditioning',
        blocks: [{
          block: { ...standard, structure_type: 'circuit', rounds: 3, round_rest_seconds: 60 },
          movements: [
            { prescription: conditioningRx('farmers-carry', 'dumbbells', { load_type: 'absolute', load_value: 50 }), sets: three({ seconds: 40, weight: 50 }) },
            { prescription: conditioningRx('mountain-climbers', 'bodyweight'), sets: three({ seconds: 40 }) },
            { prescription: conditioningRx('jump-rope', 'bodyweight'), sets: three({ seconds: 40 }) },
          ],
          result: { roundsCompleted: 3, elapsedSeconds: 1200 },
        }],
      }],
    },
  ]
}

/** S5 as composed: the row and the press, each its own standard block (TASK-014's accessory section). */
export function loopActiveSession(): PlannedSession {
  return {
    label: 'S5',
    daysAgo: 1,
    focus: 'upper_body',
    minutes: 30,
    sections: [accessory([single({ prescription: rowRx(), sets: [] }), single({ prescription: pressRx(), sets: [] })])],
  }
}

/** The row's sets in S5 as the athlete leaves them: three of 12 at 25 lb, about right. */
export const S5_FINAL_ROW: readonly PlannedSet[] = three(lb(12, 25))
/**
 * The row's sets in S5 as first logged, before the clear and the correction:
 * a 45 lb set 1 (cleared, then set 1 logged again at 25) and set 2 at 20
 * (corrected to 25). Offline the uncleared set 1 is the duplicate set number.
 */
export const S5_FIRST_ROW = { set1: lb(12, 45), relogged1: lb(12, 25), set2: lb(12, 20), set3: lb(12, 25) } as const

/** B's own history: one session of the same row context at 20 lb, two days ago. */
export function isolationSession(): PlannedSession {
  return {
    label: 'B1',
    daysAgo: 2,
    focus: 'upper_body',
    minutes: 30,
    sections: [accessory([single({ prescription: rowRx(), sets: three(lb(12, 20)) })])],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The two readings of one planned session
// ─────────────────────────────────────────────────────────────────────────────

function sectionOf(section: PlannedSection): WorkoutSection {
  return {
    section_type: section.type,
    section_title: section.title,
    section_notes: null,
    blocks: section.blocks.map((block) => ({ ...block.block, exercises: block.movements.map((movement) => movement.prescription) })),
  }
}

/** What `persist_session` saves for a planned session on its training day. */
export function loopAcceptance(plan: PlannedSession, today: string): SessionAcceptance {
  return sessionAcceptanceSchema.parse({
    date: daysBefore(today, plan.daysAgo),
    location_id: null,
    session_focus: plan.focus,
    goal_preset: 'balanced',
    requested_duration_mins: plan.minutes,
    effective_duration_target_mins: plan.minutes,
    computed_duration_mins: plan.minutes - 1,
    requested_intensity: 6,
    effective_intensity: 6,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.9.0',
    contract_version: CONTRACT_VERSION,
    is_deload: false,
    workout: {
      title: `${LOOP_TITLE} ${plan.label}`,
      overview: null,
      estimated_duration_mins: plan.minutes - 1,
      sections: plan.sections.map(sectionOf),
    },
  })
}

/** The values one planned set is logged with (`mutate_set_observation`'s `p_values`). */
export function setValues(set: PlannedSet): SetObservationValues {
  return {
    actual_reps: set.reps ?? null,
    actual_duration_seconds: set.seconds ?? null,
    actual_distance: null,
    actual_distance_unit: null,
    weight: set.weight ?? null,
    weight_unit: set.unit ?? 'lb',
    effort: set.effort ?? null,
  }
}

function performedRow(prescription: Prescription, logged: boolean): Partial<WorkoutExerciseRow> {
  return {
    exercise_id: prescription.exercise_id,
    equipment_used: prescription.equipment,
    modality: prescription.modality,
    sets: prescription.sets,
    target_kind: prescription.target_kind,
    target_value: prescription.target_value,
    target_min: prescription.target_min,
    target_max: prescription.target_max,
    target_sequence: prescription.target_sequence,
    per_side: prescription.per_side,
    distance_unit: prescription.distance_unit,
    rest_seconds: prescription.rest_seconds,
    tempo: prescription.tempo,
    load_type: prescription.load_type,
    load_value: prescription.load_value,
    is_interval_exercise: prescription.is_interval_exercise,
    load_range: prescription.load_range ?? null,
    load_recommendation: prescription.load_recommendation ?? null,
    execution_status: logged ? 'completed' : 'not_started',
  } as Partial<WorkoutExerciseRow>
}

function performedSet(set: PlannedSet, setNumber: number): Partial<ExerciseSetLogRow> {
  return { set_number: setNumber, ...setValues(set) } as Partial<ExerciseSetLogRow>
}

/**
 * The planned session as `session_as_performed` answers it once completed.
 * `rows` replaces a movement's sets by exercise id (S5 as finished, or as first
 * logged); each entry is `[setNumber, set]`, so a duplicated set number can be
 * stated.
 */
export function loopPerformed(
  plan: PlannedSession,
  today: string,
  rows: Readonly<Record<string, readonly (readonly [number, PlannedSet])[]>> = {},
): PerformedEvidence {
  const sections: FixtureSection[] = plan.sections.map((section) => ({
    type: section.type,
    blocks: section.blocks.map((block) => ({
      block: block.block,
      result: block.result === undefined ? null : { rounds_completed: block.result.roundsCompleted, elapsed_seconds: block.result.elapsedSeconds },
      exercises: block.movements.map((movement) => {
        const sets = rows[movement.prescription.exercise_id] ??
          movement.sets.flatMap((set, index) => (set === null ? [] : [[index + 1, set] as const]))
        return {
          row: performedRow(movement.prescription, sets.length > 0),
          sets: sets.map(([setNumber, set]) => performedSet(set, setNumber)),
        }
      }),
    })),
  }))
  return performedSession(daysBefore(today, plan.daysAgo), sections, {
    session_focus: plan.focus,
    requested_duration_mins: plan.minutes,
    effective_duration_target_mins: plan.minutes,
    computed_duration_mins: plan.minutes - 1,
    title: `${LOOP_TITLE} ${plan.label}`,
  })
}
