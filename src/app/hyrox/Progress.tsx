import { useState } from 'react'
import { projectTraining } from '../../state/hyrox/training'
import { Card } from '../../ui/card'
import { WeeklyPlan } from '../../ui/hyrox/WeeklyPlan'
import { ActivationSummary } from './ActivationSummary'
import { PastActivity } from './PastActivity'
import { PreviousWorkouts } from './PreviousWorkouts'
import { ProgressTrends } from './ProgressTrends'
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
    <ProgressTrends key={owner + '-trends'} owner={owner} today={today} activities={current}
      activity={activity} onActivityChange={choose} />
    <PreviousWorkouts key={owner + '-previous'} owner={owner} today={today} activities={current} />
  </section>
}
