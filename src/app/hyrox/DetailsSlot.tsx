import { Button } from '../../design-system/index'
import type { SessionSlotProps } from './DaySlots'

// TASK-015 connects the editor to this same credit and trigger.
export function DetailsSlot({ session, credit }: SessionSlotProps) {
  return (
    <Button variant="primary" disabled={!credit}>
      {session.kind === 'run' ? 'Log run' : 'Log workout'}
    </Button>
  )
}
