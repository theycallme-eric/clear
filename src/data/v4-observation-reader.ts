/**
 * Workout v4 TASK-008 (REQ-010) — the bounded, user-scoped reader of confirmed
 * observation evidence.
 *
 * Read-only, and made of reads that already exist:
 *
 *   1. **The window** — HIST-01's history page (`createHistoryClient().page`):
 *      the user's most recent sessions, newest first, `limit` at a time with
 *      `offset` for an older window. Only completed sessions go further: an
 *      active one can still be corrected and an abandoned one is not a session
 *      anchor evidence knows the shape of.
 *   2. **Each completed session** — `session_as_performed` (SES-01b, with
 *      TASK-031's `movement_result` and MIG-A's block effort), parsed with
 *      `performedEvidenceSchema`. Every set log it carries is the observation's
 *      final confirmed revision with its `mutation_revision`; superseded
 *      prescriptions come back with the sets performed against them.
 *   3. **Rest days** — HOME-02's bounded read (`readRestDays`), kept to the
 *      window's dates.
 *
 * No writer, no RPC that writes, no browser draft or queue: a value that has
 * not been confirmed by the database is not evidence. Owner-only RLS on every
 * table these reads touch is the boundary — `userId` states what the read
 * means, and another user's id reads nothing. The meaning of what is read is
 * `src/state/v4-observation-evidence.ts`.
 *
 * The token is read from the live session per call, as `anchors.ts` does.
 *
 * Every read is retried through a transient server failure (`read-retry.ts`):
 * the hosted database cancels a statement past the role's statement timeout
 * (57014, answered 500). That is a moment's failure, not missing evidence; a
 * read still failing after its retries fails the window closed, as before.
 */
import { createError, ErrorCode, err, isErr, ok, type Result } from '../state/errors'
import { parseBoundary, performedEvidenceSchema, type PerformedEvidence, type RestDayRow, type WorkoutSessionRow } from '../state/schemas'
import { observationEvidence, type ObservationEvidence } from '../state/v4-observation-evidence'
import type { AuthClient } from './auth'
import { createHistoryClient } from './history'
import { retryingReads } from './read-retry'
import { readRestDays } from './rest-days'
import { createSupabaseClient, type SupabaseClient, type SupabaseConfig } from './supabase'

/** Sessions per window when the caller names none: several weeks of regular training. */
export const OBSERVATION_WINDOW_DEFAULT = 30

/**
 * The most sessions one read may cover. A refresh reads the affected window,
 * not the whole history; a full replay pages through it with `offset`.
 */
export const OBSERVATION_WINDOW_MAX = 60

/**
 * Reconstructions requested at once: bounded, so a window is never a burst of
 * 60. Two, not four (V4 TASK-012 repair, 2026-12-07): on the hosted backend
 * every statement timeout (57014) was a `session_as_performed` arriving in a
 * burst (five within 250 ms) on a small instance whose `authenticated` role
 * cancels a statement at 8 s; the tables are tiny and indexed. Fewer in flight
 * keeps each well inside that bound.
 */
export const RECONSTRUCTION_CONCURRENCY = 2

export interface ObservationWindowQuery {
  /** Session rows to read, 1 … `OBSERVATION_WINDOW_MAX`. */
  readonly limit?: number
  /** Session rows to skip, for an older window. */
  readonly offset?: number
}

export interface ObservationReader {
  /** The confirmed observation evidence of `userId`'s window. */
  read(userId: string, query?: ObservationWindowQuery): Promise<Result<ObservationEvidence>>
}

export interface ObservationReaderConfig {
  /** Asked for the access token per call, so a rotated token is never stale. */
  readonly auth: Pick<AuthClient, 'getSession'>
  /** The project, minus the token this module supplies per call. */
  readonly supabase: Omit<SupabaseConfig, 'accessToken'>
}

export function createObservationReader({ auth, supabase }: ObservationReaderConfig): ObservationReader {
  // Resolved per request, so a fetch swapped in later is the one used.
  const reads = retryingReads((input, init) => (supabase.fetch ?? globalThis.fetch)(input, init))
  return {
    async read(userId, query = {}) {
      const limit = query.limit ?? OBSERVATION_WINDOW_DEFAULT
      const offset = query.offset ?? 0
      if (!Number.isInteger(limit) || limit < 1 || limit > OBSERVATION_WINDOW_MAX) {
        return err(createError(ErrorCode.VALIDATION_OUT_OF_RANGE, { details: { field: 'limit', min: 1, max: OBSERVATION_WINDOW_MAX } }))
      }
      if (!Number.isInteger(offset) || offset < 0) {
        return err(createError(ErrorCode.VALIDATION_OUT_OF_RANGE, { details: { field: 'offset', min: 0 } }))
      }

      const session = await auth.getSession()
      if (isErr(session)) return session
      if (session.value === null) return err(createError(ErrorCode.AUTH_UNAUTHENTICATED))
      const config: SupabaseConfig = { ...supabase, fetch: reads, accessToken: session.value.accessToken }
      const db = createSupabaseClient(config)

      const page = await createHistoryClient(config).page(userId, { limit, offset })
      if (isErr(page)) return page

      const completed = page.value.sessions.filter(isCompleted)
      const reconstructions: PerformedEvidence[] = []
      for (let start = 0; start < completed.length; start += RECONSTRUCTION_CONCURRENCY) {
        const batch = await Promise.all(
          completed.slice(start, start + RECONSTRUCTION_CONCURRENCY).map((row) => performed(db, row.id)),
        )
        for (const result of batch) {
          // Fail closed: a window missing a session would understate the
          // evidence without saying so.
          if (isErr(result)) return result
          reconstructions.push(result.value)
        }
      }

      const restDays = await readRestDays(db, userId)
      if (isErr(restDays)) return restDays

      return ok(
        observationEvidence({
          userId,
          window: { offset, limit, sessionsRead: page.value.sessions.length, hasMore: page.value.hasMore },
          reconstructions,
          restDays: restDaysInWindow(restDays.value, page.value.sessions, { offset, hasMore: page.value.hasMore }),
        }),
      )
    },
  }
}

function isCompleted(row: WorkoutSessionRow): boolean {
  return row.completed_at !== null && row.abandoned_at === null
}

async function performed(db: SupabaseClient, sessionId: string): Promise<Result<PerformedEvidence>> {
  const payload = await db.rpc('session_as_performed', { p_session_id: sessionId })
  if (isErr(payload)) return payload
  // SQL NULL: the session is not there, or not the caller's. RLS makes the two
  // indistinguishable, and either way it is not evidence.
  if (payload.value === null) {
    return err(createError(ErrorCode.PERSISTENCE_NOT_FOUND, { details: { rpc: 'session_as_performed', sessionId } }))
  }
  return parseBoundary(performedEvidenceSchema, payload.value, { code: ErrorCode.PERSISTENCE_READ_FAILED })
}

/**
 * Rest days within the window's dates: on or after its oldest session when
 * older sessions exist beyond it, and no later than its newest when it is an
 * older window. The first window keeps every recent mark.
 */
function restDaysInWindow(
  rows: readonly RestDayRow[],
  sessions: readonly WorkoutSessionRow[],
  window: { readonly offset: number; readonly hasMore: boolean },
): RestDayRow[] {
  if (sessions.length === 0) return window.offset === 0 ? [...rows] : []
  const dates = sessions.map((row) => row.date).sort()
  const oldest = dates[0]
  const newest = dates[dates.length - 1]
  return rows.filter((row) => (!window.hasMore || row.day >= oldest) && (window.offset === 0 || row.day <= newest))
}
