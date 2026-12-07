/**
 * V4 TASK-014 — the prepared movement records Review reads, as a query keyed
 * by `user.id` (the precedent `anchor-queries.ts` set).
 *
 * One entry per user: Review picks each prescription's record out of it by
 * its context key, so swapping a movement or regenerating a section reads
 * nothing again. A completion refreshes the records in its own saving call
 * (TASK-012), so `/workout`'s Finish resets this key and the next Review reads
 * them afresh. Nothing here writes.
 */
import { useCallback } from 'react'

import { useAuth } from './auth-context'
import { createError, err, ErrorCode, type Result } from './errors'
import { useQuery, type QueryResult } from './query'
import type { TrainingContextRow } from './schemas'
import { useWorkoutClients } from './workout-queries'

export function trainingContextsQueryKey(userId: string): string {
  return `training-contexts:${userId}`
}

export type TrainingContextsQuery = QueryResult<TrainingContextRow[]>

/** The user's stored prepared movement records (TASK-012), as RLS shows them. */
export function useTrainingContextsQuery(enabled = true): TrainingContextsQuery {
  const { user } = useAuth()
  const { trainingContexts } = useWorkoutClients()

  const userId = enabled ? (user?.id ?? null) : null
  const key = userId === null ? null : trainingContextsQueryKey(userId)

  return useQuery(
    key,
    useCallback(
      () => (userId === null ? signedOut() : trainingContexts.movements(userId)),
      [trainingContexts, userId],
    ),
  )
}

function signedOut(): Promise<Result<TrainingContextRow[]>> {
  return Promise.resolve(err(createError(ErrorCode.AUTH_UNAUTHENTICATED)))
}
