import { countdown, projectSchedule } from '../../state/hyrox/schedule'
import type { Workspace } from './navigation'

export function ActivationSummary({ track, today }: Pick<Workspace, 'track' | 'today'>) {
  const { plan, activation_date: start, time_zone: zone } = track
  const days = countdown(today, plan.raceDate)
  const sessions = projectSchedule(plan, start).reduce((n, day) => n + day.components.length, 0)
  return (
    <div className="hy-stack-tight" style={{ overflowWrap: 'anywhere' }}>
      <p className="hy-metric-value">{days < 0 ? 'Race date passed' : days + (days === 1 ? ' day' : ' days') + ' to race'}</p>
      {plan.goal && <p>{plan.goal}</p>}
      <p className="hy-note">Race date · {plan.raceDate}</p>
      <p className="hy-review-small">Started · {start} · {zone}</p>
      <p className="hy-review-small">{sessions} {sessions === 1 ? 'session' : 'sessions'} including race day</p>
    </div>
  )
}
