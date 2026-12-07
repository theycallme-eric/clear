/**
 * Workout v4 TASK-012 (REQ-011) — computing the prepared training context in
 * the app's save path, before the one database call that saves.
 *
 * The owner's direction (decision 3, 2026-12-02): no new queue, no scheduler,
 * no open-browser promise and no new public automation — the prepared context
 * is refreshed in the same database call that saves the workout or confirms the
 * observation. So the TypeScript policy runs here, in the save path, *before*
 * that call, and its result travels inside it:
 *
 *   · `forCompletion(sessionId)` — the session as its completion will leave it
 *     (its own confirmed observations, completed) plus the window of earlier
 *     confirmed sessions, through TASK-008's reader, evaluated with TASK-011's
 *     engine. `complete_session_with_context` completes the session and writes
 *     the records in one transaction.
 *   · `forObservation(sessionId, mutation)` — a supported late actual: a queued
 *     set that reaches a session already completed. The same computation with
 *     that write applied; `mutate_set_observation_with_context` confirms the set
 *     and writes the records in one transaction. Null when the session is not
 *     completed — an observation in an active workout is not evidence yet, and
 *     its completion carries the refresh.
 *
 * Neither ever fails the save. Anything that goes wrong here — a read, a parse,
 * a slow network past `timeoutMs` — becomes a `failed` document; the call still
 * saves, and the database marks the affected records failed so no consumer
 * reads a stale increase from them.
 *
 * Reads only, and bounded: the reader's window (`PREPARED_CONTEXT_WINDOW`
 * sessions), the same page for attendance, the saving session's
 * reconstruction, the user's stored record states and the catalog's primary
 * movement patterns. The token is read from the live session per call.
 *
 * Hosted latency (repair round 1). On the shared test backend a reconstruction
 * or the history page sometimes runs past the `authenticated` role's statement
 * timeout (8 s; SQLSTATE 57014, answered 500), more often when many run at
 * once. So every read here (and in TASK-008's reader) is retried through such a
 * transient failure (`read-retry.ts`), the small reads and the saving session's
 * reconstruction go first and the window after them (at most four requests in
 * flight, the reader's own batch), and a failure names its cause in the
 * `failed` document's code (for example `evidence_read_failed_57014`).
 */
import { createError, ErrorCode, err, isErr, type AppError, type Result } from '../state/errors'
import { parseBoundary, performedEvidenceSchema, trainingContextListSchema, type PerformedEvidence, type TrainingContextRow } from '../state/schemas'
import type { SetObservationMutation } from '../state/set-observation-mutation'
import { sessionEvidence } from '../state/v4-observation-evidence'
import {
  asCompleted,
  failedRefresh,
  observationBasis,
  preparedContextRecords,
  TRAINING_CONTEXT_REFRESH_VERSION,
  trainingContextRefreshSchema,
  withObservation,
  withSession,
  type TrainingContextRefresh,
} from '../state/v4-prepared-context'
import type { Enums } from './database.types'
import type { AuthClient } from './auth'
import { createHistoryClient } from './history'
import { retryingReads } from './read-retry'
import { createSupabaseClient, type SupabaseClient, type SupabaseConfig } from './supabase'
import { createObservationReader, OBSERVATION_WINDOW_DEFAULT } from './v4-observation-reader'

/**
 * Sessions a refresh reads: TASK-008's default window ("a refresh reads the
 * affected window, not the whole history"). Initialization and repair read the
 * same window, so a record is the same whichever path wrote it.
 */
export const PREPARED_CONTEXT_WINDOW = OBSERVATION_WINDOW_DEFAULT

/**
 * How long the save waits for the computation before saving with a `failed`
 * document. The hosted database cancels one statement at 8 s (the
 * `authenticated` role's statement timeout); the computation must survive one
 * such cancellation, its retry and the rest of the reads, so 20 s — measured
 * refreshes of short histories take a few seconds. Past it the workout still
 * completes and the affected records are marked failed (never a stale
 * increase) until the next save refreshes them.
 */
export const PREPARED_CONTEXT_TIMEOUT_MS = 20_000

export interface PreparedContextClient {
  /** The refresh `sessionId`'s completion carries. Never rejects: a failure is a `failed` document. */
  forCompletion(sessionId: string): Promise<TrainingContextRefresh>
  /**
   * The refresh a confirmed observation write into an already completed
   * session carries, or null when that session is not completed (no context
   * reads an active or abandoned session, so nothing is refreshed).
   */
  forObservation(sessionId: string, mutation: SetObservationMutation): Promise<TrainingContextRefresh | null>
  /** The user's stored prepared context records, as RLS shows them. */
  records(userId: string): Promise<Result<TrainingContextRow[]>>
}

export interface PreparedContextClientConfig {
  /** Asked for the access token per call, so a rotated token is never stale. */
  readonly auth: Pick<AuthClient, 'getSession'>
  /** The project, minus the token this module supplies per call. */
  readonly supabase: Omit<SupabaseConfig, 'accessToken'>
  /** The instant a completion or confirmation is stamped with; the database stamps its own. */
  readonly now?: () => Date
  readonly timeoutMs?: number
}

type MovementPattern = Enums<'movement_pattern'>

