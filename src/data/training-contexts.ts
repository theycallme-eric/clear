/**
 * V4 TASK-014 — Review's read of the prepared training context: the athlete's
 * stored movement records (TASK-012's `training_contexts`), as RLS shows them.
 *
 * One read, user-scoped twice over: owner-only RLS is the authority and the
 * `user_id` filter states what the read means. Movement records only (the
 * summary is generation's), newest first, bounded at
 * `PREPARED_TARGETS_ROW_LIMIT`: Review reads them once per signed-in user and
 * picks each prescription's record by its context key, so a swap or a section
 * regeneration needs no second read. The read is retried through a transient
 * server failure as every other read is (`read-retry.ts`); it writes nothing.
 *
 * The token is read from the live session per call, as `anchors.ts` does.
 */
import { createError, ErrorCode, err, isErr, ok, type Result } from '../state/errors'
import { parseBoundary, trainingContextListSchema, type TrainingContextRow } from '../state/schemas'
import type { AuthClient } from './auth'
import { retryingReads } from './read-retry'
import { createSupabaseClient, type SupabaseConfig } from './supabase'

/**
 * Rows one read may return. A record exists per comparable context the athlete
 * has confirmed working sets in; past this many, the newest are read and an
 * older context's prescription shows no number (never a wrong one).
 */
export const PREPARED_TARGETS_ROW_LIMIT = 500

export interface TrainingContextsClient {
  /** The user's stored prepared movement records, newest first. */
  movements(userId: string): Promise<Result<TrainingContextRow[]>>
}

export interface TrainingContextsClientConfig {
  /** Asked for the access token per call, so a rotated token is never stale. */
  readonly auth: Pick<AuthClient, 'getSession'>
  /** The project, minus the token this module supplies per call. */
  readonly supabase: Omit<SupabaseConfig, 'accessToken'>
}

export function createTrainingContextsClient({ auth, supabase }: TrainingContextsClientConfig): TrainingContextsClient {
  const reads = retryingReads((input, init) => (supabase.fetch ?? globalThis.fetch)(input, init))

  return {
    async movements(userId) {
      const session = await auth.getSession()
      if (isErr(session)) return session
      // Owner-only RLS refuses an anonymous read; said rather than asked.
      if (session.value === null) return err(createError(ErrorCode.AUTH_UNAUTHENTICATED))

      const db = createSupabaseClient({ ...supabase, fetch: reads, accessToken: session.value.accessToken })
      const rows = await db.from('training_contexts').select({
        where: { user_id: userId, kind: 'movement' },
        order: [{ column: 'updated_at', ascending: false }, { column: 'context_key' }],
        limit: PREPARED_TARGETS_ROW_LIMIT,
      })
      if (isErr(rows)) return rows

      const parsed = parseBoundary(trainingContextListSchema, rows.value, { code: ErrorCode.PERSISTENCE_READ_FAILED })
      return isErr(parsed) ? parsed : ok(parsed.value)
    },
  }
}
