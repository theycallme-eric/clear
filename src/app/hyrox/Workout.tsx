import { useSearchParams } from 'react-router-dom'
import { Button } from '../../design-system/index'
import { performedWorkout, effectiveStrengthRevision } from '../../state/hyrox/recipes'
import { hyroxCivilDateSchema, type HyroxActivity } from '../../state/schemas'
import { Card } from '../../ui/card'
import { WrittenWorkout } from '../../ui/hyrox/WrittenWorkout'
import { LoadingView } from '../../ui/view-state'
import { savedStrengthWorkout } from './assignment'
import type { Workspace } from './navigation'
import { useActivities } from './useActivities'

function resolve(id: string, query: URLSearchParams, rows: HyroxActivity[], track: string) {
  const requested = query.getAll('activity')
  const row = rows.find(item => item.id === requested[0])
  if (requested.length && (requested.length !== 1 || row?.track_id !== track)) return
  const workout = row ? savedStrengthWorkout(row)
    : performedWorkout({ contentId: id, contentRevision: effectiveStrengthRevision })
  if (!workout || workout.id !== id) return
  for (const name of ['revision', 'contentRevision', 'version']) {
    const values = query.getAll(name)
    if (values.length > 1 || (values.length && values[0] !== workout.contentRevision)) return
  }
  return workout
}

export function Workout({ owner, track, id, overview, openDay, tab }: Workspace & { id: string }) {
  const [query] = useSearchParams()
  const linked = query.has('activity')
  const { state, refetch } = useActivities(linked ? owner : '')
  const from = hyroxCivilDateSchema.safeParse(query.get('from'))
  const progress = query.get('back') === 'progress' || tab === 'progress'
  const workout = resolve(id, query, state.status === 'ready' ? state.data : [], track.id)
  const loading = linked && state.status === 'loading'
  const failed = linked && state.status === 'error'
  return (
    <div className="hy-stack">
      {loading ? <LoadingView label="Reading saved workout" />
        : workout ? <WrittenWorkout workout={workout} />
        : <Card heading="Workout unavailable">
          <p>This version couldn’t be opened.</p>
          {failed && <Button onClick={refetch}>Try again</Button>}
        </Card>}
      {progress ? <Button onClick={() => overview({ tab: 'progress', history: 'open' })}>Back to Progress</Button>
        : from.success ? <Button onClick={() => openDay(from.data)}>Back to Day</Button>
        : <Button onClick={() => overview({ tab: 'workouts' })}>Back to workouts</Button>}
    </div>
  )
}
