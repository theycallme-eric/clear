/**
 * Workout v4 TASK-008 (REQ-010; AC-V4-010-01 … 04) — confirmed observation
 * evidence, derived from `session_as_performed` and from nothing else.
 *
 * The data half is `src/data/v4-observation-reader.ts`: it reads a bounded
 * window of the user's completed sessions under RLS through existing reads and
 * hands the payloads here. This module is pure and React-free. It writes
 * nothing, and no writer or logging path exists for it to call: every value it
 * returns was written by the existing writers (`mutate_set_observation`,
 * `block_results`, `block_movement_results`, `mark_rest_day`, the debrief and
 * the movement note — TASK-030's matrix, `docs/specs/LOGGING_FIELD_CONTRACT.md`).
 *
 * What it adds over `anchor_evidence` (OVR-01a, unchanged): the categorical
 * per-set Effort, each observation's correction identity (migration 28's
 * `mutation_revision` and `last_mutation_id`), the block structure and range
 * context, and the observations `anchor_evidence` drops (warm-ups, timed and
 * distance sets, timed results, superseded prescriptions) — returned with the
 * reason they are not capacity evidence rather than silently removed. The
 * anchor's own rule set (warm-up, deload, recovery, superseded, bodyweight,
 * non-reps) is kept as named exclusions, so nothing that could not move an
 * anchor becomes comparable load evidence here.
 *
 * Rules it keeps (BRIEF §4–§5; LOGGING-AND-ADAPTATION; LOGGING_FIELD_CONTRACT §1):
 *
 *   · **Final confirmed revision only.** A set log row *is* its latest
 *     confirmed revision: a correction rewrote it, a clear deleted it (its
 *     receipt stays private to `set_observation_mutations`), and an exact retry
 *     was answered `replayed` without a second row. So every row is read once,
 *     with its revision; superseded values, cleared sets and retries never add
 *     work. A local draft or a queued, unconfirmed entry is never read.
 *   · **Null, zero, unmeasured and absent are four answers.** A null column was
 *     not recorded; `0` is a measurement; a row with no measurement is a set
 *     performed and not measured; a set number with no row is absent. Nothing
 *     is filled from a target, a load value, a range, a timer or a rest.
 *   · **Effort is a category.** It is read beside, never into, the historical
 *     numeric RPE, and nothing here produces an RPE, an e1RM or a score.
 *   · **The 16 logging contexts stay distinct** (`OBSERVATION_CONTEXTS`, bound
 *     to TASK-030's moment ids by test). Rehearsal and warm-up sets are not
 *     working-capacity evidence; circuit, EMOM, AMRAP, For Time and ladder work
 *     is never comparable lifting-load evidence; a circuit's set ordinal is not
 *     a round; notes, feedback and rest days are not measurements.
 *   · **Performed time is measured time.** A block's scheduled clock is kept as
 *     the prescription's; a skipped, unrecorded, partial or earlier-finished
 *     block counts only the time it recorded, and an EMOM's assumed schedule is
 *     said to be assumed.
 *
 * Contract: this header, `docs/journal/workout-v4-20261203/TASK-008.md`.
 */
import type { Enums } from '../data/database.types'
import { loadApplies } from '../data/refinement-logging-rules'
import { isLadderScheme } from './ladder'
import { statedSets, type SetCountBlock } from './prescription'
import { programOfSession } from './program'
import type {
  BlockMovementResultRow,
  BlockResultRow,
  ExerciseSetLogRow,
  PerformedEvidence,
  RestDayRow,
  WorkoutBlockRow,
  WorkoutExerciseRow,
} from './schemas'
import { prescriptionLineage, type PrescriptionLineage } from './session-detail'
import {
  acceptedTargetOf,
  prescribedLoadTarget,
  requestMeaningOf,
  type AcceptedTargetReading,
  type PrescribedLoadTarget,
  type RequestMeaningReading,
} from './v4-contracts'

type SectionType = Enums<'section_type'>
type WeightUnit = Enums<'weight_unit'>
type DistanceUnit = Enums<'distance_unit'>
type SetEffort = Enums<'set_effort'>

// ─────────────────────────────────────────────────────────────────────────────
// The 16 logging contexts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The 16 logging contexts, by TASK-030's stable moment ids and in its order
 * (`LOGGING_MOMENT_IDS`; the test keeps the two lists equal). Restated rather
 * than imported because the matrix module stays out of the shipped graph.
 */
export const OBSERVATION_CONTEXTS = [
  'anchor',
  'other-lift',
  'timed-movement',
  'distance-movement',
  'extra-set',
  'set-correction',
  'superset',
  'circuit-round',
  'circuit-movement',
  'movement-note',
  'workout-feedback',
  'rest-day',
  'emom',
  'amrap',
  'for_time',
  'ladder',
] as const

