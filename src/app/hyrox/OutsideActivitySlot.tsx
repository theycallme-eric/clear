import { useRef, useState } from 'react'
import { Button, Input } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { useQueryClient } from '../../state/query'
import type { HyroxActivityMutation, HyroxActivity } from '../../state/schemas'
import { Card } from '../../ui/card'
import { Select } from '../../ui/select'
import { withActivities } from './activity-access'
import { refreshCompletion } from './completion'
import type { DaySlotProps } from './DaySlots'
import { actual, blank, modalities, type Load } from './outside-activity'

type Request = Extract<HyroxActivityMutation, { action: 'record' }>
const units = [{ value: 'km', label: 'Kilometres' }, { value: 'mi', label: 'Miles' }]

function Summary({ actual: { title, modality, observations: o }, planned }: HyroxActivity) {
  return <Card heading={title} meta={modalities[modality]}>
    <div className="hy-stack-tight">
      {planned && <span>Strength credit · {planned.date}</span>}
      {o.purpose && <span>{o.purpose}</span>}
      {o.elapsedSeconds && <span>{o.elapsedSeconds / 60} min</span>}
      {o.distance && <span>{o.distance} {o.distanceUnit}</span>}
      {o.paceSeconds && <span>{Math.floor(o.paceSeconds / 60)}:{String(o.paceSeconds % 60).padStart(2, '0')} / {o.paceUnit}</span>}
      {o.hr && <span>{o.hr} bpm</span>}
      {o.loads?.map((row, i) => <span key={i}>{row.exercise} · {row.load} {row.unit}</span>)}
      {o.note && <span>{o.note}</span>}
    </div>
  </Card>
}

