/**
 * Workout v4 TASK-012 (REQ-011; AC-V4-011-01 … 05) — the prepared training
 * context: what is computed for the database call that saves a workout or
 * confirms an observation, and how every consumer reads what was stored.
 *
 * Pure and React-free. The data half is `src/data/v4-prepared-context.ts`; the
 * write is migration 32's `complete_session_with_context` /
 * `mutate_set_observation_with_context`, which store these records in the same
 * transaction as the completion or the confirmed observation.
 *
 *   · **One derivation.** TASK-008's confirmed observations
 *     (`ObservationEvidence`) → TASK-011's advisory engine
 *     (`advisoryAttempts` → `advisoryContexts` → `decideAdvisoryLoad`), keyed by
 *     `advisoryContextKey`. Nothing here decides a load; the policy is the
 *     engine's and is never restated (in TypeScript or SQL).
 *   · **Per movement context** (`kind: 'movement'`): the programming role and
 *     format, evidence dates and coverage, the demonstrated reference, the
 *     decision with its rule version and evidence identity. Conditioning work
 *     never enters a movement record (the engine excludes it), and the optional
 *     conditioning range stays `null`: ranges ship switched off until the
 *     owner sets the range rule (owner decision 4, 2026-12-02).
 *   · **One compact dated summary** (`kind: 'session_summary'`): attendance in
 *     seven-day periods over the advisory policy's existing eight-week horizon
 *     (session and completed counts, so three sessions a week and one are never
 *     the same exposure), and each attended session's focus, patterns,
 *     measured conditioning share of the allotted time and known purposeful
 *     core. Unknown stays `null`; nothing is weighted, scored or required.
 *   · **Only what changed.** A routine save writes the contexts its session
 *     touched plus the summary. Every context is written only when there is
 *     nothing usable to keep: no summary yet (one-time initialization), a
 *     summary that is not ready or from another version (repair), or a record
 *     that is missing, not ready or from another policy version — so after a
 *     policy change an older record stays as it is until the next save.
 *   · **Identity, not trust.** The document names the saving session's
 *     confirmed observations (`observations`: id and migration 28 revision). The
 *     database compares them with what it holds after its own write; if they
 *     differ (a correction, clear or late set landed under the computation) the
 *     records are invalidated instead of stored, so a stale number is never
 *     ready.
 *
 * Consumers (generation, Review, any training-record view) read a record with
 * `preparedMovementGuidance`: only a ready, current, unexpired decision is a
 * decision; otherwise the still-valid demonstrated reference or ordinary
 * defaults, and never a new increase.
 *
 * Contract: this header, `docs/journal/workout-v4-20261203/TASK-012.md`.
 */
import { Constants, type Enums } from '../data/database.types'
import {
  movementContextPayloadSchema,
  SESSION_SUMMARY_CONTEXT_KEY,
  sessionSummaryPayloadSchema,
  TRAINING_CONTEXT_PAYLOAD_VERSION,
  TRAINING_CONTEXT_REFRESH_VERSION,
  type AdvisoryDecision,
  type ExerciseSetLogRow,
  type LoadAmount,
  type MovementContextPayload,
  type ObservationIdentity,
  type PerformedEvidence,
  type PreparedContextRecord,
  type SessionSummaryPayload,
  type TrainingContextRefresh,
  type TrainingContextRow,
  type WorkoutSessionRow,
} from './schemas'
import type { SetObservationMutation } from './set-observation-mutation'
import { SECTION_FUNCTION } from './swap'
import {
  ADVISORY_POLICY,
  ADVISORY_POLICY_VERSION,
  advisoryAttempts,
  advisoryContexts,
  decideAdvisoryLoad,
  isCurrentAdvisoryDecision,
  type AdvisoryAttempt,
  type AdvisoryEvidenceOptions,
  type ComparableContext,
} from './v4-advisory-policy'
import { evidenceDigest, trainingContextReading } from './v4-contracts'
import {
  evidenceIdentities,
  setEvidence,
  type ObservationEvidence,
  type SessionEvidence,
} from './v4-observation-evidence'

export {
  observationIdentitySchema,
  preparedContextRecordSchema,
  REFRESH_RECORDS_MAX,
  SESSION_SUMMARY_CONTEXT_KEY,
  TRAINING_CONTEXT_REFRESH_VERSION,
  trainingContextOutcomeSchema,
  trainingContextRefreshSchema,
  type ObservationIdentity,
  type PreparedContextRecord,
  type TrainingContextOutcome,
  type TrainingContextRefresh,
} from './schemas'

