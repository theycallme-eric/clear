/**
 * V4 TASK-013 (REQ-013) — the one bounded, authenticated, user-scoped read of
 * the prepared training context, shared by `generate-workout` and
 * `generate-section`.
 *
 * One PostgREST `GET` on `training_contexts` with the caller's token: the
 * caller's compact summary and the movement records of the request's
 * candidates (`preparedContextQuery`), at most `PREPARED_CONTEXT_BOUND.lookupRows`
 * rows, abandoned after `lookupTimeoutMs`. It reads stored records only — no
 * workout history, no evidence, no engine run, no refresh and no wait for one —
 * and turns them into the compact structured input composition is given
 * (`compactTrainingContextFor`). It writes nothing.
 *
 * Its answer is advisory context. Every failure — transport, timeout, a
 * refusal, an unreadable answer — is returned as an error, and the callers
 * (`readPreparedContext`) compose on the ordinary baseline: a lookup error
 * never blocks Generate.
 */
import {
  ErrorCode,
  createError,
  err,
  ok,
  type AppError,
  type Result,
} from '../../../src/state/errors.ts'
import {
  trainingContextRowSchema,
  type CompactTrainingContext,
  type TrainingContextRow,
} from '../../../src/state/schemas.ts'
import {
  PREPARED_CONTEXT_BOUND,
  compactTrainingContextFor,
  preparedContextQuery,
  type PreparedContextScope,
} from '../../../src/state/v4-generation-context.ts'

export const PREPARED_CONTEXT_SOURCE = 'training_contexts'

export interface PreparedContextLookupConfig {
  readonly url: string
  readonly anonKey: string
  readonly accessToken: string
  readonly fetch?: typeof globalThis.fetch
  /** Injected in tests; `PREPARED_CONTEXT_BOUND.lookupTimeoutMs` otherwise. */
  readonly timeoutMs?: number
}

/** The compact context for one composition, or null for the ordinary baseline. */
export type PreparedContextLookup = (
  userId: string,
  scope: PreparedContextScope,
) => Promise<Result<CompactTrainingContext | null, AppError>>

export function createPreparedContextLookup(config: PreparedContextLookupConfig): PreparedContextLookup {
  const base = `${config.url.replace(/\/+$/, '')}/rest/v1`
  const fetchImpl = config.fetch ?? globalThis.fetch
  const timeoutMs = config.timeoutMs ?? PREPARED_CONTEXT_BOUND.lookupTimeoutMs
  const source = PREPARED_CONTEXT_SOURCE

  return async (userId, scope) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let payload: unknown
    try {
      const response = await fetchImpl(`${base}/${source}?${preparedContextQuery(userId, scope)}`, {
        method: 'GET',
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${config.accessToken}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      })
      if (!response.ok) {
        return err(createError(ErrorCode.PERSISTENCE_READ_FAILED, { details: { source, status: response.status } }))
      }
      payload = await response.json()
    } catch {
      // Not the thrown error's message: a transport error can quote the request.
      return err(
        createError(controller.signal.aborted ? ErrorCode.NETWORK_TIMEOUT : ErrorCode.NETWORK_SERVER_ERROR, {
          details: { source },
        }),
      )
    } finally {
      clearTimeout(timer)
    }

    if (!Array.isArray(payload) || payload.length > PREPARED_CONTEXT_BOUND.lookupRows) {
      return err(createError(ErrorCode.PERSISTENCE_READ_FAILED, { details: { source } }))
    }
    // A row this build cannot read is left out (ordinary defaults for it), and
    // only the caller's own rows are ever read — RLS is the authority; this is
    // the defence beside it.
    const rows: TrainingContextRow[] = []
    for (const raw of payload) {
      const row = trainingContextRowSchema.safeParse(raw)
      if (row.success && row.data.user_id === userId) rows.push(row.data)
    }
    try {
      return ok(compactTrainingContextFor(rows, scope))
    } catch {
      return err(createError(ErrorCode.PERSISTENCE_READ_FAILED, { details: { source } }))
    }
  }
}
