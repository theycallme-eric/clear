import { useState, type ReactNode } from 'react'
import { elapsed } from '../../app/hyrox/progress-observations'
import type { HyroxActivity, HyroxActual } from '../../state/schemas'
import { CollapsibleSection } from '../collapsible-section'
import { Select } from '../select'
import { SET_EFFORT_CHOICES } from '../set-effort'
import { ExerciseLoads } from './ExerciseLoads'
import { TrendPlot } from './TrendPlot'
import { inRange, trendDate, type TrendRange } from './trend-series'

interface StrengthProps {
  activities: readonly HyroxActivity[]
  range: TrendRange
  dateControl: ReactNode
  detailsLabel?: string
}

function summary({ title, observations: o }: HyroxActual, shown?: string) {
  return [
    title,
    shown !== 'Workout time' && o.elapsedSeconds && elapsed(o.elapsedSeconds) + ' workout time',
    shown !== 'Avg HR' && o.hr && o.hr + ' bpm',
    SET_EFFORT_CHOICES.find(choice => choice.value === o.effort)?.label,
  ].filter(Boolean).join(' · ')
}

export function StrengthTrends({ activities, range, dateControl, detailsLabel = 'Session details' }: StrengthProps) {
  const [metric, setMetric] = useState('Load')
  const time = metric === 'Workout time'
  const unit = time ? 'min:sec' : 'bpm'
  const format = time ? elapsed : String
  // Keep unmeasured sessions as gaps and in the dated detail list.
  const rows = activities
    .filter(row => !row.voided && row.actual.modality === 'strength' && inRange(range, row.actual.date))
    .map(({ id, actual }) => ({
      id, actual, date: actual.date, value: time ? actual.observations.elapsedSeconds : actual.observations.hr,
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
  const latest = rows.slice().reverse().find(row => row.value !== undefined)
  const metrics = ['Load', 'Workout time', 'Avg HR']
  return <>
    <div className="hy-stack-tight" style={{
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 9rem), 1fr))', alignItems: 'end',
    }}>
      {dateControl}
      <Select label="Metric" value={metric} onChange={setMetric}
        options={metrics.map(label => ({ label, value: label }))} />
    </div>
    {metric === 'Load' ? <ExerciseLoads activities={activities} range={range} /> : <>
      <span className="hy-note">Strength sessions</span>
      <TrendPlot label={'Strength sessions · ' + metric} unit={unit} format={format} range={range}
        read={{ status: 'ready', pages: [rows] }}
        empty={rows.length ? 'No ' + (time ? 'workout time' : 'average heart rate') + ' recorded for these sessions.'
          : 'No strength sessions in this range. Change the dates or log a workout.'}
        describeChange={(change, count) => (!change ? 'No change' :
          format(Math.abs(change)) + ' ' + unit + (change < 0 ? ' lower' : ' higher')) + ' across ' + count + ' entries'}
        context={point => <div className="hy-note" aria-live="polite">
          <p>{summary(point.actual, metric)}</p>
          {latest?.value !== undefined && latest.id !== point.id &&
            <p>Latest · {trendDate(latest.date)} · {format(latest.value)} {unit} · {summary(latest.actual, metric)}</p>}
        </div>} />
    </>}
    {rows.length > 0 && <CollapsibleSection label={detailsLabel} defaultExpanded={!latest}>
      <div className="hy-stack-tight">{rows.slice().reverse().map(({ id, date, actual }) =>
        <p key={id}><time dateTime={date}>{trendDate(date)}</time> · {summary(actual)}</p>)}</div>
    </CollapsibleSection>}
  </>
}
