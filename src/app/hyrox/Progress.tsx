import { useState } from 'react'
import { projectTraining } from '../../state/hyrox/training'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { Card } from '../../ui/card'
import { RunTrends } from '../../ui/hyrox/RunTrends'
import { StrengthTrends } from '../../ui/hyrox/StrengthTrends'
import { RangeField } from '../../ui/hyrox/TrendControls'
import { preset, type TrendRange } from '../../ui/hyrox/trend-series'
import { WeeklyPlan } from '../../ui/hyrox/WeeklyPlan'
import { ActivationSummary } from './ActivationSummary'
import { PastActivity } from './PastActivity'
import { PreviousWorkouts } from './PreviousWorkouts'
import { WeightChart } from './WeightChart'
import { History } from './History'
import { CalendarData, type CalendarDataProps } from './CalendarData'
import type { Workspace } from './navigation'

export function Progress(props: Workspace) {
  return <div className="hy-stack">
    <CalendarData {...props}>
      {data => <Report {...props} {...data} />}
    </CalendarData>
    <History {...props} />
    <ActivationSummary track={props.track} />
  </div>
}

function Report({ owner, date, overview, today, track, activities, state }: Workspace & CalendarDataProps) {
  const [activity, choose] = useState<'run' | 'strength'>('run')
  const [window, setWindow] = useState<TrendRange>(() => preset('all', today))
  const range = window.value === 'custom' ? window : preset(window.value, today)
  const dateControl = <RangeField range={range} today={today} onChange={setWindow} />
  const goal = track.plan.goal?.trim()
  // CalendarData already exhausts the authenticated activity pages. Only
  // HYROX activity heads carry the session measurements used by this report.
  const current = projectTraining({
    sessions: [], activities: activities.filter(row => row.user_id === track.user_id),
  }, { now: new Date(), timeZone: track.time_zone }).activities

  return <section aria-label="Weekly and comparable progress" className="hy-stack" style={{ overflowWrap: 'anywhere' }}>
    {goal && <Card heading="Preparation goal"><p>{goal}</p></Card>}
    <WeeklyPlan date={date} state={state} onDate={date => overview({ date })} />
    <PastActivity key={owner} owner={owner} today={today} initial={activity} />
    <section aria-label="Trends" className="hy-stack-tight">
      <span className="hy-label">Trends</span>
      <SegmentedChoice label="Trend activity" value={activity} onChange={choose}
        options={[{ value: 'run', label: 'Runs' }, { value: 'strength', label: 'Strength' }]} />
      {activity === 'run' ? <RunTrends activities={current} range={range} dateControl={dateControl} /> :
        <StrengthTrends activities={current} range={range} dateControl={dateControl} />}
    </section>
    <WeightChart owner={owner} range={range} />
    <PreviousWorkouts key={owner + '-previous'} owner={owner} today={today} activities={current} />
  </section>
}
