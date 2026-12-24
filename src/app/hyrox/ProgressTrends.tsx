import { useState } from 'react'
import type { HyroxActivity } from '../../state/schemas'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { RunTrends } from '../../ui/hyrox/RunTrends'
import { StrengthTrends } from '../../ui/hyrox/StrengthTrends'
import { RangeField } from '../../ui/hyrox/TrendControls'
import { preset, type TrendRange } from '../../ui/hyrox/trend-series'
import { WeightChart } from './WeightChart'

interface Props {
  owner: string
  today: string
  activities: readonly HyroxActivity[]
  activity: 'run' | 'strength'
  onActivityChange: (value: 'run' | 'strength') => void
}

// Only the charts share the date selection. The enclosing report keeps
// the complete activity heads and its own week and edit-list state.
export function ProgressTrends({ owner, today, activities, activity, onActivityChange }: Props) {
  const [selection, setSelection] = useState<TrendRange>(() => preset('all', today))
  const range = selection.value === 'custom' ? selection : preset(selection.value, today)
  const dateControl = <RangeField range={range} today={today} onChange={setSelection} />
  return <>
    <section aria-label="Trends" className="hy-stack-tight">
      <span className="hy-label">Trends</span>
      <SegmentedChoice label="Trend activity" value={activity} onChange={onActivityChange}
        options={[{ value: 'run', label: 'Runs' }, { value: 'strength', label: 'Strength' }]} />
      {activity === 'run' ? <RunTrends activities={activities} range={range} dateControl={dateControl} /> :
        <StrengthTrends activities={activities} range={range} dateControl={dateControl} />}
    </section>
    <WeightChart owner={owner} range={range} />
  </>
}
