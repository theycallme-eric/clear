import type { HyroxActivity } from '../../state/schemas'
import type { Session } from '../../ui/hyrox/flexible-plan-model'
import type { ScheduledComponent } from './calendar'
import type { CalendarDataProps } from './CalendarData'
import type { Workspace } from './navigation'

/** day is the open route. date remains the overview return context. */
export interface DaySlotProps extends Workspace, CalendarDataProps {
  day: string
  readOnly: boolean
}

export interface SessionSlotProps extends DaySlotProps {
  component: ScheduledComponent
  session: Session
  credit?: HyroxActivity
}