type MovementPattern = Enums<'movement_pattern'>
type SectionType = Enums<'section_type'>

// ─────────────────────────────────────────────────────────────────────────────
// Versions and bounds
// ─────────────────────────────────────────────────────────────────────────────

/** The summary derivation's version; bump when its rules change. */
export const SESSION_SUMMARY_POLICY_VERSION = 'v4-prepared-summary.1'

/** Attendance is counted in seven-day periods ending on the evaluation date. */
export const SUMMARY_PERIOD_DAYS = 7

/**
 * How many periods the summary keeps: the advisory policy's own eight-week
 * horizon (`ADVISORY_POLICY.increase.windowDays`), not a new window. A period
 * the evidence window does not fully cover is left out rather than shown as
 * zero attendance.
 */
export const SUMMARY_PERIODS = ADVISORY_POLICY.increase.windowDays / SUMMARY_PERIOD_DAYS

/** Sections whose movements are preparation or recovery, not a trained pattern. */
const PREPARATION_SECTIONS: ReadonlySet<SectionType> = new Set<SectionType>(['warmup', 'cooldown', 'mobility'])

// ─────────────────────────────────────────────────────────────────────────────
// The refresh document the saving call carries (schemas in `schemas.ts`)
// ─────────────────────────────────────────────────────────────────────────────

/** A refresh that could not be computed. The save still happens; the affected records are marked failed. */
export function failedRefresh(sessionId: string, errorCode: string): TrainingContextRefresh {
  const code = errorCode.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 64) || 'refresh_failed'
  return { version: TRAINING_CONTEXT_REFRESH_VERSION, status: 'failed', session_id: sessionId, error_code: code }
}

// ─────────────────────────────────────────────────────────────────────────────
// The saving session as the call will leave it
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The saving session's reconstruction as its completion leaves it: the same
 * confirmed observations, completed. Null when completion would refuse it (a
 * session never started, or abandoned), so nothing is computed for it.
 */
export function asCompleted(reconstruction: PerformedEvidence, completedAt: string): PerformedEvidence | null {
  if (reconstruction.state === 'completed') return reconstruction
  if (reconstruction.state !== 'active') return null
  return {
    ...reconstruction,
    state: 'completed',
    as_of: completedAt,
    session: { ...reconstruction.session, completed_at: completedAt },
  }
}

/**
 * A completed session's reconstruction with one confirmed observation write
 * applied the way `mutate_set_observation` applies it: an insert adds its row
 * (unless that row is already there — a replay), a correction rewrites the row
 * at its expected revision, a clear removes it. Null when the session does not
 * hold the prescription. Anything else is left as read, and the database's
 * identity check decides.
 */
export function withObservation(
  reconstruction: PerformedEvidence,
  mutation: SetObservationMutation,
  confirmedAt: string,
): PerformedEvidence | null {
  let found = false
  const sections = reconstruction.sections.map((section) => ({
    ...section,
    blocks: section.blocks.map((block) => ({
      ...block,
      exercises: block.exercises.map((entry) => {
        if (entry.exercise.id !== mutation.exercise_id) return entry
        found = true
        return { ...entry, set_logs: appliedTo(entry.set_logs, entry.exercise.revision_status, mutation, confirmedAt) }
      }),
    })),
  }))
  return found ? { ...reconstruction, sections } : null
}

