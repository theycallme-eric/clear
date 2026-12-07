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
 * Reads only, a constant few per save (repair round 2), whatever the history:
 *
 *   1. **The window, in one request** — the history page's own query (the
 *      user's newest `PREPARED_CONTEXT_WINDOW` sessions, newest first) with each
 *      session's sections, blocks, block results, prescriptions, set logs and
 *      movement results embedded. `performedFromTree` shapes each completed
 *      session exactly as `session_as_performed` does (the same rows, order and
 *      "performed" rule) and parses it with TASK-008's `performedEvidenceSchema`;
 *      TASK-008's derivation (`observationEvidence`) and TASK-011's engine then
 *      run unchanged. The same rows are the attendance rows.
 *   2. **The stored record states** (key, status, policy version, revision).
 *   3. **The catalog's primary movement patterns** — once per client.
 *
 * The saving session normally arrives in the window; only when it does not (a
 * late set for a session older than the window) is it read on its own with
 * `session_as_performed`. Why not TASK-008's reader here: it sends one
 * `session_as_performed` per completed session, and on the hosted backend
 * (every RPC around a second, the `authenticated` role cancelling a statement
 * at 8 s) that grew with the history until a 30-session window could not fit
 * the save's time bound. The reader is unchanged for its other consumers.
 *
 * Every read is retried through a transient server failure (`read-retry.ts`),
 * and a failure names its cause in the `failed` document's code (for example
 * `window_read_failed_57014`). The token is read from the live session per call.
 */
import { createError, ErrorCode, err, isErr, type AppError, type Result } from '../state/errors'
import {
  parseBoundary,
  performedEvidenceSchema,
  trainingContextListSchema,
  type PerformedEvidence,
  type TrainingContextRow,
  type WorkoutSessionRow,
} from '../state/schemas'
import { sessionStateOf } from '../state/session-machine'
import type { SetObservationMutation } from '../state/set-observation-mutation'
import { observationEvidence } from '../state/v4-observation-evidence'
import {
  asCompleted,
  failedRefresh,
  observationBasis,
  preparedContextRecords,
  TRAINING_CONTEXT_REFRESH_VERSION,
  trainingContextRefreshSchema,
  withObservation,
  type TrainingContextRefresh,
} from '../state/v4-prepared-context'
import type { Enums, Tables } from './database.types'
import type { AuthClient } from './auth'
import { retryingReads } from './read-retry'
import { createSupabaseClient, type SupabaseClient, type SupabaseConfig } from './supabase'
import { OBSERVATION_WINDOW_DEFAULT } from './v4-observation-reader'

/**
 * Sessions a refresh reads: TASK-008's default window ("a refresh reads the
 * affected window, not the whole history"). Initialization and repair read the
 * same window, so a record is the same whichever path wrote it.
 */
export const PREPARED_CONTEXT_WINDOW = OBSERVATION_WINDOW_DEFAULT

