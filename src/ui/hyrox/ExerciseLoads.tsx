import { useState } from 'react'
import { elapsed } from '../../app/hyrox/progress-observations'
import type { HyroxActivity, HyroxActual, HyroxMovement } from '../../state/schemas'
import { CollapsibleSection } from '../collapsible-section'
import { Select } from '../select'
import { SET_EFFORT_CHOICES } from '../set-effort'
import { TrendPlot } from './TrendPlot'
import { inRange, trendDate, type TrendRange } from './trend-series'

type Point = {
  id: string
  date: string
  value: number
  actual: HyroxActual
  movement: HyroxMovement
}

function pounds(value: number, unit: 'lb' | 'kg') {
  return unit === 'kg' ? value / 0.45359237 : value
}

function display(value: number) {
  return String(Number(value.toFixed(2)))
}

function series(activities: readonly HyroxActivity[]) {
  const groups = new Map<string, Point[]>()
  for (const { id, actual, voided } of activities) {
    if (voided || actual.modality !== 'strength') continue
    // Keep the highest compatible observation per session before rounding.
    const session = new Map<string, Point>()
    for (const movement of actual.observations.movements ?? []) {
      const { exerciseId, variant, modifier, equipment, basis, load, unit } = movement
      if (load === undefined || !unit || !basis) continue
      const key = JSON.stringify([exerciseId, variant, modifier, equipment, basis])
      const value = pounds(load, unit)
      if (value > (session.get(key)?.value ?? 0)) {
        session.set(key, { id, date: actual.date, actual, movement, value })
      }
    }
    for (const [key, point] of session) {
      const group = groups.get(key)
      if (group) group.push(point)
      else groups.set(key, [point])
    }
  }
  const labels = new Set<string>()
  const repeated = new Set<string>()
  const choices = Array.from(groups, ([value, points]) => {
    points.sort((a, b) => a.date.localeCompare(b.date))
    const { exercise, exerciseId, variant, modifier, equipment, basis } = points.at(-1)!.movement
    const label = [exercise, variant && 'Variant ' + variant, modifier && 'Modifier ' + modifier,
      equipment, basis].filter(Boolean).join(' · ')
    if (labels.has(label)) repeated.add(label)
    labels.add(label)
    return { value, label, exerciseId, points }
  })
  for (const choice of choices) {
    if (repeated.has(choice.label)) choice.label += ' · ' + choice.exerciseId
  }
  return choices.sort((a, b) => a.label.localeCompare(b.label))
}

function description({ actual, movement }: Point) {
  const { load, unit, basis, sets } = movement
  const { elapsedSeconds, effort } = actual.observations
  return [actual.title, [load, unit, basis].join(' '), sets && sets + (sets === 1 ? ' set' : ' sets'),
    elapsedSeconds && elapsed(elapsedSeconds) + ' workout time',
    SET_EFFORT_CHOICES.find(choice => choice.value === effort)?.label,
  ].filter(Boolean).join(' · ')
}

interface Props {
  activities: readonly HyroxActivity[]
  range: TrendRange
}

export function ExerciseLoads({ activities, range }: Props) {
  const [key, choose] = useState('')
  const choices = series(activities)
  const selected = choices.find(choice => choice.value === key) ?? choices[0]
  const latest = selected?.points.filter(point => inRange(range, point.date)).at(-1)
  return <>
    {selected && <>
      <Select label="Exercise" value={selected.value} options={choices} onChange={choose} />
      <span className="hy-note">{selected.label}</span>
      <TrendPlot key={selected.value} label={selected.label + ' load'} range={range}
        unit={'lb ' + selected.points[0].movement.basis} format={display}
        read={{ status: 'ready', pages: [selected.points] }}
        empty="No loads for this exercise in this range. Change the dates or exercise."
        describeChange={(change, count) => (display(Math.abs(change)) === '0' ? 'No change'
          : (change > 0 ? '+' : '−') + display(Math.abs(change)) + ' lb') + ' across ' + count + ' entries'}
        context={point => <div className="hy-note" aria-live="polite">
          <p>{description(point)}</p>
          {latest && latest.id !== point.id &&
            <p>Latest · {trendDate(latest.date)} · {description(latest)}</p>}
        </div>} />
      <p className="hy-review-small">Highest load per session in pounds. Sets and effort can vary.</p>
    </>}
    <RecordedLoads activities={activities} range={range} hasSeries={!!selected} />
  </>
}

// A name can filter the original records, but cannot establish comparability.
function RecordedLoads({ activities, range, hasSeries }: Props & { hasSeries: boolean }) {
  const [name, choose] = useState('')
  const records = activities.filter(row => !row.voided && inRange(range, row.actual.date))
    .flatMap(({ id, actual }) => (actual.observations.loads ?? []).map((load, i) => ({
      ...load, date: actual.date, id: id + '/' + i,
    })))
  const names = [...new Set(records.map(row => row.exercise))].sort()
  if (!names.length) return hasSeries ? null :
    <p className="hy-note">Add an exercise load when logging a workout to see it here.</p>
  const selected = names.includes(name) ? name : names[0]
  return <>
    <p className="hy-note">Name-only loads are listed separately. Equipment and load basis are unconfirmed.</p>
    <Select label={hasSeries ? 'Recorded name' : 'Exercise'} value={selected} onChange={choose}
      options={names.map(value => ({ label: value, value }))} />
    <CollapsibleSection label="Exercise load values">
      <table className="hy-progress-values">
        <thead><tr><th scope="col">Performed</th><th scope="col">Logged</th><th scope="col">lb</th></tr></thead>
        <tbody>{records.filter(row => row.exercise === selected).map(row =>
          <tr key={row.id}><th scope="row">{trendDate(row.date)}</th><td>{row.load} {row.unit}</td>
            <td>{display(pounds(row.load, row.unit))}</td></tr>)}</tbody>
      </table>
    </CollapsibleSection>
  </>
}
