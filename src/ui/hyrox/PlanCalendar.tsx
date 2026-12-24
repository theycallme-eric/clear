import { Button } from '../../design-system/index'
import { MonthCalendar, type CalendarStatus } from './MonthCalendar'
import { addDays, dayType, dayStatus, onDate, shortDate, weekDates, type FlexState } from './flexible-plan-model'

const types = { run: 'Run', workout: 'Strength', both: 'Both', rest: 'Rest', unplanned: 'Unplanned' }
const statuses = { todo: 'To do', partial: 'Partial', done: 'Done' }
const descriptions = { todo: 'To do', partial: 'Partly complete', done: 'Complete' }

interface RowProps {
  state: FlexState
  date: string
  onOpen: (date: string) => void
  selected?: boolean
}

export function SessionRow({ state, date, onOpen, selected }: RowProps) {
  const sessions = onDate(state, date)
  const status = dayStatus(state, date)
  const type = dayType(state, date)
  const description = [
    ...sessions.filter(s => s.optional).map(s => s.title + ' optional'),
    status && descriptions[status],
  ].filter(Boolean).join(', ')
  const label = ['Open ' + shortDate(date), types[type], sessions.map(s => s.title).join(' and ')].filter(Boolean)
  return (
    <button type="button" className="hx-session-row" onClick={() => onOpen(date)}
      aria-current={selected ? 'date' : undefined} aria-label={label.join(', ')} aria-description={description || undefined}>
      <span className="hx-session-date">
        <span className="hy-label">{shortDate(date)}</span>
        <span data-type={type}>{types[type]}</span>
        {status && <span className="hy-review-small">{statuses[status]}</span>}
      </span>
      {sessions.length > 0 && <strong>{sessions.map(s => s.title + (s.optional ? ' (optional)' : '')).join(' + ')}</strong>}
    </button>
  )
}

interface PlanCalendarProps extends RowProps {
  today: string
  view: 'month' | 'week'
  onView: (view: 'month' | 'week') => void
  onDate: (date: string) => void
}

function monthDay(date: string) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

function CalendarControl({ date, view, onView, onDate: pick }: PlanCalendarProps) {
  const week = weekDates(date)
  const month = view === 'month'
  const sideStyle = { paddingInline: 'var(--spacing-100)', letterSpacing: 0 }
  const other = month ? 'week' : 'month'
  const title = month
    ? new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : monthDay(week[0]) + ' – ' + monthDay(week[6])
  function change(step: number) {
    if (!month) return pick(addDays(date, step * 7))
    const first = new Date(date.slice(0, 7) + '-01T00:00:00Z')
    first.setUTCMonth(first.getUTCMonth() + step)
    pick(first.toISOString().slice(0, 10))
  }
  return (
    <div className="hx-calendar-nav">
      <Button size="sm" style={sideStyle} aria-label={'Previous ' + view} onClick={() => change(-1)}>
        <span className="hx-long">Previous</span><span className="hx-short">Prev</span>
      </Button>
      <button className="hx-date-action" type="button" aria-label={'View ' + other + ', ' + title} onClick={() => onView(other)}>
        <strong>{title}</strong><span>View {other}</span>
      </button>
      <Button size="sm" style={sideStyle} aria-label={'Next ' + view} onClick={() => change(1)}>Next</Button>
    </div>
  )
}

export function PlanCalendar(props: PlanCalendarProps) {
  const { state, date, today, view, onDate: pick, onOpen } = props
  const dayTypes: Record<string, string> = {}
  const dayStatuses: Record<string, CalendarStatus> = {}
  const optionalDates: string[] = []
  for (const day of new Set([...state.knownDates, ...state.sessions.map(s => s.date)])) {
    dayTypes[day] = dayType(state, day)
    const status = dayStatus(state, day)
    if (status) dayStatuses[day] = status
    else if (dayTypes[day] !== 'rest') optionalDates.push(day)
  }
  return (
    <div className="hy-stack hx-plan-calendar">
      {Object.keys(dayTypes).length > 0 && <SessionRow state={state} date={date} onOpen={onOpen} selected />}
      <CalendarControl {...props} />
      {view === 'month'
        ? <MonthCalendar bare externalNavigation today={today} optionalDates={optionalDates}
            month={date.slice(0, 7)} selectedDate={date} dayTypes={dayTypes} dayStatuses={dayStatuses}
            onMonth={m => pick(m + '-01')} onDate={pick} onOpen={d => onOpen(d || date)} />
        : <div className="hx-week">
            {weekDates(date).map(day => <SessionRow key={day} state={state} date={day} selected={day === date} onOpen={onOpen} />)}
          </div>}
    </div>
  )
}
