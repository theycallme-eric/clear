import { Card } from '../../ui/card'
import type { Workspace } from './navigation'

export function LifecycleSettings({ track }: Workspace) {
  return (
    <Card heading="Track settings">
      <p>Race date · {track.plan.raceDate}</p>
    </Card>
  )
}