export type ObservationContext = (typeof OBSERVATION_CONTEXTS)[number]

/** Where the reader returns a context's values. */
export type EvidenceSource =
  | 'set'
  | 'set-revision'
  | 'block-result'
  | 'movement-result'
  | 'prescription-note'
  | 'session-feedback'
  | 'rest-day'

/** Where a context's round identity comes from, if anywhere. */
export type RoundIdentity =
  /** No round: a set number is a set, an ordinal is an ordinal. */
  | 'none'
  /** A superset writes each round's sets at the round's number. */
  | 'set_number'
  /** The block's own recorded outcome stamped the round on the row (MIG-B). */
  | 'recorded_round'
  /** A recorded count of rounds for the whole block. */
  | 'block_count'

export interface ContextTreatment {
  readonly sources: readonly EvidenceSource[]
  /** Whether a value here is a measurement at all. */
  readonly measurement: boolean
  /** The ceiling: whether anything in this context can be working-capacity evidence. */
  readonly workingCapacity: boolean
  /** The ceiling: whether anything here can be comparable lifting-load evidence. */
  readonly comparableLoad: boolean
  readonly round: RoundIdentity
}

const SET_WORK: ContextTreatment = { sources: ['set'], measurement: true, workingCapacity: true, comparableLoad: true, round: 'none' }
const UNLIKE_SET_WORK: ContextTreatment = { ...SET_WORK, comparableLoad: false }
const TIMED_RESULT: ContextTreatment = {
  sources: ['block-result', 'movement-result'],
  measurement: true,
  workingCapacity: false,
  comparableLoad: false,
  round: 'recorded_round',
}
const NOT_A_MEASUREMENT = { measurement: false, workingCapacity: false, comparableLoad: false, round: 'none' } as const

/**
 * What each context can be evidence of — the ceiling. A single observation can
 * still fall below it (a warm-up anchor set, a set in a deload); it never rises
 * above it.
 */
export const CONTEXT_TREATMENT: Readonly<Record<ObservationContext, ContextTreatment>> = {
  anchor: SET_WORK,
  'other-lift': SET_WORK,
  // Duration is not rep-band success, and a distance is not a load progression.
  'timed-movement': UNLIKE_SET_WORK,
  'distance-movement': UNLIKE_SET_WORK,
  // Real work at the next set number; not proof that every prescribed set was done.
  'extra-set': SET_WORK,
  // The final revision of the set it corrects. It adds no work of its own.
  'set-correction': { sources: ['set-revision'], measurement: true, workingCapacity: false, comparableLoad: false, round: 'none' },
  // Each movement keeps its own actuals; partners are never combined.
  superset: { ...SET_WORK, round: 'set_number' },
  'circuit-round': { sources: ['block-result'], measurement: true, workingCapacity: false, comparableLoad: false, round: 'block_count' },
  // A chosen weight and reps in that context; no ordinary-strength inference, no round.
  'circuit-movement': { sources: ['set'], measurement: true, workingCapacity: false, comparableLoad: false, round: 'none' },
  'movement-note': { sources: ['prescription-note'], ...NOT_A_MEASUREMENT },
  'workout-feedback': { sources: ['session-feedback'], ...NOT_A_MEASUREMENT },
  'rest-day': { sources: ['rest-day'], ...NOT_A_MEASUREMENT },
  // The schedule is assumed, not measured: no round identity, only loads.
  emom: { ...TIMED_RESULT, round: 'none' },
  amrap: TIMED_RESULT,
  for_time: TIMED_RESULT,
  ladder: TIMED_RESULT,
}

/**
 * Where each column TASK-030's matrix names reaches the evidence, or why it is
 * deliberately not read. Bound to `LOGGING_FIELDS` by test, so a field the
 * matrix gains is either read or refused here, never silently missed.
 */