/** Why a computation did not produce records — the `failed` document's code. */
class RefreshFailure extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export function createPreparedContextClient({
  auth,
  supabase,
  now = () => new Date(),
  timeoutMs = PREPARED_CONTEXT_TIMEOUT_MS,
}: PreparedContextClientConfig): PreparedContextClient {
  const reader = createObservationReader({ auth, supabase })
  // This client's own reads, retried the way the reader's are. Its one write
  // path is the saving call, which is never sent from here.
  const reads = retryingReads((input, init) => (supabase.fetch ?? globalThis.fetch)(input, init))

  const connect = async (): Promise<{ userId: string; db: SupabaseClient; config: SupabaseConfig }> => {
    const session = await auth.getSession()
    if (isErr(session) || session.value === null) throw new RefreshFailure('unauthenticated')
    const config: SupabaseConfig = { ...supabase, fetch: reads, accessToken: session.value.accessToken }
    return { userId: session.value.user.id, db: createSupabaseClient(config), config }
  }

  /** The value, or a failure whose code says which read failed and how (SQLSTATE, status or error code). */
  const must = <T,>(result: Result<T>, code: string): T => {
    if (isErr(result)) throw new RefreshFailure(`${code}_${causeOf(result.error)}`)
    return result.value
  }

  /**
   * The computation both saving paths share. `final` turns the saving session's
   * reconstruction into what the database will hold after the call, or null
   * when the call will refresh nothing.
   */
  const compute = async (
    sessionId: string,
    final: (reconstruction: PerformedEvidence) => PerformedEvidence | null,
  ): Promise<TrainingContextRefresh | null> => {
    const { userId, db, config } = await connect()
    // First the saving session and the three small reads (stored states before
    // the window, so a record another save stores meanwhile is detected by its
    // revision), then the window: never more than four requests in flight.
    const [target, page, stored, patterns] = await Promise.all([
      db.rpc('session_as_performed', { p_session_id: sessionId }),
      createHistoryClient(config).page(userId, { limit: PREPARED_CONTEXT_WINDOW }),
      db.from('training_contexts').select({ columns: ['context_key', 'status', 'policy_version', 'source_revision'], where: { user_id: userId } }),
      db.from('exercise_pattern_weights').select({ columns: ['exercise_id', 'movement_pattern'], where: { is_primary: true } }),
    ])

    const raw = must(target, 'saving_session_read_failed')
    if (raw === null) throw new RefreshFailure('saving_session_not_found')
    const reconstruction = must(parseBoundary(performedEvidenceSchema, raw), 'saving_session_unreadable')
    const saved = final(reconstruction)
    if (saved === null) return null

    const window = must(await reader.read(userId, { limit: PREPARED_CONTEXT_WINDOW }), 'evidence_read_failed')
    const rows = must(page, 'attendance_read_failed')
    const storedRows = must(stored, 'stored_context_read_failed')
    const primary = new Map<string, MovementPattern>()
    for (const row of must(patterns, 'catalog_patterns_read_failed')) primary.set(row.exercise_id, row.movement_pattern)

    const sessions = rows.sessions.some((row) => row.id === sessionId)
      ? rows.sessions.map((row) => (row.id === sessionId ? saved.session : row))
      : [saved.session, ...rows.sessions]

    const computation = await preparedContextRecords({
      evidence: withSession(window, sessionEvidence(saved)),
      savingSessionId: sessionId,
      sessions,
      hasMore: rows.hasMore,
      movementPatternOf: (exerciseId) => primary.get(exerciseId) ?? null,
      stored: storedRows.map((row) => ({
        context_key: String(row.context_key),
        status: row.status,
        policy_version: String(row.policy_version),
        source_revision: Number(row.source_revision ?? 0),
      })),
    })

    return trainingContextRefreshSchema.parse({
      version: TRAINING_CONTEXT_REFRESH_VERSION,
      status: 'computed',
      session_id: sessionId,
      as_of: computation.asOf,
      observations: observationBasis(saved),
      records: computation.records,
    })
  }

  /** The computation, bounded in time; any failure becomes the `failed` document. */
  const bounded = async (
    sessionId: string,
    final: (reconstruction: PerformedEvidence) => PerformedEvidence | null,
  ): Promise<TrainingContextRefresh | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new RefreshFailure('refresh_timeout')), timeoutMs)
    })
    try {
      return await Promise.race([compute(sessionId, final), timeout])
    } catch (error) {
      return failedRefresh(
        sessionId,
        error instanceof RefreshFailure ? error.code : `refresh_compute_failed_${error instanceof Error ? error.name : 'unknown'}`,
      )
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  return {
    async forCompletion(sessionId) {
      const completedAt = now().toISOString()
      // A session completion would refuse is answered with a document the
      // database will not apply (it applies a refresh only to a completed session).
      const refresh = await bounded(sessionId, (reconstruction) => asCompleted(reconstruction, completedAt))
      return refresh ?? failedRefresh(sessionId, 'session_not_active')
    },

    async forObservation(sessionId, mutation) {
      const confirmedAt = now().toISOString()
      return bounded(sessionId, (reconstruction) =>
        reconstruction.state === 'completed' ? withObservation(reconstruction, mutation, confirmedAt) : null,
      )
    },

    async records(userId) {
      try {
        const { db } = await connect()
        const rows = await db.from('training_contexts').select({ where: { user_id: userId } })
        if (isErr(rows)) return rows
        return parseBoundary(trainingContextListSchema, rows.value, { code: ErrorCode.PERSISTENCE_READ_FAILED })
      } catch {
        return err(createError(ErrorCode.AUTH_UNAUTHENTICATED))
      }
    },
  }
}

/** The most specific cause an error carries: the SQLSTATE, else the HTTP status, else its code. */
function causeOf(error: AppError): string {
  const details = error.details ?? {}
  const cause = details.pgCode ?? details.status ?? error.code
  return String(cause)
}
