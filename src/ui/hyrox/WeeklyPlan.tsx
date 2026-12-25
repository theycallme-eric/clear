import { Button, Progress } from '../../design-system/index'
import { addDays, requiredSessions, weekDates, type FlexState } from './flexible-plan-model'
import './MonthCalendar.css'

interface WeeklyPlanProps {
  regionLabel?: string
  state: FlexState
  date: string
  onDate: (date: string) => void
}

function dayLabel(day: string) {
  return new Date(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function WeeklyPlan({ state, date, onDate, regionLabel = 'Weekly plan' }: WeeklyPlanProps) {
  const week = weekDates(date)
  const { complete, total, run, workout } = requiredSessions(state, week)
  const sideStyle = { paddingInline: 'var(--spacing-100)', letterSpacing: 0 }
  return (
    <section className="hy-stack hx-plan-calendar" aria-label={regionLabel}>
      <div className="hx-calendar-nav">
        <Button size="sm" style={sideStyle} aria-label="Previous week" onClick={() => onDate(addDays(date, -7))}>
          <span className="hx-long">Previous</span><span className="hx-short">Prev</span>
        </Button>
        <strong className="hy-label" style={{ textAlign: 'center' }} aria-live="polite" aria-atomic="true">
          <time dateTime={week[0]}>{dayLabel(week[0])}</time> – <time dateTime={week[6]}>{dayLabel(week[6])}</time>
          {' '}{week[6].slice(0, 4)}
        </strong>
        <Button size="sm" style={sideStyle} aria-label="Next week" onClick={() => onDate(addDays(date, 7))}>
          Next
        </Button>
      </div>
      <div className="hy-stack-tight" aria-live="polite" aria-atomic="true">
        <div className="hy-inline">
          <span className="hy-label">Weekly plan</span>
          <strong className="hy-metric-value">{complete} / {total}</strong>
        </div>
        {total ? <>
          <Progress label="Weekly completion" value={complete} max={total} segments={total} />
          <p className="hy-note">Run {run.complete}/{run.total} · Workout {workout.complete}/{workout.total}</p>
          <p className="hy-review-small">{complete} of {total} planned sessions complete</p>
        </> : <p className="hy-note">No required sessions this week</p>}
      </div>
    </section>
  )
}