export const EVIDENCE_SOURCES: Readonly<Record<string, string>> = {
  'exercise_set_logs.actual_reps': 'SetObservation.reps',
  'exercise_set_logs.actual_duration_seconds': 'SetObservation.seconds',
  'exercise_set_logs.actual_distance': 'SetObservation.distance.value',
  'exercise_set_logs.actual_distance_unit': 'SetObservation.distance.unit',
  'exercise_set_logs.weight': 'SetObservation.load.value',
  'exercise_set_logs.weight_unit': 'SetObservation.weightUnit',
  'exercise_set_logs.effort': 'SetObservation.effort',
  'exercise_set_logs.rpe': 'SetObservation.rpe',
  'block_results.elapsed_seconds': 'BlockResultObservation.elapsedSeconds',
  'block_results.completed_under_cap': 'BlockResultObservation.completedUnderCap',
  'block_results.rounds_completed': 'BlockResultObservation.roundsCompleted',
  'block_results.partial_round_reps': 'BlockResultObservation.partialRoundReps',
  'block_results.minutes_completed': 'BlockResultObservation.minutesCompleted',
  'block_results.highest_rung': 'BlockResultObservation.highestRung',
  'block_results.perceived_effort': 'BlockResultObservation.perceivedEffort',
  'block_results.notes': 'BlockResultObservation.notes',
  'block_results.effort': 'BlockResultObservation.effort',
  'block_movement_results.round_number': 'MovementObservation.round',
  'block_movement_results.actual_reps': 'MovementObservation.reps',
  'block_movement_results.actual_duration_seconds': 'MovementObservation.seconds',
  'block_movement_results.actual_distance': 'MovementObservation.distance.value',
  'block_movement_results.actual_distance_unit': 'MovementObservation.distance.unit',
  'block_movement_results.weight': 'MovementObservation.load.value',
  'block_movement_results.weight_unit': 'MovementObservation.weightUnit',
  'workout_sessions.mood': 'SessionEvidence.feedback.mood',
  'workout_sessions.session_notes': 'SessionEvidence.feedback.notes',
  'workout_exercises.exercise_notes': 'PrescriptionEvidence.note.text',
  'workout_exercises.load_value': 'PrescriptionEvidence.load',
  'rest_days.reason': 'RestDayEvidence.reason',
  'rest_days.note': 'not read: always null (the writer sends none) and never a measurement',
}

// ─────────────────────────────────────────────────────────────────────────────
// The evidence
// ─────────────────────────────────────────────────────────────────────────────

/** How a block was performed: its structure, with the ladder override the shell makes. */
export type FormatFamily = Enums<'structure_type'> | 'ladder'

/** The timed families and the circuit: never comparable lifting-load evidence. */
const CONDITIONING_FAMILIES: ReadonlySet<FormatFamily> = new Set(['circuit', 'emom', 'amrap', 'for_time', 'ladder'])

/** A set's own context: one of the set moments, or the timed family it sat in. */
export type SetContext = Extract<
  ObservationContext,
  'anchor' | 'other-lift' | 'timed-movement' | 'distance-movement' | 'extra-set' | 'superset' | 'circuit-movement' | 'emom' | 'amrap' | 'for_time' | 'ladder'
>

/** A block result's context; null for a standard or superset block, whose evidence is its sets. */
export type BlockContext = Extract<ObservationContext, 'circuit-round' | 'emom' | 'amrap' | 'for_time' | 'ladder'>

/** Why an observation is not (comparable) capacity evidence. */
export type EvidenceExclusion =
  // ── not working-capacity evidence at all ──
  /** `is_warmup_set`: a rehearsal or warm-up set. */
  | 'warmup_set'
  /** In a Warm-up section: preparation, whatever was logged. */
  | 'preparation_section'
  /** In a Mobility or Cooldown section. */
  | 'recovery_section'
  /** Performed as a circuit, EMOM, AMRAP, For Time or ladder. */
  | 'conditioning_format'
  /** The conditioning programming role, whatever the block's format. */
  | 'conditioning_section'
  /** Logged against a prescription that was later swapped out (EXE-06). */
  | 'superseded_prescription'
  /** A deliberately lighter session (OVR-04). */
  | 'deload_session'
  /** A Recovery session, as TASK-005's `programOfSession` resolves it. */
  | 'recovery_session'
  // ── working capacity, but not ordinary single-load resistance ──
  /** Time or distance: no rep count to compare. */
  | 'not_reps'
  /** Bodyweight guidance or unloaded equipment: no load to compare. */
  | 'unloaded'
  /** A per-set rung target (pyramid, ladder sets), not a fixed or range target. */
  | 'sequence_target'
  /** Power work is not flattened into ordinary load progression. */
  | 'power_role'

export type EvidenceClass = 'working' | 'rehearsal' | 'conditioning' | 'recovery'

export interface Eligibility {
  readonly class: EvidenceClass
  /** Working-capacity evidence: real working effort, nothing excluded above. */
  readonly workingCapacity: boolean
  /** Comparable lifting-load evidence: ordinary fixed/range single-load resistance. */
  readonly comparableLoad: boolean
  /** Every reason that applies, capacity reasons first. Empty when both hold. */
  readonly exclusions: readonly EvidenceExclusion[]
}

/** A load as it was recorded: one value, in the unit stamped with it. */
export interface RecordedLoad {
  readonly value: number
  readonly unit: WeightUnit
}

export interface RecordedDistance {
  readonly value: number
  readonly unit: DistanceUnit | null
}

