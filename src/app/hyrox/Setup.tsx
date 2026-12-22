import { Card } from '../../ui/card'
import type { SetupProps } from './navigation'

export function Setup({ track }: SetupProps) {
  return (
    <Card heading={track ? 'Track settings' : 'Prepare for HYROX'}>
      <p>{track ? 'Race date · ' + track.plan.raceDate : 'You need a prepared schedule to start your plan.'}</p>
    </Card>
  )
}
