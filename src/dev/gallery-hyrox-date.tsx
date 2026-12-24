import { useState } from 'react'
import { CivilDateField } from '../ui/CivilDateField'

export function PerformedDate() {
  const [value, setValue] = useState('2026-12-22')
  return <CivilDateField label="Performed on" kind="performed" today="2026-12-23"
    value={value} onChange={setValue} />
}

export function RaceDate() {
  const [value, setValue] = useState('')
  return <CivilDateField label="Race date" kind="race" today="2026-12-23"
    min="2026-12-23" max="2027-02-28" value={value} onChange={setValue} />
}
