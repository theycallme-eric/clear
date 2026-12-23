import type { ReactNode } from 'react'
import { createError } from '../../state/errors'
import type { HyroxActivity } from '../../state/schemas'
import type { FlexState } from '../../ui/hyrox/flexible-plan-model'
import { ErrorView, LoadingView } from '../../ui/view-state'
import { calendarState } from './calendar'
import type { Workspace } from './navigation'
import { useActivities } from './useActivities'

export interface CalendarDataProps {
  state: FlexState
  activities: readonly HyroxActivity[]
  reloadActivities: () => void
}

export function CalendarData({ owner, track, children }: Pick<Workspace, 'owner' | 'track'> & {
  children: (data: CalendarDataProps) => ReactNode
}) {
  const { state, refetch } = useActivities(owner)
  if (state.status === 'loading') return <LoadingView label="Reading your HYROX activity" />
  if (state.status === 'error') {
    return (
      <ErrorView title="Your HYROX activity didn’t load" error={createError(state.error.code)}
        onRetry={refetch} actionLabel="Try again" />
    )
  }
  return children({ state: calendarState(track, state.data), activities: state.data, reloadActivities: refetch })
}
