import { useRef, useState } from 'react'
import { Button, Input } from '../../design-system/index'
import { useQueryClient } from '../../state/query'
import { hyroxActualSchema, type HyroxActivity } from '../../state/schemas'
import { Card } from '../../ui/card'
import { CivilDateField } from '../../ui/CivilDateField'
import { Select } from '../../ui/select'
import { ErrorView, LoadingView } from '../../ui/view-state'
import { correctionRequest, saveActivity } from './activity-store'
import type { Workspace } from './navigation'
import { useActivities } from './useActivities'

interface Controls {
  today: string
  disabled: boolean
  onBusy: (busy: boolean) => void
}

function Correction({ record, today, disabled, onBusy, reload }: Controls & {
  record: HyroxActivity, reload: (saved: boolean) => void,
}) {
  const client = useQueryClient()
  const [date, setDate] = useState(record.actual.date)
  const [note, setNote] = useState(record.actual.observations.note ?? '')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [saving, setSaving] = useState(false)
  const intent = useRef<ReturnType<typeof correctionRequest> | null>(null)
  const changed = date !== record.actual.date || note !== (record.actual.observations.note ?? '')
  const retry = 'Couldn’t confirm your correction. Check your connection and try again.'

  async function save() {
    if (saving || disabled || conflict || !changed) return
    const observations = { ...record.actual.observations }
    if (note) observations.note = note
    else delete observations.note
    const actual = hyroxActualSchema.safeParse({ ...record.actual, date, observations })
    if (!actual.success) return setError('Check the activity date and enter a note of up to 20,000 characters or clear it.')
    const request = intent.current ??= correctionRequest(record, actual.data)
    setError('')
    setSaving(true)
    onBusy(true)
    try {
      const result = await saveActivity(client, record.user_id, request)
      if (!result.ok) setError(retry)
      else if (result.value.conflict) setConflict(true)
      else {
        intent.current = null
        reload(true)
      }
    } catch {
      setError(retry)
    } finally {
      onBusy(false)
      setSaving(false)
    }
  }
  return (
    <>
      <CivilDateField label="Activity date" kind="performed" today={today} value={date}
        disabled={disabled || saving || conflict}
        onChange={value => { intent.current = null; setError(''); setDate(value) }} />
      <Input label="Activity note" multiline rows={2} value={note} disabled={disabled || saving || conflict}
        onChange={value => { intent.current = null; setError(''); setNote(value) }} />
      {error && <p role="alert">{error}</p>}
      {conflict ? (
        <>
          <p role="alert">This record changed. Reload it to check the saved details.</p>
          <Button onClick={() => reload(false)}>Reload record</Button>
        </>
      ) : (
        <Button disabled={!changed || disabled || saving} loading={saving} onClick={save}>Save correction</Button>
      )}
    </>
  )
}

export function LifecycleCorrection({ owner, track, ...controls }: Controls & Pick<Workspace, 'owner' | 'track'>) {
  const { state, refetch } = useActivities(owner)
  const [id, setId] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const records = state.status === 'ready' ? state.data.filter(r => !r.voided && r.track_id === track.id) : []
  const record = records.find(r => r.id === id) ?? records[0]
  return (
    <Card heading="Correct a recorded session">
      <div className="hy-stack">
        {saved && <p role="status">Correction saved.</p>}
        {state.status === 'loading' ? <LoadingView label="Reading recorded sessions" />
          : state.status === 'error' ? <ErrorView title="Couldn’t read recorded sessions" error={state.error} onRetry={refetch} />
          : !record ? <p>No recorded sessions.</p>
          : <>
            <Select label="Recorded session" value={record.id} disabled={busy || controls.disabled}
              options={records.map(r => ({ value: r.id, label: r.actual.date + ' · ' + r.actual.title }))}
              onChange={value => { setId(value); setSaved(false) }} />
            <Correction today={controls.today} key={record.id} record={record} disabled={controls.disabled}
              onBusy={value => { setBusy(value); controls.onBusy(value); if (value) setSaved(false) }}
              reload={success => { setSaved(success); if (!success) refetch() }} />
          </>}
      </div>
    </Card>
  )
}