/** One `exercise_set_logs` row, at its final confirmed revision. */
export interface SetObservation {
  readonly kind: 'set'
  /** The observation id (client-minted; a retry collides rather than duplicates). */
  readonly id: string
  /** Migration 28's ordered revision: 0 a legacy row, 1 as first saved, ≥ 2 corrected. */
  readonly revision: number
  /** The confirmed mutation that wrote this revision; null on a legacy row. */
  readonly mutationId: string | null
  /** The final revision came from a correction (`set-correction`). */
  readonly corrected: boolean
  readonly setNumber: number
  /** A round identity only where the format persists one (a superset's round). */
  readonly round: number | null
  /** Past the prescribed sets ("Extra set N"). */
  readonly extra: boolean
  readonly warmup: boolean
  readonly context: SetContext
  /** Null is not recorded; 0 is a measurement. */
  readonly reps: number | null
  readonly seconds: number | null
  readonly distance: RecordedDistance | null
  /** The actual load, never the prescribed one; null when no weight was recorded. */
  readonly load: RecordedLoad | null
  /** The unit stamped on the row at write time (NOT NULL, even with no weight). */
  readonly weightUnit: WeightUnit
  /** False for a set performed and not measured. */
  readonly measured: boolean
  /** The per-set category; null is unknown — never easy, hard or a number. */
  readonly effort: SetEffort | null
  /** Historical numeric RPE exactly as stored; never derived from `effort`. */
  readonly rpe: number | null
  readonly loggedAt: string
  readonly evidence: Eligibility
}

/** One `block_movement_results` row (MIG-B): a movement's timed actuals. */
export interface MovementObservation {
  readonly kind: 'movement'
  readonly id: string
  readonly context: SetContext
  /** The round the block's own recorded outcome stamped; never a set ordinal. */
  readonly round: number | null
  readonly reps: number | null
  readonly seconds: number | null
  readonly distance: RecordedDistance | null
  readonly load: RecordedLoad | null
  readonly weightUnit: WeightUnit
  readonly recordedAt: string
  readonly updatedAt: string
  readonly evidence: Eligibility
}

/** One `block_results` row: the block's own outcome, never a movement's load. */
export interface BlockResultObservation {
  readonly kind: 'block'
  readonly id: string
  readonly context: BlockContext | null
  readonly elapsedSeconds: number | null
  readonly completedUnderCap: boolean | null
  readonly roundsCompleted: number | null
  readonly partialRoundReps: number | null
  /** Legacy EMOM tally; no current EMOM writes it. */
  readonly minutesCompleted: number | null
  readonly highestRung: number | null
  /** Legacy 1–10 block effort, exactly as stored. */
  readonly perceivedEffort: number | null
  /** The block's categorical effort (MIG-A), never converted to or from the number above. */
  readonly effort: SetEffort | null
  readonly notes: string | null
  readonly recordedAt: string
}

export interface PrescribedTarget {
  readonly kind: Enums<'target_kind'>
  readonly value: number | null
  readonly min: number | null
  readonly max: number | null
  readonly sequence: readonly number[] | null
  /**
   * The prescribed set count, read in its block (`statedSets`): the row's own
   * `sets`, or a superset's rounds for a member that states none — the count
   * the workout logged against. Null where nothing states one.
   */
  readonly sets: number | null
  readonly perSide: boolean
  readonly distanceUnit: DistanceUnit | null
  readonly restSeconds: number | null
  readonly tempo: string | null
}

/** Which prescribed set numbers hold what. */
export interface SetCoverage {
  readonly prescribedSets: number | null
  /** Non-warm-up rows, measured or not, extra sets included. */
  readonly workingSetNumbers: readonly number[]
  readonly warmupSetNumbers: readonly number[]
  readonly extraSetNumbers: readonly number[]
  /** Working rows performed with nothing measured. */
  readonly unmeasuredSetNumbers: readonly number[]
  /** Prescribed set numbers with no row at all. */
  readonly absentSetNumbers: readonly number[]
  /**
   * `complete` every prescribed set number holds a working row; `partial` some
   * do; `none` none do; `skipped` the athlete skipped it and logged no working
   * set; `open` the block prescribes no set count (timed and circuit work).
   */
  readonly status: 'complete' | 'partial' | 'none' | 'skipped' | 'open'
}

/** A prescription as it was accepted — immutable under append-and-supersede. */
export interface PrescriptionEvidence {
  /** `workout_exercises.id`. */
  readonly id: string
  readonly slotId: string
  readonly exerciseId: string
  readonly equipment: string
  /** The section it was prescribed in: the stored programming role. */
  readonly role: SectionType
  readonly modality: Enums<'prescription_modality'>
  readonly target: PrescribedTarget
  /** The prescribed load: a range, the legacy scalar, none or unreadable (TASK-002). */
  readonly load: PrescribedLoadTarget
  /** The accepted target and its recommendation provenance, if any (TASK-002). */
  readonly accepted: AcceptedTargetReading
  readonly interval: boolean
  readonly revisionStatus: Enums<'revision_status'>
  readonly lineage: PrescriptionLineage
  readonly executionStatus: Enums<'execution_status'>
  /** The athlete's words on this movement, verbatim. Never parsed into a value. */
  readonly note: { readonly context: 'movement-note'; readonly text: string } | null
  readonly coverage: SetCoverage
  readonly sets: readonly SetObservation[]
  readonly movementResult: MovementObservation | null
}