function appliedTo(
  logs: readonly ExerciseSetLogRow[],
  revisionStatus: ExerciseSetLogRow['prescription_revision_status'],
  mutation: SetObservationMutation,
  confirmedAt: string,
): ExerciseSetLogRow[] {
  const existing = logs.find((log) => log.id === mutation.observation_id)
  const values = mutation.values
  if (mutation.operation === 'insert') {
    if (existing !== undefined) return [...logs]
    return [
      ...logs,
      {
        id: mutation.observation_id,
        workout_exercise_id: mutation.exercise_id,
        prescription_revision_status: revisionStatus,
        set_number: mutation.set_number,
        actual_reps: values.actual_reps ?? null,
        actual_duration_seconds: values.actual_duration_seconds ?? null,
        actual_distance: values.actual_distance ?? null,
        actual_distance_unit: values.actual_distance_unit ?? null,
        weight: values.weight ?? null,
        weight_unit: values.weight_unit ?? 'kg',
        rpe: values.rpe ?? null,
        is_warmup_set: values.is_warmup_set ?? false,
        created_at: confirmedAt,
        effort: values.effort ?? null,
        mutation_revision: mutation.revision,
        last_mutation_id: mutation.mutation_id,
      },
    ]
  }
  if (existing === undefined || existing.mutation_revision !== mutation.expected_revision) return [...logs]
  if (mutation.operation === 'clear') return logs.filter((log) => log.id !== mutation.observation_id)
  return logs.map((log) =>
    log.id !== mutation.observation_id
      ? log
      : {
          ...log,
          actual_reps: values.actual_reps ?? null,
          actual_duration_seconds: values.actual_duration_seconds ?? null,
          actual_distance: values.actual_distance ?? null,
          actual_distance_unit: values.actual_distance_unit ?? null,
          weight: values.weight ?? null,
          weight_unit: values.weight_unit ?? log.weight_unit,
          effort: values.effort ?? null,
          mutation_revision: mutation.revision,
          last_mutation_id: mutation.mutation_id,
        },
  )
}

/**
 * The saving session's confirmed observations, every set log of every
 * prescription it holds (warm-ups and superseded prescriptions included): what
 * the database compares with its own rows after the write.
 */
