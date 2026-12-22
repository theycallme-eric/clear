import { useLayoutEffect } from 'react'
import { localToday } from '../../state/hyrox/schedule'
import { ListFrame } from '../../ui/composition'
import { PlanCalendar, SessionRow } from '../../ui/hyrox/PlanCalendar'
import { dayStatus, onDate, weekDates, type FlexState } from '../../ui/hyrox/flexible-plan-model'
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

function Schedule({ state, track, date, view, overview, openDay }: Workspace & { state: FlexState }) {
  const host = useMonthDescriptions(state)
  useLayoutEffect(() => {
    // SessionRow owns the native button and its name. Supply the information
    // that name omits before PlanCalendar's Today effect targets aria-current.
    const dates = view === 'week' ? [date, ...weekDates(date)] : [date]
    host.current?.querySelectorAll('.hx-session-row').forEach((row, index) => {
      const day = dates[index]
      if (day === date) row.setAttribute('aria-current', 'date')
      else row.removeAttribute('aria-current')
      const status = dayStatus(state, day)
      const description = [
        ...onDate(state, day).filter(c => c.optional).map(c => c.title + ' optional'),
        status && { todo: 'To do', partial: 'Partly complete', done: 'Complete' }[status],
      ].filter(Boolean).join(', ')
      if (description) row.setAttribute('aria-description', description)
      else row.removeAttribute('aria-description')
    })
  }, [date, host, state, view])

  return (
    <div ref={host} className="hy-stack hyrox-calendar-route" style={{ overflowWrap: 'anywhere' }}>
      <ListFrame><SessionRow state={state} date={date} onOpen={openDay} /></ListFrame>
      <PlanCalendar
        state={state} date={date} view={view}
        onToday={() => overview({ date: localToday(new Date(), track.time_zone) })}
        onView={view => overview({ view })}
        onDate={date => overview({ date })}
        onOpen={openDay}
      />
    </div>
  )
}
