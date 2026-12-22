import { Button } from '../../design-system/index'
import { Card, CardActions } from '../../ui/card'
import type { Workspace } from './navigation'

export function Workout({ overview }: Workspace & { id: string }) {
  return (
    <Card heading="Workout unavailable">
      <p>This version couldn’t be opened.</p>
      <CardActions>
        <Button onClick={() => overview({ tab: 'workouts' })}>Back to workouts</Button>
      </CardActions>
    </Card>
  )
}