export function observationBasis(reconstruction: PerformedEvidence): ObservationIdentity[] {
  return reconstruction.sections
    .flatMap((section) => section.blocks.flatMap((block) => block.exercises.flatMap((entry) => entry.set_logs)))
    .map((log) => ({ id: log.id, revision: log.mutation_revision }))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/** The evidence with one session's final evidence in place of whatever was read for it. */
export function withSession(evidence: ObservationEvidence, session: SessionEvidence): ObservationEvidence {
  const sessions = [...evidence.sessions.filter((candidate) => candidate.id !== session.id), session].sort(
    (left, right) => right.date.localeCompare(left.date) || right.completedAt.localeCompare(left.completedAt),
  )
  return { ...evidence, sessions }
}

// ─────────────────────────────────────────────────────────────────────────────
// The records
// ─────────────────────────────────────────────────────────────────────────────

/** A session row as attendance reads it. */
export type AttendanceRow = Pick<
  WorkoutSessionRow,
  'id' | 'date' | 'session_focus' | 'started_at' | 'completed_at' | 'abandoned_at' | 'requested_duration_mins'
>

/** What is already stored, as far as choosing what to write needs it. */
export type StoredContextState = Pick<TrainingContextRow, 'context_key' | 'status' | 'policy_version' | 'source_revision'>

export interface PreparedContextInput {
  /** TASK-008's confirmed evidence of the window, with the saving session final. */
  readonly evidence: ObservationEvidence
  /** The session whose completion or observation this refresh is saved with. */
  readonly savingSessionId: string
  /** The window's session rows (any state), newest first, for attendance. */
  readonly sessions: readonly AttendanceRow[]
  /** Whether older sessions exist beyond the window. */
  readonly hasMore: boolean
  /** The catalog's primary movement pattern: Power movements are excluded wherever they sit. */
  readonly movementPatternOf?: AdvisoryEvidenceOptions['movementPatternOf']
  /** The user's stored records (key, status, policy version). */
  readonly stored: readonly StoredContextState[]
}

export interface PreparedContextComputation {
  readonly asOf: string
  /** Initialization or repair: every context in the window is written. */
  readonly replay: boolean
  /** The records to write: the affected ones, plus any the store lacks or cannot use. */
  readonly records: readonly PreparedContextRecord[]
  /** Every context the window supports, written or not. */
  readonly computed: readonly PreparedContextRecord[]
}

/**
 * Every prepared context the window supports, computed with TASK-011's engine,
 * and the subset this save writes. Pure and deterministic: the same evidence,
 * stored state and policy give the same records.
 */
export async function preparedContextRecords(input: PreparedContextInput): Promise<PreparedContextComputation> {
  const { evidence, savingSessionId } = input
  const asOf = evidence.sessions.reduce<string | null>((newest, session) => (newest === null || session.date > newest ? session.date : newest), null)
  if (asOf === null) throw new RangeError('preparedContextRecords: the evidence holds no confirmed session')

  const { attempts } = advisoryAttempts(evidence, { movementPatternOf: input.movementPatternOf })
  const movements: { record: PreparedContextRecord; affected: boolean }[] = []
  for (const group of advisoryContexts(attempts)) {
    const record = await movementRecord(group.context, group.attempts, asOf)
    if (record === null) continue
    movements.push({ record, affected: group.attempts.some((attempt) => attempt.sessionId === savingSessionId) })
  }
  const summary = await summaryRecord(input, asOf)

  const stored = new Map(input.stored.map((row) => [row.context_key, row]))
  const usable = (record: PreparedContextRecord) => {
    const row = stored.get(record.context_key)
    return row !== undefined && row.status === 'ready' && row.policy_version === record.policy_version
  }
  // Each record names the stored revision it was computed against, so a save
  // that stored it in the meantime is never overwritten by an older reading.
  const based = (record: PreparedContextRecord): PreparedContextRecord => ({
    ...record,
    base_revision: stored.get(record.context_key)?.source_revision ?? 0,
  })
  const replay = !usable(summary)
  const records = [summary, ...movements.filter(({ record, affected }) => replay || affected || !usable(record)).map(({ record }) => record)]

  return { asOf, replay, records: records.map(based), computed: [summary, ...movements.map(({ record }) => record)].map(based) }
}

async function movementRecord(
  context: ComparableContext,
  attempts: readonly AdvisoryAttempt[],
  asOf: string,
): Promise<PreparedContextRecord | null> {
  if (context.format !== 'standard' && context.format !== 'superset') return null
  const { outcome, decision } = await decideAdvisoryLoad({ context, attempts, asOf })
  if (decision.evidence.digest === null) return null

  const dated = attempts.filter((attempt) => attempt.date <= asOf)
  const dates = dated.map((attempt) => attempt.date).sort()
  const reference = outcome.reference
  const payload: MovementContextPayload = {
    version: TRAINING_CONTEXT_PAYLOAD_VERSION,
    role: SECTION_FUNCTION[context.role],
    structure_type: context.format,
    evidence: {
      first_date: dates[0] ?? null,
      last_date: dates.at(-1) ?? null,
      session_count: new Set(dated.map((attempt) => attempt.sessionId)).size,
      complete_attempt_count: dated.filter((attempt) => isComplete(attempt, context)).length,
      observation_count: outcome.observations.length,
    },
    reference:
      reference === null
        ? null
        : { load: reference.load, reps: Number.isSafeInteger(reference.reps) && reference.reps >= 1 ? reference.reps : null, date: reference.date },
    decision,
    // Conditioning load ranges ship switched off (owner decision 4).
    conditioning_range: null,
  }

  return {
    kind: 'movement',
    context_key: outcome.contextKey,
    exercise_id: context.exerciseId,
    equipment_used: context.equipment,
    policy_version: ADVISORY_POLICY_VERSION,
    evidence_digest: decision.evidence.digest,
    base_revision: 0,
    payload: movementContextPayloadSchema.parse(payload),
  }
}

/** Every prescribed set holds one measured working set in the context's unit: coverage, not a decision. */
function isComplete(attempt: AdvisoryAttempt, context: ComparableContext): boolean {
  const count = attempt.intendedSets
  if (count === null || !Number.isSafeInteger(count) || count < 1) return false
  for (let setNumber = 1; setNumber <= count; setNumber += 1) {
    const rows = attempt.sets.filter((set) => set.setNumber === setNumber)
    if (rows.length !== 1) return false
    const [set] = rows
    if (set.reps === null || set.load === null || set.load.unit !== context.unit || set.load.value <= 0) return false
  }
  return true
}

// ─────────────────────────────────────────────────────────────────────────────
// The compact dated summary
// ─────────────────────────────────────────────────────────────────────────────

async function summaryRecord(input: PreparedContextInput, asOf: string): Promise<PreparedContextRecord> {
  const payload = sessionSummaryOf(input, asOf)
  const summarized = new Set(attendedIn(input, summaryStart(input, asOf), asOf).map((row) => row.id))
  const observations = evidenceIdentities(setEvidence(input.evidence).filter((entry) => summarized.has(entry.session.id)))
  return {
    kind: 'session_summary',
    context_key: SESSION_SUMMARY_CONTEXT_KEY,
    exercise_id: null,
    equipment_used: null,
    policy_version: SESSION_SUMMARY_POLICY_VERSION,
    evidence_digest: await evidenceDigest(observations),
    base_revision: 0,
    payload,
  }
}

const MOVEMENT_PATTERNS: readonly MovementPattern[] = Constants.public.Enums.movement_pattern

/**
 * The compact dated multi-session summary as of `asOf`: seven-day periods
 * ending on it (only those the window fully covers), and every attended
 * session in them. A session counts as attended once it was started; it is
 * completed when it was (the saving session is). Facts only — unknown stays
 * `null`, an abandoned session's patterns are unknown (`[]`), and nothing is
 * weighted or compared with a target.
 */
export function sessionSummaryOf(input: PreparedContextInput, asOf: string): SessionSummaryPayload {
  const periods = summaryPeriods(input, asOf)
  const attended = attendedIn(input, periods.at(-1)?.start ?? asOf, asOf)
  const completed = (row: AttendanceRow) => row.id === input.savingSessionId || (row.completed_at !== null && row.abandoned_at === null)

  for (const row of attended) {
    const period = periods.find((candidate) => row.date >= candidate.start && row.date <= candidate.end)
    if (period === undefined) continue
    period.session_count += 1
    if (completed(row)) period.completed_count += 1
  }

  const evidenceById = new Map(input.evidence.sessions.map((session) => [session.id, session]))
  const sessions = [...attended]
    .sort((left, right) => right.date.localeCompare(left.date))
    .map((row) => {
      const evidence = completed(row) ? evidenceById.get(row.id) : undefined
      return {
        date: row.date,
        session_focus: row.session_focus,
        completed: completed(row),
        patterns: evidence === undefined ? [] : patternsOf(evidence, input.movementPatternOf),
        conditioning_share: evidence === undefined ? null : conditioningShare(evidence, row.requested_duration_mins),
        purposeful_core: evidence === undefined ? null : purposefulCore(evidence),
      }
    })

  return sessionSummaryPayloadSchema.parse({
    version: TRAINING_CONTEXT_PAYLOAD_VERSION,
    as_of: asOf,
    periods,
    sessions,
  })
}

/**
 * Seven-day periods ending on `asOf`, newest first, as many as the advisory
 * horizon holds — and only those the window read completely: when older
 * sessions exist beyond it, a period reaching past its oldest day is left out
 * rather than shown as missed attendance.
 */
function summaryPeriods(input: PreparedContextInput, asOf: string): SessionSummaryPayload['periods'] {
  const oldestRead = input.sessions.reduce<string | null>((oldest, row) => (oldest === null || row.date < oldest ? row.date : oldest), null)
  // The window's oldest day may itself be cut off part-way by the page bound.
  const coveredFrom = input.hasMore && oldestRead !== null ? addDays(oldestRead, 1) : null
  const periods: SessionSummaryPayload['periods'] = []
  for (let index = 0; index < SUMMARY_PERIODS; index += 1) {
    const end = addDays(asOf, -SUMMARY_PERIOD_DAYS * index)
    const start = addDays(end, -(SUMMARY_PERIOD_DAYS - 1))
    if (coveredFrom !== null && start < coveredFrom) break
    periods.push({ start, end, session_count: 0, completed_count: 0 })
  }
  return periods
}

function summaryStart(input: PreparedContextInput, asOf: string): string {
  return summaryPeriods(input, asOf).at(-1)?.start ?? asOf
}

/**
 * The sessions attended between `from` and `asOf`: started and then completed
 * or abandoned, and the saving session. A workout accepted and never started
 * is not attendance.
 */
function attendedIn(input: PreparedContextInput, from: string, asOf: string): AttendanceRow[] {
  return input.sessions.filter(
    (row) =>
      row.date >= from &&
      row.date <= asOf &&
      (row.id === input.savingSessionId || (row.started_at !== null && (row.completed_at !== null || row.abandoned_at !== null))),
  )
}

/** The primary patterns of the movements performed outside preparation and recovery, in vocabulary order. */
function patternsOf(session: SessionEvidence, movementPatternOf: PreparedContextInput['movementPatternOf']): MovementPattern[] {
  const found = new Set<MovementPattern>()
  for (const block of session.blocks) {
    if (PREPARATION_SECTIONS.has(block.role)) continue
    for (const prescription of block.prescriptions) {
      const performed = prescription.sets.some((set) => !set.warmup) || prescription.movementResult !== null
      if (!performed) continue
      const pattern = movementPatternOf?.(prescription.exerciseId)
      if (pattern !== null && pattern !== undefined) found.add(pattern)
    }
  }
  return MOVEMENT_PATTERNS.filter((pattern) => found.has(pattern))
}

/**
 * Measured conditioning time over the session's allotted time, 0–1. Only the
 * conditioning section's measured block time counts; a block skipped or not
 * reached contributes nothing; a block recorded without a measured clock (or
 * an EMOM's assumed schedule) makes the share unknown rather than smaller.
 */
function conditioningShare(session: SessionEvidence, allottedMins: number | null): number | null {
  if (allottedMins === null || !(allottedMins > 0)) return null
  let seconds = 0
  for (const block of session.blocks) {
    if (block.role !== 'conditioning') continue
    if (block.time.basis === 'not_performed') continue
    if (block.time.basis !== 'measured' || block.time.performedSeconds === null) return null
    seconds += block.time.performedSeconds
  }
  return Math.min(1, Math.round((seconds / (allottedMins * 60)) * 10_000) / 10_000)
}

/** Known purposeful core: a core section performed. Anything else is unknown, never absent. */
function purposefulCore(session: SessionEvidence): boolean | null {
  return session.blocks.some((block) => block.role === 'core' && block.performance === 'recorded') ? true : null
}

// ─────────────────────────────────────────────────────────────────────────────
// Reading a stored record: the one fallback every consumer uses
// ─────────────────────────────────────────────────────────────────────────────

type StoredReference = NonNullable<MovementContextPayload['reference']>

/**
 * What a consumer may show or apply for one movement context.
 *
 *   · `decision` — a ready record under the current policy, its decision still
 *     applicable (an increase only within 14 days of the reference it rests
 *     on; `none` is never a decision).
 *   · `reference` — hold the still-valid demonstrated load: an increase that
 *     has expired, a decision from another policy version, or a refresh that
 *     failed (new evidence was not folded in; the demonstrated load stands).
 *   · `defaults` — ordinary program defaults: no record, an unreadable one, no
 *     number, or a record that is pending or invalidated — the evidence it
 *     rested on changed (a correction or clear among it), so its number is
 *     suppressed until the next save refreshes it.
 */
export type PreparedGuidance =
  | { readonly kind: 'decision'; readonly decision: AdvisoryDecision; readonly reference: StoredReference | null }
  | {
      readonly kind: 'reference'
      readonly load: LoadAmount
      readonly reference: StoredReference
      readonly reason: 'increase_expired' | 'older_policy' | 'refresh_failed'
    }
  | {
      readonly kind: 'defaults'
      readonly reason: 'no_record' | 'unreadable' | 'pending' | 'invalidated' | 'no_number' | 'no_reference'
    }

/** Whole days added to a `YYYY-MM-DD` date. */
function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * The guidance one stored movement record supports on `today` (the request's
 * training day). Never an increase from a record that is not ready, current and
 * unexpired; never a number from a pending or invalidated one.
 */
export function preparedMovementGuidance(row: TrainingContextRow | null | undefined, today: string): PreparedGuidance {
  if (row === null || row === undefined) return { kind: 'defaults', reason: 'no_record' }
  if (row.status === 'pending') return { kind: 'defaults', reason: 'pending' }
  if (row.status === 'invalidated') return { kind: 'defaults', reason: 'invalidated' }

  const reading = trainingContextReading(row)
  if (reading.payload.status !== 'ready' || reading.payload.value.kind !== 'movement') {
    return { kind: 'defaults', reason: 'unreadable' }
  }
  const { payload } = reading.payload.value
  const reference = payload.reference
  const hold = (reason: 'increase_expired' | 'older_policy' | 'refresh_failed'): PreparedGuidance =>
    reference === null ? { kind: 'defaults', reason: 'no_reference' } : { kind: 'reference', load: reference.load, reference, reason }

  if (row.status === 'failed') return hold('refresh_failed')
  const { decision } = payload
  if (decision === null || row.policy_version !== ADVISORY_POLICY_VERSION || !isCurrentAdvisoryDecision(decision)) {
    return hold('older_policy')
  }
  if (decision.kind === 'none') return { kind: 'defaults', reason: 'no_number' }
  if (decision.kind === 'increase') {
    if (reference === null || today > addDays(reference.date, ADVISORY_POLICY.increase.newestWithinDays)) return hold('increase_expired')
  }
  return { kind: 'decision', decision, reference }
}
