import { useState, type ReactNode } from 'react'
import { elapsed, milePace, purpose } from '../../app/hyrox/progress-observations'
import type { HyroxActivity, HyroxActual } from '../../state/schemas'
import { CollapsibleSection } from '../collapsible-section'
import { Select } from '../select'
import { TrendPlot } from './TrendPlot'
import { inRange, trendDate, type TrendRange } from './trend-series'

type Facts = HyroxActual['observations']
const number = (value: number) => String(Number(value.toFixed(2)))
const metrics = [
  { label: 'Avg pace', unit: 'min/mi', format: elapsed, read(o: Facts) {
    const pace = milePace(o)
    return pace === undefined ? undefined : pace * 60
  } },
  { label: 'Workout time', unit: 'min:sec', format: elapsed, read: (o: Facts) => o.elapsedSeconds },
  { label: 'Distance', unit: 'mi', format: number, read: (o: Facts) =>
    o.distanceUnit === 'km' && o.distance ? o.distance / 1.609344 : o.distance },
  { label: 'Avg cadence', unit: 'spm', format: number, read: (o: Facts) => o.cadenceSpm },
  { label: 'Avg HR', unit: 'bpm', format: number, read: (o: Facts) => o.hr },
]

function delta(metric: typeof metrics[number], change: number, count: number) {
  const amount = metric.format === elapsed ? Math.round(Math.abs(change)) : Number(number(Math.abs(change)))
  const description = !amount ? 'No change' : metric.label === 'Avg pace'
    ? amount + ' sec/mi ' + (change < 0 ? 'faster' : 'slower')
    : metric.format(amount) + ' ' + metric.unit + (change < 0 ? ' lower' : ' higher')
  return description + ' across ' + count + ' entries'
}

function details(o: Facts) {
  const pace = milePace(o)
  return [
    o.distance && o.distance + ' ' + o.distanceUnit,
    o.elapsedSeconds && elapsed(o.elapsedSeconds) + ' workout time',
    o.cadenceSpm && o.cadenceSpm + ' spm',
    o.hr && o.hr + ' bpm',
    o.paceSeconds ? 'Measured pace · ' + elapsed(o.paceSeconds) + ' min/' + o.paceUnit
      : pace && 'Derived pace · ' + elapsed(pace * 60) + ' min/mi',
  ].filter(Boolean).join(' · ')
}

interface RunProps {
  activities: readonly HyroxActivity[]
  range: TrendRange
  dateControl: ReactNode
}

export function RunTrends({ activities, range, dateControl }: RunProps) {
  const [filter, setFilter] = useState<string>()
  const [measure, setMeasure] = useState('Avg pace')
  const metric = metrics.find(item => item.label === measure) ?? metrics[0]
  const runs = activities.filter(row => row.actual.modality === 'run' && !row.voided)
  const purposes = [...new Set(runs.map(purpose))].sort()
  const selected = filter !== undefined && purposes.includes(filter) ? filter : purposes[0]
  const matching = runs.filter(row => purpose(row) === selected && inRange(range, row.actual.date))
    .sort((a, b) => a.actual.date.localeCompare(b.actual.date))
  // Retain missing values so the shared plot breaks the line at unmeasured runs.
  const rows = matching.map(({ id, actual }) => ({
    id, date: actual.date, actual, value: metric.read(actual.observations),
  }))
  const latest = rows.slice().reverse().find(row => row.value !== undefined)
  return <>
    <div className="hy-stack-tight" style={{
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 9rem), 1fr))', alignItems: 'end',
    }}>
      {dateControl}
      <Select label="Metric" value={measure} onChange={setMeasure}
        options={metrics.map(({ label }) => ({ value: label, label }))} />
    </div>
    <Select label="Run purpose" value={selected ?? ''} disabled={!purposes.length} onChange={setFilter}
      options={purposes.length ? purposes.map(value => ({ value, label: value || 'Unspecified purpose' }))
        : [{ value: '', label: 'No runs recorded' }]} />
    <TrendPlot label={(selected || 'Unspecified purpose') + ' · ' + measure}
      unit={metric.unit} format={metric.format} range={range} read={{ status: 'ready', pages: [rows] }}
      describeChange={(change, count) => delta(metric, change, count)}
      empty={rows.length ? 'No ' + measure.toLowerCase() + ' recorded for these runs.'
        : 'No runs match. Change the dates or purpose, or log a run.'}
      context={point => <div className="hy-note" aria-live="polite">
        <p>{point.actual.title} · {details(point.actual.observations)}</p>
        {latest?.value !== undefined && latest.id !== point.id &&
          <p>Latest · {trendDate(latest.date)} · {metric.format(latest.value)} {metric.unit}</p>}
      </div>} />
    {rows.length > 0 && <CollapsibleSection label="Run details">
      <div className="hy-stack-tight">{rows.map(({ id, date, actual }) => <div key={id}>
        <p><time dateTime={date}>{date}</time> · {actual.title}</p>
        <p>{details(actual.observations)}</p>
        {actual.observations.note && <p className="hy-note">{actual.observations.note}</p>}
      </div>)}</div>
    </CollapsibleSection>}
  </>
}
