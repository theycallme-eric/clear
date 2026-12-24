import { useState } from 'react'
import { Button, Calendar } from '../../design-system/index'
import { AppDialog } from '../app-dialog'
import { CivilDateField } from '../CivilDateField'
import { FittedScrollRegion } from '../fitted-scroll-region'
import { Select } from '../select'
import { customRange, preset, rangeName, type TrendRange } from './trend-series'
import '../../app/hyrox/edit-plan.css'

const presets = ['all', '30', '60', '90'] as const
const options = [
  ...presets.map(value => ({ value, label: value === 'all' ? 'All time' : value + ' days' })),
  { value: 'custom', label: 'Custom dates' },
]

interface RangeProps {
  today: string
  range: TrendRange
  onChange: (range: TrendRange) => void
}

export function RangeField({ range, today, onChange }: RangeProps) {
  const [draft, edit] = useState<Pick<TrendRange, 'from' | 'through'> | null>(null)
  const open = () => edit({ from: range.from || preset('30', today).from, through: range.through })
  const next = draft && customRange(draft.from, draft.through, today)
  return <>
    <Select label="Date range" options={options} value={range.value} onChange={value => {
      const chosen = presets.find(item => item === value)
      if (chosen) onChange(preset(chosen, today))
      else open()
    }} />
    {range.value === 'custom' && <div style={{ gridColumn: '1 / -1', gridRow: 2 }}>
      <Button icon={<Calendar size={16} />} size="sm" onClick={open}>{rangeName(range)}</Button>
    </div>}
    <AppDialog open={!!draft} title="Date range" className="hx-plan-dialog" onClose={() => edit(null)}
      actions={<>
        <Button onClick={() => edit(null)}>Cancel</Button>
        <Button variant="primary" disabled={!next} onClick={() => {
          if (next) onChange(next)
          edit(null)
        }}>Apply dates</Button>
      </>}>
      {draft && <FittedScrollRegion className="hx-plan-fields">
        <div className="hy-stack-tight hx-day-editor">
          <CivilDateField label="From" kind="performed" today={today} value={draft.from}
            onChange={from => edit({ ...draft, from })} />
          <CivilDateField label="Through" kind="performed" today={today} value={draft.through}
            onChange={through => edit({ ...draft, through })} />
          {!next && <p role="alert" className="hy-review-small">Choose an end date on or after the start date, through today.</p>}
        </div>
      </FittedScrollRegion>}
    </AppDialog>
  </>
}
