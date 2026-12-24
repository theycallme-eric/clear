import { Button } from '../../design-system/index'
import { PreparationSummary, RequiredSessions } from '../../ui/hyrox/PreparationSummary'
import { calendarState } from './calendar'
import type { Workspace } from './navigation'
import { useActivities } from './useActivities'

export function Lifecycle({ owner, track, today, openSetup, tab }: Workspace) {
  const { state, refetch } = useActivities(owner)
  return (
    <PreparationSummary today={today} raceDate={track.plan.raceDate} goal={track.plan.goal}
      paused={track.paused} openSetup={openSetup}>
      {state.status === 'ready' ? <RequiredSessions {...calendarState(track, state.data)} />
        : state.status === 'loading' ? <p role="status">Reading required sessions…</p>
        : <>
          <p className="hy-note">Required session count unavailable.</p>
          {/* Plan and Progress already offer retry for the same account query. */}
          {tab === 'workouts' && <Button onClick={refetch}>Try again</Button>}
        </>}
    </PreparationSummary>
  )
}
