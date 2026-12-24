import { createContext, use, useCallback, useMemo } from 'react'
import { createHistoryClient } from '../../data/history'
import { configFromEnv } from '../../data/supabase'
import { createError, err, ErrorCode, ok, type Result } from '../../state/errors'
import { historyQueryPrefix } from '../../state/history-queries'
import { projectTraining, type TrainingClock, type TrainingRows } from '../../state/hyrox/training'
import { useQuery, type QueryResult } from '../../state/query'
import type { HistorySessionRow } from '../../state/schemas'
import { appAuthClients } from '../auth-client'
import { loadActivities } from './activity-access'
import { useReleaseOnExit } from './useActivities'

// CLEAR Finish already invalidates the entire owner history prefix. There
// are no independent week, range or trend caches to drift after a correction.
export function trainingKey(owner: string) {
  return historyQueryPrefix(owner) + 'training'
}

const denied = () => err(createError(ErrorCode.AUTH_UNAUTHORIZED))

export async function loadTraining(owner: string): Promise<Result<TrainingRows>> {
  const config = configFromEnv(import.meta.env)
  if (!config.ok) return config
  const sessions: HistorySessionRow[] = []
  // Keep pages private until both readers succeed. A retry starts at page
  // zero, including after a sign-out or a failed second-source read.
  for (;;) {
    const session = await appAuthClients().auth.getSession()
    if (!session.ok) return session
    if (session.value?.user.id !== owner) return denied()
    const history = createHistoryClient({ ...config.value, accessToken: session.value.accessToken })
    const page = await history.page(owner, { offset: sessions.length, limit: 250 })
    if (!page.ok) return page
    if (page.value.sessions.some(row => row.user_id !== owner)) return denied()
    sessions.push(...page.value.sessions)
    if (!page.value.hasMore) break
  }
  // This repository checks the live owner before and after its paged read.
  const activities = await loadActivities(owner)
  return activities.ok ? ok({ sessions, activities: activities.value }) : activities
}

export const TrainingReaderContext = createContext(loadTraining)

export function useTrainingRead(owner: string, clock: TrainingClock): QueryResult<ReturnType<typeof projectTraining>> {
  const key = owner ? trainingKey(owner) : null
  useReleaseOnExit(key)
  const read = use(TrainingReaderContext)
  const { state, refetch } = useQuery(key, useCallback(() => read(owner), [read, owner]))
  const { now, timeZone, marks } = clock
  const projected = useMemo(() => {
    if (state.status !== 'ready') return state
    try {
      return { status: 'ready' as const, data: projectTraining(state.data, { now, timeZone, marks }) }
    } catch {
      return { status: 'error' as const, error: createError(ErrorCode.VALIDATION_INVALID_FORMAT) }
    }
  }, [state, now, timeZone, marks])
  return { state: projected, refetch }
}