export interface BlockFormat {
  readonly family: FormatFamily
  readonly structure: Enums<'structure_type'>
  readonly repScheme: Enums<'rep_scheme'>
  readonly rounds: number | null
  readonly timerType: Enums<'timer_contract'>
  readonly timerSeconds: number | null
  readonly roundRestSeconds: number | null
  readonly ladderTiming: WorkoutBlockRow['ladder_timing'] | null
}

/**
 * `measured` a recorded elapsed time (or a legacy EMOM minute count);
 * `schedule_assumed` an EMOM whose end log assumes its schedule; `unmeasured`
 * recorded work with no clock of its own; `not_performed` nothing recorded.
 */
export type TimeBasis = 'measured' | 'schedule_assumed' | 'unmeasured' | 'not_performed'

export interface BlockTime {
  /** The prescription's clock or cap. Planned, never performed. */
  readonly scheduledSeconds: number | null
  /** Only what was measured; never the schedule, the cap or a timer. */
  readonly performedSeconds: number | null
  readonly basis: TimeBasis
}

export interface BlockEvidence {
  readonly id: string
  readonly sectionId: string
  readonly role: SectionType
  readonly format: BlockFormat
  readonly result: BlockResultObservation | null
  /** `recorded` a result or an observation exists; `skipped` every active prescription was skipped. */
  readonly performance: 'recorded' | 'skipped' | 'not_recorded'
  readonly time: BlockTime
  readonly prescriptions: readonly PrescriptionEvidence[]
}

export interface SessionTime {
  /** The sum of the prescribed clocks and caps. Planned, never performed. */
  readonly scheduledSeconds: number
  /** The sum of measured block times only. */
  readonly measuredSeconds: number
  /** Recorded blocks with no measured time (assumed EMOM schedules included). */
  readonly unmeasuredBlocks: number
  /** Skipped or unrecorded blocks: no time at all. */
  readonly notPerformedBlocks: number
}

export interface SessionEvidence {
  readonly id: string
  /** The training day, the session's own. */
  readonly date: string
  readonly startedAt: string | null
  readonly completedAt: string
  /** Measured by the database at completion, or supplied by the caller that tracked it. */
  readonly actualDurationMins: number | null
  readonly deload: boolean
  readonly recovery: boolean
  readonly request: RequestMeaningReading
  /** Session feeling and notes: session evidence, never a set's effort. */
  readonly feedback: { readonly context: 'workout-feedback'; readonly mood: number | null; readonly notes: string | null }
  readonly blocks: readonly BlockEvidence[]
  readonly time: SessionTime
}

export interface RestDayEvidence {
  readonly context: 'rest-day'
  readonly day: string
  readonly reason: Enums<'rest_day_reason'>
}

/** The bounded window the reader read. */
export interface EvidenceWindow {
  readonly offset: number
  readonly limit: number
  /** Session rows in the window, completed or not. */
  readonly sessionsRead: number
  /** Whether older sessions exist beyond it. */
  readonly hasMore: boolean
}

export interface ObservationEvidence {
  readonly userId: string
  readonly window: EvidenceWindow
  /** Completed sessions only, newest first. */
  readonly sessions: readonly SessionEvidence[]
  readonly restDays: readonly RestDayEvidence[]
}

// ─────────────────────────────────────────────────────────────────────────────
// Derivation
// ─────────────────────────────────────────────────────────────────────────────

export interface ObservationEvidenceInput {
  readonly userId: string
  readonly window: EvidenceWindow
  readonly reconstructions: readonly PerformedEvidence[]
  readonly restDays: readonly RestDayRow[]
}

/**
 * The evidence of a window: every completed session, newest first, and the
 * rest days beside them. A reconstruction that is not of a completed session
 * is not final and is not read (an active one can still be corrected; an
 * abandoned one is not a session anchor evidence knows the shape of).
 */
export function observationEvidence(input: ObservationEvidenceInput): ObservationEvidence {
  const sessions = input.reconstructions
    .filter((reconstruction) => reconstruction.reconstruction === 'performed' && reconstruction.state === 'completed')
    .map(sessionEvidence)
    .sort((left, right) => right.date.localeCompare(left.date) || right.completedAt.localeCompare(left.completedAt))

  return {
    userId: input.userId,
    window: input.window,
    sessions,
    restDays: input.restDays.map((row) => ({ context: 'rest-day', day: row.day, reason: row.reason })),
  }
}

