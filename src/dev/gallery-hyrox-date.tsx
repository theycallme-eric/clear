import { useState } from 'react'
import { ActivityLogDialog, type LogDraft } from '../app/hyrox/ActivityLogDialog'
import { Button } from '../design-system/index'
import { CivilDateField } from '../ui/CivilDateField'

export function PerformedDate() {
  const [value, setValue] = useState('2026-12-22')
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState<LogDraft>({ modality: 'run', date: value, time: '', hr: '' })
  return <div className="hy-stack">
    <CivilDateField label="Performed on" kind="performed" today="2026-12-23"
      value={value} onChange={setValue} />
    <Button onClick={() => setOpen(true)}>Open activity log</Button>
    {open && <ActivityLogDialog<LogDraft> owner="gallery" title="Add past activity" today="2026-12-23"
      initial={{ ...saved, date: value }}
      alternate={{ modality: saved.modality === 'run' ? 'strength' : 'run', date: value, time: '', hr: '' }}
      onSave={async draft => {
        setSaved(draft)
        setValue(draft.date)
        return { status: 'saved' }
      }} onClose={() => setOpen(false)} />}
  </div>
}

export function RaceDate() {
  const [value, setValue] = useState('')
  return <CivilDateField label="Race date" kind="race" today="2026-12-23"
    min="2026-12-23" max="2027-02-28" value={value} onChange={setValue} />
}
