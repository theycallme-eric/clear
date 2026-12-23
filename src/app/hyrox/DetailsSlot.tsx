import { useEffect, useRef, useState } from 'react'
import { Button, Input } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { useQueryClient } from '../../state/query'
import type { HyroxActivity, HyroxActivityMutation } from '../../state/schemas'
import { Select } from '../../ui/select'
import { withActivities } from './activity-access'
import { refreshCompletion } from './completion'
import type { SessionSlotProps } from './DaySlots'
import { convert, derivedPace, draftOf, parseDetails, reconcile, type Draft } from './details'

export function DetailsSlot({ session, credit, owner }: SessionSlotProps) {
  const [record, setRecord] = useState<HyroxActivity>()
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button variant="primary" disabled={!credit} buttonRef={trigger} aria-expanded={!!record} onClick={() => setRecord(credit)}>
        {session.kind === 'run' ? 'Log run' : 'Log workout'}
      </Button>
      {record && <ActualDetails key={record.id} initial={record} owner={owner} active={credit?.id === record.id} close={() => {
        setRecord(undefined)
        trigger.current?.focus()
      }} />}
    </>
  )
}

const options = (units: string[]) => [{ value: '', label: 'Choose unit', disabled: true },
  ...units.map(value => ({ value, label: value }))]
const distanceOptions = options(['km', 'mi'])
const loadOptions = options(['kg', 'lb'])
const retry = 'Couldn’t confirm details. Check your connection and try again.'

function ActualDetails({ initial, owner, active, close }: { initial: HyroxActivity, owner: string, active: boolean, close: () => void }) {
  const client = useQueryClient()
  const [base, setBase] = useState(initial)
  const [draft, setDraft] = useState(() => draftOf(initial.actual))
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState(false)
  const intent = useRef<HyroxActivityMutation | null>(null)
  const busy = useRef(false)
  const date = useRef<HTMLInputElement>(null)
  useEffect(() => { date.current?.focus() }, [])
  const pending = status === 'Saving details…'
  const derived = derivedPace(draft)
  function patch(fields: Partial<Draft>) {
    intent.current = null
    setDraft({ ...draft, ...fields })
    if (!blocked) setError('')
    setStatus('')
  }
  function updateLoad(index: number, fields: Partial<Draft['loads'][number]>) {
    patch({ loads: draft.loads.map((row, i) => i === index ? { ...row, ...fields } : row) })
  }
  async function save() {
    if (busy.current || blocked || !active) return
    let actual
    try {
      actual = parseDetails(base.actual, draft)
    } catch (e) {
      setError((e as Error).message)
      return
    }
    const request = intent.current ??= {
      action: 'correct', userId: owner, mutationId: crypto.randomUUID(),
      id: base.id, revision: base.revision, actual,
    }
    busy.current = true
    setStatus('Saving details…')
    setError('')
    try {
      const result = await withActivities(owner, db => db.save(request))
      if (!result.ok && result.error.code !== ErrorCode.PERSISTENCE_CONFLICT) return setError(retry)
      const heads = await refreshCompletion(client, owner)
      if (!heads) return setError(retry)
      const row = heads.find(item => item.id === base.id)
      intent.current = null
      if (!row || row.voided) {
        setBlocked(true)
        return setError('This completion is no longer available. Copy your draft before closing.')
      }
      setBase(row)
      if (!result.ok || row.revision !== base.revision + 1) {
        const { next, conflicts } = reconcile(base.actual, draft, row.actual)
        setDraft(next)
        return setError('This record changed. Review your draft before saving again.' +
          (conflicts.length ? ' Saving replaces the latest values for ' + conflicts.join(', ') + '.' : ''))
      }
      setDraft(draftOf(row.actual))
      setStatus('Details saved.')
    } catch {
      setError(retry)
    } finally {
      busy.current = false
      setStatus(value => value === 'Saving details…' ? '' : value)
    }
  }

  return (
    <section aria-label="Actual details" className="hy-stack-tight hy-editor"
      style={{ flexBasis: '100%', minWidth: 0, order: 2 }}>
      <Input inputRef={date} label="Actual date" type="date" disabled={pending} value={draft.date}
        onChange={date => patch({ date })} />
      <Input label="Elapsed time" inputMode="decimal" unit="sec" disabled={pending} value={draft.elapsed}
        onChange={elapsed => patch({ elapsed })} />
      {base.actual.modality === 'run' && <>
        <Input label="Run purpose" disabled={pending} value={draft.purpose} onChange={purpose => patch({ purpose })} />
        <Input label="Distance" disabled={pending} inputMode="decimal" value={draft.distance}
          onChange={distance => patch({ distance })} />
        <Select label="Distance unit" disabled={pending} value={draft.distanceUnit} options={distanceOptions}
          onChange={distanceUnit => patch({ distanceUnit, distance: convert(draft.distance, draft.distanceUnit, distanceUnit) })} />
        <Input label="Average pace" disabled={pending} value={draft.pace}
          helperText={derived ? 'Calculated pace ' + derived : 'Minutes:seconds, for example 5:30.'}
          onChange={pace => patch({ pace })} />
        <Select label="Pace unit" disabled={pending} value={draft.paceUnit} options={distanceOptions}
          onChange={paceUnit => patch({ paceUnit, pace: convert(draft.pace, draft.paceUnit, paceUnit, true) })} />
        <Input label="Average heart rate" unit="bpm" inputMode="numeric" disabled={pending} value={draft.hr}
          onChange={hr => patch({ hr })} />
      </>}
      {(base.actual.modality !== 'run' || draft.loads.length > 0) && <>
        {draft.loads.map((row, i) => <div className="hy-stack-tight" key={i}>
          <Input label={'Exercise ' + (i + 1)} disabled={pending} value={row.exercise}
            onChange={exercise => updateLoad(i, { exercise })} />
          <Input label={'Load ' + (i + 1)} disabled={pending} inputMode="decimal" value={row.load}
            onChange={load => updateLoad(i, { load })} />
          <Select label={'Load unit ' + (i + 1)} options={loadOptions} disabled={pending} value={row.unit}
            onChange={unit => updateLoad(i, { unit, load: convert(row.load, row.unit, unit) })} />
          <Button disabled={pending} onClick={() => patch({ loads: draft.loads.filter((_, j) => i !== j) })}>
            Remove load {i + 1}
          </Button>
        </div>)}
        <Button disabled={pending} onClick={() => patch({ loads: [...draft.loads, { exercise: '', load: '', unit: '' }] })}>
          Add load
        </Button>
      </>}
      <p className="hy-note">Changing units converts the entered value.</p>
      <Input label="Activity note" multiline rows={2} disabled={pending} value={draft.note}
        onChange={note => patch({ note })} />
      {!active && !blocked && <p role="alert">Completion changed. Copy your draft before closing.</p>}
      {error && <p role="alert">{error}</p>}
      <p role="status" className="hy-note" style={{ minHeight: '1lh' }}>{status}</p>
      <Button variant="primary" disabled={pending || blocked || !active || status === 'Details saved.'} onClick={save}>Save details</Button>
      <Button disabled={pending} onClick={close}>Close details</Button>
    </section>
  )
}