/** One completed session's evidence, from its `session_as_performed` payload. */
export function sessionEvidence(reconstruction: PerformedEvidence): SessionEvidence {
  const { session } = reconstruction
  const request = requestMeaningOf(session)
  // TASK-005's one resolver: a V4 session's own Recovery, else the legacy
  // `active_recovery` snapshot. A stored Goal or Experience decides nothing.
  const { recovery } = programOfSession(session)
  const context: SessionContext = { deload: session.is_deload, recovery }

  const blocks = reconstruction.sections.flatMap(({ section, blocks: entries }) =>
    entries.map((entry) => blockEvidence(entry, section.section_type, context)),
  )

  return {
    id: session.id,
    date: session.date,
    startedAt: session.started_at,
    // `observationEvidence` reads only completed sessions; `as_of` is the same instant.
    completedAt: session.completed_at ?? reconstruction.as_of ?? session.updated_at,
    actualDurationMins: session.actual_duration_mins,
    deload: context.deload,
    recovery,
    request,
    feedback: { context: 'workout-feedback', mood: session.mood, notes: session.session_notes },
    blocks,
    time: sessionTime(blocks),
  }
}

interface SessionContext {
  readonly deload: boolean
  readonly recovery: boolean
}

type ReconstructedBlock = PerformedEvidence['sections'][number]['blocks'][number]

function blockEvidence(entry: ReconstructedBlock, role: SectionType, session: SessionContext): BlockEvidence {
  const { block } = entry
  const family = formatFamilyOf(block)
  const prescriptions = entry.exercises.map((exercise) =>
    prescriptionEvidence(exercise.exercise, exercise.set_logs, exercise.movement_result, { role, family, session, block }),
  )
  const result = entry.block_result === null ? null : blockResultObservation(entry.block_result, family)

  const observed = prescriptions.some((prescription) => prescription.sets.length > 0 || prescription.movementResult !== null)
  const active = prescriptions.filter((prescription) => prescription.revisionStatus === 'active')
  const performance: BlockEvidence['performance'] =
    result !== null || observed
      ? 'recorded'
      : active.length > 0 && active.every((prescription) => prescription.executionStatus === 'skipped')
        ? 'skipped'
        : 'not_recorded'

  return {
    id: block.id,
    sectionId: block.section_id,
    role,
    format: {
      family,
      structure: block.structure_type,
      repScheme: block.rep_scheme,
      rounds: block.rounds,
      timerType: block.timer_type,
      timerSeconds: block.timer_seconds,
      roundRestSeconds: block.round_rest_seconds,
      ladderTiming: block.ladder_timing ?? null,
    },
    result,
    performance,
    time: blockTime(block, family, result, performance),
    prescriptions,
  }
}

/**
 * The shell's own dispatch: a ladder rep scheme raced For Time, or with an
 * explicit timing, is performed as a ladder; everything else by its structure.
 */
export function formatFamilyOf(
  block: Pick<WorkoutBlockRow, 'structure_type' | 'rep_scheme'> & { readonly ladder_timing?: WorkoutBlockRow['ladder_timing'] },
): FormatFamily {
  if (isLadderScheme(block.rep_scheme) && (block.structure_type === 'for_time' || (block.ladder_timing ?? null) !== null)) {
    return 'ladder'
  }
  return block.structure_type
}

function blockContextOf(family: FormatFamily): BlockContext | null {
  if (family === 'circuit') return 'circuit-round'
  if (family === 'standard' || family === 'superset') return null
  return family
}

function blockResultObservation(row: BlockResultRow, family: FormatFamily): BlockResultObservation {
  return {
    kind: 'block',
    id: row.id,
    context: blockContextOf(family),
    elapsedSeconds: row.elapsed_seconds,
    completedUnderCap: row.completed_under_cap,
    roundsCompleted: row.rounds_completed,
    partialRoundReps: row.partial_round_reps,
    minutesCompleted: row.minutes_completed,
    highestRung: row.highest_rung,
    perceivedEffort: row.perceived_effort,
    effort: row.effort,
    notes: row.notes,
    recordedAt: row.created_at,
  }
}

const SECONDS_PER_MINUTE = 60

function blockTime(
  block: WorkoutBlockRow,
  family: FormatFamily,
  result: BlockResultObservation | null,
  performance: BlockEvidence['performance'],
): BlockTime {
  const scheduledSeconds = block.timer_seconds
  if (performance !== 'recorded') return { scheduledSeconds, performedSeconds: null, basis: 'not_performed' }
  if (result !== null && result.elapsedSeconds !== null) {
    return { scheduledSeconds, performedSeconds: result.elapsedSeconds, basis: 'measured' }
  }
  if (family === 'emom' && result !== null) {
    return result.minutesCompleted === null
      ? { scheduledSeconds, performedSeconds: null, basis: 'schedule_assumed' }
      : { scheduledSeconds, performedSeconds: result.minutesCompleted * SECONDS_PER_MINUTE, basis: 'measured' }
  }
  return { scheduledSeconds, performedSeconds: null, basis: 'unmeasured' }
}

