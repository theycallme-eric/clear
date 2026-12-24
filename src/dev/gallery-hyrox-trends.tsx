import { useState } from 'react'
import { customRange, preset, type TrendRange } from '../ui/hyrox/trend-series'
import { RangeField } from '../ui/hyrox/TrendControls'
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
