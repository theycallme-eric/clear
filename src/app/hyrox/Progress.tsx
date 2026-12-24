import { useState } from 'react'
import { Input } from '../../design-system/index'
import type { HyroxActivity } from '../../state/schemas'
import { Card } from '../../ui/card'
import { paceLabel } from '../../ui/hyrox/flexible-plan-model'
import { TrainingProgress } from '../../ui/hyrox/TrainingProgress'
import { WeeklyPlan } from '../../ui/hyrox/WeeklyPlan'
import { Select } from '../../ui/select'
import { ActivationSummary } from './ActivationSummary'
import { History } from './History'
import { CalendarData, type CalendarDataProps } from './CalendarData'
import type { Workspace } from './navigation'
import { elapsed, milePace, observation, purpose } from './progress-observations'

export function Progress(props: Workspace) {
  return <div className="hy-stack">
    <CalendarData {...props}>
      {data => <Report {...props} {...data} />}
    </CalendarData>
    <History {...props} />
    <ActivationSummary track={props.track} />
  </div>
}

function Report({ date, overview, track, activities, state }: Workspace & CalendarDataProps) {
  const [filter, setFilter] = useState<string>()
  const [from, setFrom] = useState('')
  const [through, setThrough] = useState('')
  const goal = track.plan.goal?.trim()
  const active = activities.filter(row => !row.voided && row.user_id === track.user_id &&
    (!row.track_id || row.track_id === track.id))
  const purposes = [...new Set(active.filter(row => row.actual.modality === 'run').map(purpose))].sort()
  const selected = filter !== undefined && purposes.includes(filter) ? filter : purposes[0]
  const records = active.filter(row => row.actual.date >= from && (!through || row.actual.date <= through))
  const runs = records.filter(row => row.actual.modality === 'run' && purpose(row) === selected)
    .sort((a, b) => a.actual.date.localeCompare(b.actual.date) || a.id.localeCompare(b.id))

  const observations = records.map(row => {
    const point = observation(row)
    if (purpose(row) !== selected) point.run = undefined
    return point
  })

  return <section aria-label="Weekly and comparable progress" className="hy-stack" style={{ overflowWrap: 'anywhere' }}>
    {goal && <Card heading="Preparation goal"><p>{goal}</p></Card>}
    <WeeklyPlan date={date} state={state} onDate={date => overview({ date })} />
    <Card heading="Compare logged sessions">
      <div className="hy-stack-tight">
        <p className="hy-note">Choose a run purpose. Dates apply to both runs and loads across all weeks.</p>
        <Select label="Run purpose" value={selected ?? ''} disabled={!purposes.length} onChange={setFilter}
          options={purposes.length ? purposes.map(value => ({ value, label: value || 'Unspecified purpose' }))
            : [{ value: '', label: 'No runs recorded' }]} />
        <Input label="Performed from" type="date" value={from} onChange={setFrom} />
        <Input label="Performed through" type="date" value={through} onChange={setThrough} />
        {through && from > through && <p role="alert">Choose an end date on or after the start date.</p>}
        {!runs.length && <p className="hy-note">No runs match. Change the dates or purpose, or log a run.</p>}
      </div>
    </Card>
    <TrainingProgress state={{ ...state, activities: observations }} purposeSelected />
    <p className="hy-note">Use distinct exercise names for per-hand and total loads. The chart converts kg to lb.</p>
    {runs.length > 0 && <Card heading="Run details">
      <div className="hy-stack-tight">{runs.map(row => <Run key={row.id} row={row} />)}</div>
    </Card>}
  </section>
}

function Run({ row }: { row: HyroxActivity }) {
  const { date, title, observations: o } = row.actual
  const pace = milePace(o)
  const values = [
    o.distance && Number(o.distance.toPrecision(6)) + ' ' + o.distanceUnit,
    o.elapsedSeconds && elapsed(o.elapsedSeconds) + ' elapsed',
    pace && paceLabel(pace) + ' min/mi',
    o.hr && o.hr + ' bpm',
  ].filter(Boolean)
  return <div>
    <p><time dateTime={date}>{date}</time> · {title}</p>
    {values.length > 0 && <p>{values.join(' · ')}</p>}
    {o.note && <p className="hy-note">{o.note}</p>}
  </div>
}