function sessionTime(blocks: readonly BlockEvidence[]): SessionTime {
  let scheduledSeconds = 0
  let measuredSeconds = 0
  let unmeasuredBlocks = 0
  let notPerformedBlocks = 0
  for (const { time } of blocks) {
    scheduledSeconds += time.scheduledSeconds ?? 0
    if (time.basis === 'measured') measuredSeconds += time.performedSeconds ?? 0
    else if (time.basis === 'not_performed') notPerformedBlocks += 1
    else unmeasuredBlocks += 1
  }
  return { scheduledSeconds, measuredSeconds, unmeasuredBlocks, notPerformedBlocks }
}

interface PrescriptionContext {
  readonly role: SectionType
  readonly family: FormatFamily
  readonly session: SessionContext
  /** The block it was performed in: a superset member's set count is its rounds. */
  readonly block: SetCountBlock
}

function prescriptionEvidence(
  row: WorkoutExerciseRow,
  setLogs: readonly ExerciseSetLogRow[],
  movement: BlockMovementResultRow | null,
  context: PrescriptionContext,
): PrescriptionEvidence {
  const sets = [...setLogs]
    // The reconstruction attaches each log to the prescription it was performed
    // against; a row naming another prescription is not this one's evidence.
    .filter((log) => log.workout_exercise_id === row.id)
    .sort((left, right) => left.set_number - right.set_number)
    .map((log) => setObservation(log, row, context))
  const movementResult =
    movement === null || movement.workout_exercise_id !== row.id ? null : movementObservation(movement, row, context)
  const note = row.exercise_notes === null || row.exercise_notes.trim() === '' ? null : row.exercise_notes

  return {
    id: row.id,
    slotId: row.slot_id,
    exerciseId: row.exercise_id,
    equipment: row.equipment_used,
    role: context.role,
    modality: row.modality,
    target: {
      kind: row.target_kind,
      value: row.target_value,
      min: row.target_min,
      max: row.target_max,
      sequence: row.target_sequence,
      sets: statedSets(row, context.block),
      perSide: row.per_side,
      distanceUnit: row.distance_unit,
      restSeconds: row.rest_seconds,
      tempo: row.tempo,
    },
    load: prescribedLoadTarget(row),
    accepted: acceptedTargetOf(row),
    interval: row.is_interval_exercise,
    revisionStatus: row.revision_status,
    lineage: prescriptionLineage(row),
    executionStatus: row.execution_status,
    note: note === null ? null : { context: 'movement-note', text: note },
    coverage: setCoverage(row, sets, statedSets(row, context.block)),
    sets,
    movementResult,
  }
}

function setContextOf(row: WorkoutExerciseRow, family: FormatFamily, role: SectionType, setNumber: number): SetContext {
  switch (family) {
    case 'circuit':
      return 'circuit-movement'
    case 'superset':
      return 'superset'
    case 'emom':
    case 'amrap':
    case 'for_time':
    case 'ladder':
      return family
    case 'standard':
      if (row.sets !== null && setNumber > row.sets) return 'extra-set'
      if (row.modality === 'time') return 'timed-movement'
      if (row.modality === 'distance') return 'distance-movement'
      return role === 'primary_lift' ? 'anchor' : 'other-lift'
  }
}

function setObservation(log: ExerciseSetLogRow, row: WorkoutExerciseRow, context: PrescriptionContext): SetObservation {
  const prescribed = statedSets(row, context.block)
  const distance = log.actual_distance === null ? null : { value: log.actual_distance, unit: log.actual_distance_unit }
  const load = log.weight === null ? null : { value: log.weight, unit: log.weight_unit }

  return {
    kind: 'set',
    id: log.id,
    revision: log.mutation_revision,
    mutationId: log.last_mutation_id,
    corrected: log.mutation_revision > 1,
    setNumber: log.set_number,
    round: context.family === 'superset' ? log.set_number : null,
    extra: prescribed !== null && log.set_number > prescribed,
    warmup: log.is_warmup_set,
    context: setContextOf(row, context.family, context.role, log.set_number),
    reps: log.actual_reps,
    seconds: log.actual_duration_seconds,
    distance,
    load,
    weightUnit: log.weight_unit,
    measured: log.actual_reps !== null || log.actual_duration_seconds !== null || distance !== null || load !== null,
    effort: log.effort,
    rpe: log.rpe,
    loggedAt: log.created_at,
    evidence: eligibility(row, context, log.is_warmup_set),
  }
}

