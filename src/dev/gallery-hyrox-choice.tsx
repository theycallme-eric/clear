import { useState } from 'react'
import { SegmentedChoice } from '../ui/SegmentedChoice'

export function ActivityChoice() {
  const [value, setValue] = useState('run')
  return <SegmentedChoice label="Activity" value={value} onChange={setValue}
    options={[{ value: 'run', label: 'Run' }, { value: 'strength', label: 'Strength' }]} />
}

function Duration({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState(45)
  return <SegmentedChoice
    label={disabled ? 'Locked duration in minutes' : 'Duration in minutes'}
    value={value} onChange={setValue} disabled={disabled}
    options={[{ value: 30, label: '30 min' }, { value: 45, label: '45 min' }, { value: 60, label: '60 min' }]} />
}

export function DurationChoice() {
  return <div style={{ width: 'min(100%, 15rem)' }}><Duration /></div>
}

export function LockedDuration() {
  return <Duration disabled />
}

export function TrendChoice() {
  const [value, setValue] = useState('strength')
  return <div style={{ width: 'min(100%, 15rem)' }}>
    <SegmentedChoice label="Trend activity" value={value} onChange={setValue}
      options={[{ value: 'runs', label: 'Runs' }, { value: 'strength', label: 'Strength' }]} />
  </div>
}

export function WeightChoice() {
  const [value, setValue] = useState('lb')
  return <div style={{ width: 'min(100%, 7rem)' }}>
    <SegmentedChoice label="Weight unit" value={value} onChange={setValue}
      options={[{ value: 'lb', label: 'lb' }, { value: 'kg', label: 'kg' }]} />
  </div>
}