export function OutsideActivitySlot(props: DaySlotProps) {
  const { owner, track, day, state, activities, readOnly, openDay } = props
  const client = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(() => blank(day))
  const [retry, setRetry] = useState<Request>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const busy = useRef(false)
  const mounted = useRef<HTMLSpanElement>(null)
  const locked = pending || !!retry
  const eligible = ['strength', 'other', 'external'].includes(draft.modality)
  const choices = state.sessions.filter(s => s.sessionKind === 'strength' &&
    !state.activities.some(a => a.componentId === s.id))
  const records = activities.filter(a => a.user_id === owner && !a.voided && a.actual.date === day &&
    (!a.track_id || a.planned?.source === 'outside'))

  function patch(change: Partial<typeof draft>) {
    setDraft({ ...draft, ...change })
    setError('')
  }
  function load(index: number, change: Partial<Load>) {
    patch({ loads: draft.loads.map((row, i) => index === i ? { ...row, ...change } : row) })
  }
  function reset() {
    setDraft(blank(day))
    setError('')
    setRetry(undefined)
    setEditing(false)
  }
  async function save() {
    if (busy.current || readOnly) return
    const entry = actual(draft)
    if (typeof entry === 'string') return setError(entry)
    if (!retry && draft.component && (!eligible || !choices.some(s => s.id === draft.component))) {
      return setError('This credit is unavailable. Choose another or save without a match.')
    }
    const request: Request = retry ?? {
      action: 'record', id: crypto.randomUUID(), mutationId: crypto.randomUUID(), userId: owner, actual: entry,
      ...(draft.component && { link: {
        trackId: track.id, trackRevision: track.revision, componentId: draft.component, source: 'outside',
      } }),
    }
    busy.current = true
    setPending(true)
    setError('')
    try {
      const result = await withActivities(owner, db => db.save(request))
      if (!result.ok && (result.error.code === ErrorCode.PERSISTENCE_CONFLICT ||
          result.error.code === ErrorCode.VALIDATION_CONSTRAINT)) {
        setRetry(undefined)
        setError(request.link ? 'Credit unavailable. Select No credit to save without a match.'
          : 'Check your activity details and try again.')
        return
      }
      if (!result.ok) throw Error()
      const rows = await refreshCompletion(client, owner)
      const record = rows?.find(row => row.id === request.id)
      if (!record) throw Error()
      reset()
      setSaved(!record.voided)
      if (mounted.current && day !== record.actual.date) openDay(record.actual.date)
    } catch {
      // The server may already have committed this request. Replay it exactly.
      setRetry(request)
      setError('Save not confirmed. Retry to check and save this activity once.')
    } finally {
      setPending(false)
      busy.current = false
    }
  }

  return <>
    {records.map(row => <Summary key={row.id} {...row} />)}
    <span ref={mounted} role="status" className="a11y-hidden">{pending ? 'Saving activity' : saved && 'Activity recorded.'}</span>
    {!readOnly && (!editing
      ? <Button onClick={() => { setEditing(true); setSaved(false) }}>Record outside activity</Button>
      : <Card heading="Outside activity">
        <div className="hy-stack-tight">
          <Input label="Activity name" value={draft.title} disabled={locked} onChange={title => patch({ title })} />
          <Input label="Performed date" type="date" value={draft.date} disabled={locked} onChange={date => patch({ date })} />
          <Select label="Activity type" value={draft.modality} disabled={locked}
            options={Object.entries(modalities).map(([value, label]) => ({ value, label }))}
            onChange={modality => patch({ modality, component: '' })} />
          {eligible && <Select label="Strength credit" value={draft.component} disabled={locked}
            options={[{ value: '', label: 'No credit' },
              ...choices.map(s => ({ value: s.id, label: s.date + ' · ' + s.title }))]}
            onChange={component => patch({ component })} />}
          <span className="hy-label">Optional details</span>
          <Input label="Duration" inputMode="decimal" unit="min" value={draft.minutes} disabled={locked}
            onChange={minutes => patch({ minutes })} />
          {draft.modality === 'run' && <>
            <Input label="Run purpose" value={draft.purpose} disabled={locked} onChange={purpose => patch({ purpose })} />
            <Input label="Distance" inputMode="decimal" value={draft.distance} disabled={locked}
              onChange={distance => patch({ distance })} />
            <Select label="Distance unit" options={units} value={draft.distanceUnit} disabled={locked}
              onChange={distanceUnit => patch({ distanceUnit })} />
            <Input label="Average pace" helperText="Minutes and seconds, e.g. 5:20." value={draft.pace}
              disabled={locked} onChange={pace => patch({ pace })} />
            <Select label="Pace unit" options={units} value={draft.paceUnit} disabled={locked}
              onChange={paceUnit => patch({ paceUnit })} />
            <Input label="Average heart rate" inputMode="numeric" unit="bpm" value={draft.hr} disabled={locked}
              onChange={hr => patch({ hr })} />
          </>}
          <Input label="Notes" value={draft.note} disabled={locked} onChange={note => patch({ note })} />
          {draft.loads.map((row, index) => <div className="hy-stack-tight" key={index}>
            <Input label={'Exercise ' + (index + 1)} value={row.exercise} disabled={locked}
              onChange={exercise => load(index, { exercise })} />
            <Input label={'Load ' + (index + 1)} inputMode="decimal" value={row.load} disabled={locked}
              onChange={value => load(index, { load: value })} />
            <Select label={'Load unit ' + (index + 1)} options={[{ value: 'lb', label: 'lb' }, { value: 'kg', label: 'kg' }]}
              value={row.unit} disabled={locked} onChange={unit => load(index, { unit })} />
            <Button variant="quiet" disabled={locked} onClick={() => patch({ loads: draft.loads.filter(r => r !== row) })}>
              Remove exercise {index + 1}
            </Button>
          </div>)}
          <Button size="sm" disabled={locked} onClick={() => patch({
            loads: [...draft.loads, { exercise: '', load: '', unit: 'lb' }],
          })}>Add exercise</Button>
          {error && <p role="alert">{error}</p>}
          <Button variant="primary" disabled={pending} onClick={() => void save()}>
            {pending ? 'Saving…' : retry ? 'Retry save' : 'Save activity'}
          </Button>
          <Button variant="quiet" disabled={pending} onClick={reset}>Cancel</Button>
        </div>
      </Card>)}
  </>
}