/**
 * How long the save waits for the computation before saving with a `failed`
 * document: the safety net, not the expected time. A save sends two or three
 * reads in parallel, so it normally takes about one round trip; the bound must
 * still survive one statement cancelled at the hosted `authenticated` role's
 * 8 s timeout and its retry, hence 20 s. Past it the workout still completes
 * and the affected records are marked failed (never a stale increase) until
 * the next save refreshes them.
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
  // This client's reads, retried through a transient server failure. Its one
  // write path is the saving call, which is never sent from here.
  const reads = retryingReads((input, init) => (supabase.fetch ?? globalThis.fetch)(input, init))
  /** The catalog's primary patterns, read once: the catalog does not change under a running app. */
  let catalogPatterns: Promise<ReadonlyMap<string, MovementPattern>> | null = null

  const connect = async (): Promise<{ userId: string; db: SupabaseClient }> => {
    const session = await auth.getSession()
    if (isErr(session) || session.value === null) throw new RefreshFailure('unauthenticated')
    return { userId: session.value.user.id, db: createSupabaseClient({ ...supabase, fetch: reads, accessToken: session.value.accessToken }) }
  }

  const patternsFrom = (db: SupabaseClient): Promise<ReadonlyMap<string, MovementPattern>> => {
    if (catalogPatterns === null) {
      catalogPatterns = db
        .from('exercise_pattern_weights')
        .select({ columns: ['exercise_id', 'movement_pattern'], where: { is_primary: true } })
        .then((rows) => new Map(must(rows, 'catalog_patterns_read_failed').map((row) => [row.exercise_id, row.movement_pattern])))
      // A failed read is not kept: the next save asks again.
      catalogPatterns.catch(() => {
        catalogPatterns = null
      })
    }
    return catalogPatterns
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
    const { userId, db } = await connect()
    // Three reads in parallel, whatever the history's length. The stored states
    // are read with the window, so a record another save stores afterwards is
    // detected by its revision rather than overwritten.
    const [tree, stored, primary] = await Promise.all([
      db.from('workout_sessions').select({
        columns: [WINDOW_TREE] as unknown as readonly (keyof Tables<'workout_sessions'> & string)[],
        where: { user_id: userId },
        order: [
          { column: 'date', ascending: false },
          { column: 'created_at', ascending: false },
        ],
        // One row past the window: its presence is the whole of `hasMore`.
        limit: PREPARED_CONTEXT_WINDOW + 1,
      }),
      db.from('training_contexts').select({ columns: ['context_key', 'status', 'policy_version', 'source_revision'], where: { user_id: userId } }),
      patternsFrom(db),
    ])

    const confirmedAt = now().toISOString()
    const windowRows = must(tree, 'window_read_failed') as unknown[]
    const hasMore = windowRows.length > PREPARED_CONTEXT_WINDOW
    const window = windowRows.slice(0, PREPARED_CONTEXT_WINDOW).map((row) => must(performedFromTree(row, confirmedAt), 'window_unreadable'))

    // The saving session as the call will leave it: from the window, or read
    // on its own when it is older than the window.
    let target = window.find((entry) => entry.session.id === sessionId)
    if (target === undefined) {
      const raw = must(await db.rpc('session_as_performed', { p_session_id: sessionId }), 'saving_session_read_failed')
      if (raw === null) throw new RefreshFailure('saving_session_not_found')
      target = must(parseBoundary(performedEvidenceSchema, raw), 'saving_session_unreadable')
    }
    const saved = final(target)
    if (saved === null) return null

    const storedRows = must(stored, 'stored_context_read_failed')
    const reconstructions = [saved, ...window.filter((entry) => entry.session.id !== sessionId)]
    const sessions: WorkoutSessionRow[] = window.some((entry) => entry.session.id === sessionId)
      ? window.map((entry) => (entry.session.id === sessionId ? saved.session : entry.session))
      : [saved.session, ...window.map((entry) => entry.session)]
    // TASK-008's derivation, unchanged: completed sessions only, newest first.
    const evidence = observationEvidence({
      userId,
      window: { offset: 0, limit: PREPARED_CONTEXT_WINDOW, sessionsRead: window.length, hasMore },
      reconstructions,
      restDays: [],
    })

    const computation = await preparedContextRecords({
      evidence,
      savingSessionId: sessionId,
      sessions,
      hasMore,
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

// ─────────────────────────────────────────────────────────────────────────────
// The window in one request, shaped as `session_as_performed` shapes a session
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Each session with every row `session_reconstruction` reads for it: sections,
 * blocks with their result, prescriptions with their set logs and movement
 * result. Owner-only RLS applies to every embedded table, as to the RPC.
 */
export const WINDOW_TREE =
  '*,workout_sections(*,workout_blocks(*,block_results(*),workout_exercises(*,exercise_set_logs(*),block_movement_results(*))))'

type Row = Record<string, unknown>

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rowsOf(value: unknown): Row[] {
  if (Array.isArray(value)) return value.filter(isRow)
  return isRow(value) ? [value] : []
}

/** A one-to-one embed arrives as an object or a one-row array, depending on how PostgREST reads the key. */
function oneOf(value: unknown): Row | null {
  return rowsOf(value)[0] ?? null
}

const byNumber = (key: string) => (left: Row, right: Row) => Number(left[key]) - Number(right[key])

/** `order by we.order_index, we.created_at` */
function prescriptionOrder(left: Row, right: Row): number {
  return byNumber('order_index')(left, right) || String(left.created_at).localeCompare(String(right.created_at))
}

/**
 * One session of the window as `session_as_performed` returns it: the same
 * envelope (`as_of` is the completion, else the abandonment, else now), the
 * same order (sections and blocks by `order_index`, prescriptions by
 * `order_index` then `created_at`, set logs by `set_number`) and the same
 * "performed" rule (an active prescription, or one started, logged against or
 * carrying a movement result). Parsed with TASK-008's `performedEvidenceSchema`.
 */
export function performedFromTree(tree: unknown, now: string): ReturnType<typeof parseBoundary<PerformedEvidence>> {
  if (!isRow(tree) || !Array.isArray(tree.workout_sections)) {
    return parseBoundary(performedEvidenceSchema, null)
  }
  const { workout_sections: sectionRows, ...session } = tree
  const lifecycle = {
    started_at: (session.started_at ?? null) as string | null,
    completed_at: (session.completed_at ?? null) as string | null,
    abandoned_at: (session.abandoned_at ?? null) as string | null,
  }
  const sections = rowsOf(sectionRows)
    .sort(byNumber('order_index'))
    .map(({ workout_blocks: blockRows, ...section }) => ({
      section,
      blocks: rowsOf(blockRows)
        .sort(byNumber('order_index'))
        .map(({ block_results: result, workout_exercises: exerciseRows, ...block }) => ({
          block,
          block_result: oneOf(result),
          exercises: rowsOf(exerciseRows)
            .sort(prescriptionOrder)
            .map(({ exercise_set_logs: logs, block_movement_results: movement, ...exercise }) => ({
              exercise,
              set_logs: rowsOf(logs).sort(byNumber('set_number')),
              movement_result: oneOf(movement),
            }))
            .filter(
              (entry) =>
                entry.exercise.revision_status === 'active' ||
                entry.exercise.execution_status !== 'not_started' ||
                entry.set_logs.length > 0 ||
                entry.movement_result !== null,
            ),
        })),
    }))

  return parseBoundary(performedEvidenceSchema, {
    reconstruction: 'performed',
    as_of: lifecycle.completed_at ?? lifecycle.abandoned_at ?? now,
    session,
    state: sessionStateOf(lifecycle),
    sections,
  })
}
