import { IconButton, Pencil } from '../../design-system/index'
import { Card } from '../../ui/card'
import type { Workspace } from './navigation'

export function Lifecycle({ track, openSetup }: Workspace) {
  return (
    <Card heading="HYROX preparation" meta={<IconButton label="Track settings" icon={<Pencil size={18} />} onClick={openSetup} />}>
      <div className="hy-stack-tight">
        {track.plan.goal && <p style={{ overflowWrap: 'anywhere' }}>{track.plan.goal}</p>}
        <p className="hy-review-small">Race date · {track.plan.raceDate}</p>
      </div>
    </Card>
  )
}
