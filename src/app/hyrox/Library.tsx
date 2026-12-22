import { Card } from '../../ui/card'
import type { Workspace } from './navigation'

export function Library({ track }: Workspace) {
  const count = track.plan.days.filter(day => day.date >= track.activation_date &&
    day.components.some(c => c.kind === 'workout' && c.sessionKind === 'strength')).length
  return <Card heading="Strength workouts"><p>Scheduled · {count}</p></Card>
}
