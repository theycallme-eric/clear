import { IconButton, Pencil } from '../../design-system/index'
import { Card } from '../../ui/card'
import { ActivationSummary } from './ActivationSummary'
import type { Workspace } from './navigation'

export function Lifecycle({ track, today, openSetup }: Workspace) {
  return (
    <Card heading="HYROX preparation" meta={<IconButton label="Track settings" icon={<Pencil size={18} />} onClick={openSetup} />}>
      {today > track.plan.raceDate
        ? <p role="status">Preparation ended. History and corrections remain available.</p>
        : track.paused && <p role="status">Track paused. Resume in track settings.</p>}
      <ActivationSummary track={track} today={today} />
    </Card>
  )
}
