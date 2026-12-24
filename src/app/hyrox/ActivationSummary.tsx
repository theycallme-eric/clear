import { projectSchedule } from '../../state/hyrox/schedule'
import type { Workspace } from './navigation'

export function ActivationSummary({ track }: Pick<Workspace, 'track'>) {
  const { plan, activation_date: start, time_zone: zone } = track
  const sessions = projectSchedule(plan, start).reduce((n, day) => n + day.components.length, 0)
  return (
    <div className="hy-stack-tight" style={{ overflowWrap: 'anywhere' }}>
      <p className="hy-review-small">Started · {start} · {zone}</p>
      <p className="hy-review-small">{sessions} {sessions === 1 ? 'session' : 'sessions'} including optional work and race day</p>
    </div>
  )
}
