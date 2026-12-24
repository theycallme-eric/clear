import { PlanCalendar } from '../../ui/hyrox/PlanCalendar'
import type { FlexState } from '../../ui/hyrox/flexible-plan-model'
import { useMonthDescriptions } from './calendarAccessibility'
import { CalendarData } from './CalendarData'
import type { Workspace } from './navigation'

export function Plan(props: Workspace) {
  return (
    <CalendarData {...props}>
      {({ state }) => <Schedule {...props} state={state} />}
    </CalendarData>
  )
}

function Schedule({ state, today, date, view, overview, openDay }: Workspace & { state: FlexState }) {
  const host = useMonthDescriptions(state)
  return (
    <div ref={host} className="hy-stack hyrox-calendar-route" style={{ overflowWrap: 'anywhere' }}>
      <PlanCalendar
        state={state} date={date} view={view}
        today={today}
        onView={view => overview({ view })}
        onDate={date => overview({ date })}
        onOpen={openDay}
      />
    </div>
  )
}