function movementObservation(
  movement: BlockMovementResultRow,
  row: WorkoutExerciseRow,
  context: PrescriptionContext,
): MovementObservation {
  return {
    kind: 'movement',
    id: movement.id,
    context: setContextOf(row, context.family, context.role, 1),
    round: movement.round_number,
    reps: movement.actual_reps,
    seconds: movement.actual_duration_seconds,
    distance: movement.actual_distance === null ? null : { value: movement.actual_distance, unit: movement.actual_distance_unit },
    load: movement.weight === null ? null : { value: movement.weight, unit: movement.weight_unit },
    weightUnit: movement.weight_unit,
    recordedAt: movement.created_at,
    updatedAt: movement.updated_at,
    evidence: eligibility(row, context, false),
  }
}

/** The anchor rule set, named; then the ordinary single-load scope. */
function eligibility(row: WorkoutExerciseRow, context: PrescriptionContext, warmupSet: boolean): Eligibility {
  const { role, family, session } = context
  const capacity: EvidenceExclusion[] = []
  if (warmupSet) capacity.push('warmup_set')
  if (role === 'warmup') capacity.push('preparation_section')
  if (role === 'mobility' || role === 'cooldown') capacity.push('recovery_section')
  if (CONDITIONING_FAMILIES.has(family)) capacity.push('conditioning_format')
  if (role === 'conditioning') capacity.push('conditioning_section')
  if (row.revision_status !== 'active') capacity.push('superseded_prescription')
  if (session.deload) capacity.push('deload_session')
  if (session.recovery) capacity.push('recovery_session')

  const load: EvidenceExclusion[] = []
  if (row.modality !== 'reps') load.push('not_reps')
  if (row.load_type === 'bodyweight' || !loadApplies(row)) load.push('unloaded')
  if (row.target_kind === 'sequence') load.push('sequence_target')
  if (role === 'skill_power') load.push('power_role')

  const evidenceClass: EvidenceClass =
    warmupSet || role === 'warmup'
      ? 'rehearsal'
      : CONDITIONING_FAMILIES.has(family) || role === 'conditioning'
        ? 'conditioning'
        : role === 'mobility' || role === 'cooldown'
          ? 'recovery'
          : 'working'

  return {
    class: evidenceClass,
    workingCapacity: capacity.length === 0,
    comparableLoad: capacity.length === 0 && load.length === 0,
    exclusions: [...capacity, ...load],
  }
}

function setCoverage(row: WorkoutExerciseRow, sets: readonly SetObservation[], prescribed: number | null): SetCoverage {
  const working = sets.filter((set) => !set.warmup)
  const workingSetNumbers = working.map((set) => set.setNumber)
  const logged = new Set(sets.map((set) => set.setNumber))
  const absentSetNumbers = prescribed === null ? [] : range(prescribed).filter((number) => !logged.has(number))
  const workingNumbers = new Set(workingSetNumbers)

  const status: SetCoverage['status'] =
    row.execution_status === 'skipped' && working.length === 0
      ? 'skipped'
      : prescribed === null
        ? 'open'
        : range(prescribed).every((number) => workingNumbers.has(number))
          ? 'complete'
          : range(prescribed).some((number) => workingNumbers.has(number))
            ? 'partial'
            : 'none'

  return {
    prescribedSets: prescribed,
    workingSetNumbers,
    warmupSetNumbers: sets.filter((set) => set.warmup).map((set) => set.setNumber),
    extraSetNumbers: working.filter((set) => set.extra).map((set) => set.setNumber),
    unmeasuredSetNumbers: working.filter((set) => !set.measured).map((set) => set.setNumber),
    absentSetNumbers,
    status,
  }
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1)
}

// ─────────────────────────────────────────────────────────────────────────────
// Reading the evidence
// ─────────────────────────────────────────────────────────────────────────────

/** One set observation with everything it was performed in. */
export interface SetEvidenceEntry {
  readonly session: SessionEvidence
  readonly block: BlockEvidence
  readonly prescription: PrescriptionEvidence
  readonly set: SetObservation
}

/** Every set observation in the evidence, newest session first, in performed order. */
export function setEvidence(evidence: ObservationEvidence): readonly SetEvidenceEntry[] {
  return evidence.sessions.flatMap((session) =>
    session.blocks.flatMap((block) =>
      block.prescriptions.flatMap((prescription) => prescription.sets.map((set) => ({ session, block, prescription, set }))),
    ),
  )
}

/**
 * The observations' identities, in the shape TASK-002's `canonicalEvidence` /
 * `evidenceDigest` take: a correction or clear changes them; a replayed retry
 * cannot, because it changes no row.
 */
export function evidenceIdentities(
  entries: readonly SetEvidenceEntry[],
): readonly { readonly id: string; readonly mutation_revision: number }[] {
  return entries.map(({ set }) => ({ id: set.id, mutation_revision: set.revision }))
}
