import { useMemo } from 'react'
import { useAuth } from '../state/auth-context'
import { weekFromDates, type WeekDay } from '../state/home'
import type { QueryState } from '../state/query'
import type { Streak } from '../state/streak'
import { useRestDaysQuery } from '../state/rest-day-queries'
import { restDayIndex } from '../state/rest-days'
import { useTrackDate } from './hyrox/lifecycle-date'
import { useTrainingRead } from './hyrox/training-read'

// A count without the rest marks or with only one source can look like a
// broken streak. Publish the strip and count together, even in an empty week.
export function useTrainingWeek() {
  const { user } = useAuth()
  const restDays = useRestDaysQuery()
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const today = useTrackDate(timeZone)
  const marks = useMemo(() => restDays.state.status === 'ready'
    ? restDayIndex(restDays.state.data) : undefined, [restDays.state])
  const clock = useMemo(() => ({ now: new Date(), timeZone, marks, today }), [today, timeZone, marks])
  const query = useTrainingRead(user?.id ?? '', clock)
  const state = useMemo<QueryState<{ week: WeekDay[], streak: Streak }>>(() => {
    if (query.state.status === 'error') return query.state
    if (restDays.state.status === 'error') return restDays.state
    if (query.state.status !== 'ready' || !marks) return { status: 'loading' }
    return {
      status: 'ready',
      data: {
        week: weekFromDates(query.state.data.trainedDays, today, marks),
        streak: query.state.data.streak,
      },
    }
  }, [query.state, restDays.state, marks, today])
  function refetch() {
    query.refetch()
    restDays.refetch()
  }
  return { state, refetch, today, training: query.state }
}
