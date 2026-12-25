import { WeightEditor } from '../app/hyrox/WeightEditor'
import { ok } from '../state/errors'
import { BodyWeight } from '../ui/hyrox/BodyWeight'
import { useState } from 'react'
import { customRange, inRange, preset, type TrendRange } from '../ui/hyrox/trend-series'
import { RangeField } from '../ui/hyrox/TrendControls'
import type { HyroxActivity } from '../state/schemas'
import { RunTrends } from '../ui/hyrox/RunTrends'
import { StrengthTrends } from '../ui/hyrox/StrengthTrends'
import { TrendPlot } from '../ui/hyrox/TrendPlot'

const today = '2026-12-23'

function WindowExample({ initial }: { initial: TrendRange }) {
  const [range, setRange] = useState(initial)
  return <div className="hy-stack-tight">
    <RangeField range={range} today={today} onChange={setRange} />
  </div>
}

export function PresetWindow() {
  return <WindowExample initial={preset('60', today)} />
}

export function CustomWindow() {
  return <WindowExample initial={customRange('2026-12-01', '2026-12-16', today)!} />
}

export function DatedTrend() {
  return <TrendPlot label="Average cadence" unit="spm" range={preset('all', today)}
    read={{ status: 'ready', pages: [[
      { id: 'a', date: '2026-10-25', value: 148 },
      { id: 'b', date: '2026-11-06', value: 155 },
      { id: 'c', date: '2026-11-23' },
      { id: 'd', date: '2026-12-01', value: 161 },
      { id: 'e', date: '2026-12-16', value: 156 },
      { id: 'f', date: '2026-12-22', value: 165 },
    ]] }} />
}

export function SingleTrend() {
  return <TrendPlot label="Body weight" unit="lb" range={preset('all', today)}
    read={{ status: 'ready', pages: [[{ id: 'a', date: '2026-12-20', value: 171.7 }]] }} />
}

function RunExamplePlot({ empty = false }: { empty?: boolean }) {
  const [range, setRange] = useState(() => preset('all', today))
  const run = (date: string, observations: HyroxActivity['actual']['observations']): HyroxActivity => ({
    id: date, user_id: 'sample', revision: 1, voided: false, track_id: null, component_id: null, planned: null,
    actual: { date, modality: 'run', title: 'Trail', observations: { purpose: 'Easy', ...observations } },
  })
  return <div className="hy-stack-tight">
    <RunTrends range={range} dateControl={<RangeField range={range} today={today} onChange={setRange} />}
      activities={empty ? [] : [
        run('2026-11-01', { distance: 5, distanceUnit: 'km', elapsedSeconds: 1650 }),
        run('2026-11-15', { hr: 140, purpose: 'Tempo' }),
        run('2026-12-10', { paceSeconds: 480, paceUnit: 'mi', cadenceSpm: 165, hr: 144 }),
      ]} />
  </div>
}

export function MixedRuns() { return <RunExamplePlot /> }
export function NoRuns() { return <RunExamplePlot empty /> }

export function StrengthSessions({ loads = false }: { loads?: boolean } = {}) {
  const [range, setRange] = useState(() => preset('all', today))
  const lift = (date: string, title: string, observations: HyroxActivity['actual']['observations']): HyroxActivity => ({
    id: date, user_id: 'sample', revision: 1, voided: false, track_id: null, component_id: null, planned: null,
    actual: { date, modality: 'strength', title, observations },
  })
  return <div className="hy-stack-tight">
    <StrengthTrends range={range} dateControl={<RangeField range={range} today={today} onChange={setRange} />}
      detailsLabel={loads ? 'Session details with loads' : 'Session details without loads'}
      activities={loads ? [
        lift('2026-11-01', 'Upper', { elapsedSeconds: 2040, effort: 'too_hard', movements: [
          { exerciseId: 'press', exercise: 'Strict press', equipment: 'dumbbells', basis: 'per hand', load: 8, unit: 'kg', sets: 3 },
        ] }),
        lift(today, 'Full body', { elapsedSeconds: 1870, effort: 'about_right', movements: [
          { exerciseId: 'press', exercise: 'Strict press', equipment: 'dumbbells', basis: 'per hand', load: 20, unit: 'lb', sets: 2 },
        ], loads: [{ exercise: 'Press', load: 30, unit: 'lb' }] }),
      ] : [
        lift('2026-10-01', 'Upper', { elapsedSeconds: 2400, hr: 132 }),
        lift('2026-10-10', 'Lower', { elapsedSeconds: 2180 }),
        lift('2026-11-03', 'Core', { effort: 'too_easy' }),
        lift(today, 'Full body', { elapsedSeconds: 1870, hr: 136, effort: 'about_right' }),
      ]} />
  </div>
}

export function EmptyStrength() {
  const [range, setRange] = useState(() => preset('all', today))
  return <div className="hy-stack-tight">
    <StrengthTrends range={range} dateControl={<RangeField range={range} today={today} onChange={setRange} />}
      activities={[]} />
  </div>
}

type Reading = { measured_on: string, amount: number, unit: 'lb' | 'kg', revision: number }

function WeightExample({ label, initial }: { label: string, initial: Omit<Reading, 'revision'>[] }) {
  const [range, change] = useState(() => preset(initial.length ? '60' : '30', today))
  const [rows, setRows] = useState<Reading[]>(() => initial.map(row => ({ ...row, revision: 1 })))
  const [editing, edit] = useState<string>()
  const [selected, select] = useState<string>()
  return <>
    <BodyWeight regionLabel={label} range={range} read={{ status: 'ready', data: rows }} selectedId={selected}
      onInspect={select} onEdit={date => edit(date ?? today)} />
    {editing && <WeightEditor initial={editing} today={today}
      load={async date => ok(rows.filter(row => row.measured_on === date))}
      save={async (date, amount, unit, revision) => {
        const next = { measured_on: date, amount, unit, revision: (revision ?? 0) + 1 }
        setRows([...rows.filter(row => row.measured_on !== date), next]
          .sort((a, b) => a.measured_on.localeCompare(b.measured_on)))
        return ok(next)
      }}
      finish={date => {
        edit(undefined)
        if (!date) return
        if (!inRange(range, date)) change(preset('all', today))
        select(date)
      }} />}
  </>
}

export function MixedWeights() {
  return <WeightExample label="Body weight, mixed units and a gap" initial={[
    { measured_on: '2026-11-04', amount: 78, unit: 'kg' },
    { measured_on: '2026-11-05', amount: 171.5, unit: 'lb' },
    { measured_on: '2026-12-19', amount: 77.6, unit: 'kg' },
    { measured_on: '2026-12-20', amount: 171.7, unit: 'lb' },
  ]} />
}

export function EmptyWeights() {
  return <WeightExample label="Body weight, no readings" initial={[]} />
}
