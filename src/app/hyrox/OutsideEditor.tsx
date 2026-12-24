import { useRef, useState } from 'react'
import { Button, Input } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { useQueryClient } from '../../state/query'
import type { HyroxActivityMutation } from '../../state/schemas'
import { Select } from '../../ui/select'
import { ActivityLogDialog, type LogProps, type LogResult } from './ActivityLogDialog'
import { saveActivity } from './activity-store'
import type { DaySlotProps } from './DaySlots'
import { LiftFields } from './LiftDetails'
import { actual, blank, modalities, switchType, type Load, type OutsideDraft } from './outside-activity'

type Request = Extract<HyroxActivityMutation, { action: 'record' }>
type Fields = Parameters<NonNullable<LogProps<OutsideDraft>['modality']>>[0]
const units = [{ value: 'km', label: 'Kilometres' }, { value: 'mi', label: 'Miles' }]
const types = Object.entries(modalities).map(([value, label]) => ({ value, label }))
const eligible = (d: OutsideDraft) => ['strength', 'other', 'external'].includes(d.modality)

function OutsideFields({ draft, patch }: Fields) {
  function load(index: number, change: Partial<Load>) {
    patch({ loads: draft.loads.map((row, i) => index === i ? { ...row, ...change } : row) })
  }
  if (draft.modality === 'strength') return null
  return <>
    {draft.modality !== 'run' && <Input label="Duration" inputMode="decimal" unit="min" value={draft.minutes}
      onChange={minutes => patch({ minutes })} />}
    {draft.modality === 'run' && <>
      <Input label="Run purpose" value={draft.purpose} onChange={purpose => patch({ purpose })} />
      <Input label="Distance" inputMode="decimal" value={draft.distance}
        onChange={distance => patch({ distance })} />
      <Select label="Distance unit" options={units} value={draft.distanceUnit}
        onChange={distanceUnit => patch({ distanceUnit })} />
      <Input label="Average pace" helperText="Minutes and seconds, e.g. 5:20." value={draft.pace}
        onChange={pace => patch({ pace })} />
      <Select label="Pace unit" options={units} value={draft.paceUnit}
        onChange={paceUnit => patch({ paceUnit })} />
    </>}
    <Input label="Notes" value={draft.note} onChange={note => patch({ note })} />
    {draft.loads.map((row, index) => <div className="hy-stack-tight" key={index}>
      <Input label={'Exercise ' + (index + 1)} value={row.exercise}
        onChange={exercise => load(index, { exercise })} />
      <Input label={'Load ' + (index + 1)} inputMode="decimal" value={row.load}
        onChange={value => load(index, { load: value })} />
      <Select label={'Load unit ' + (index + 1)} options={[{ value: 'lb', label: 'lb' }, { value: 'kg', label: 'kg' }]}
        value={row.unit} onChange={unit => load(index, { unit })} />
      <Button variant="quiet" onClick={() => patch({ loads: draft.loads.filter(r => r !== row) })}>
        Remove exercise {index + 1}
      </Button>
    </div>)}
    <Button size="sm" onClick={() => patch({
      loads: [...draft.loads, { exercise: '', load: '', unit: 'lb' }],
    })}>Add exercise</Button>
  </>
}

type Props = Pick<DaySlotProps, 'owner' | 'track' | 'day' | 'today' | 'state'> & {
  close: (date?: string) => void
}

export function OutsideEditor({ owner, track, day, today, state, close }: Props) {
  const client = useQueryClient()
  const [retry, setRetry] = useState<Request>()
  const saved = useRef<string | undefined>(undefined)
  const choices = state.sessions.filter(s => s.sessionKind === 'strength' &&
    !state.activities.some(a => a.componentId === s.id))

  async function save(draft: OutsideDraft, signal: AbortSignal): Promise<LogResult<OutsideDraft>> {
    const entry = actual(draft)
    if (typeof entry === 'string') return { status: 'failed', message: entry }
    if (!retry && draft.component && (!eligible(draft) || !choices.some(s => s.id === draft.component))) {
      return { status: 'failed', message: 'This credit is unavailable. Choose another or save without a match.' }
    }
    const request: Request = retry ?? {
      action: 'record', id: crypto.randomUUID(), mutationId: crypto.randomUUID(), userId: owner, actual: entry,
      ...(draft.component && { link: {
        trackId: track.id, trackRevision: track.revision, componentId: draft.component, source: 'outside',
      } }),
    }
    try {
      const result = await saveActivity(client, owner, request)
      if (signal.aborted) return { status: 'blocked', message: 'Activity unavailable.' }
      if (!result.ok && (result.error.code === ErrorCode.PERSISTENCE_CONFLICT ||
          result.error.code === ErrorCode.VALIDATION_CONSTRAINT)) {
        setRetry(undefined)
        return { status: 'failed', message: request.link ? 'Credit unavailable. Select No credit to save without a match.'
          : 'Check your activity details and try again.' }
      }
      if (!result.ok || !result.value.row) throw Error()
      if (result.value.conflict) return { status: 'blocked', message: 'Activity changed. Close to review the latest record.' }
      saved.current = result.value.row.actual.date
      return { status: 'saved' }
    } catch {
      // The server may already have committed this request. Replay it exactly.
      if (!signal.aborted) setRetry(request)
      return { status: 'failed', message: 'Save not confirmed. Retry to check and save this activity once.' }
    }
  }

  return <ActivityLogDialog owner={owner} today={today} title="Outside activity" initial={blank(day > today ? today : day)}
    saveLabel={retry ? 'Retry save' : 'Save activity'} fieldsLocked={!!retry} onSave={save} onClose={() => close(saved.current)}
    identity={({ draft, patch, disabled }) => <>
      <Input label="Activity name" value={draft.title} disabled={disabled} onChange={title => patch({ title })} />
      <Select label="Activity type" value={draft.modality} disabled={disabled} options={types}
        onChange={value => patch(switchType(draft, value as OutsideDraft['modality']))} />
    </>}
    modality={fields => <OutsideFields {...fields} />}
    movements={({ draft, patch, disabled }) => <LiftFields draft={draft.lift} disabled={disabled}
      patch={change => patch({ lift: { ...draft.lift, ...change } })} />}
    matching={({ draft, patch, disabled }) => eligible(draft) && <Select label="Strength credit"
      disabled={disabled} value={draft.component} onChange={component => patch({ component })}
      options={[{ value: '', label: 'No credit' },
        ...choices.map(s => ({ value: s.id, label: s.date + ' · ' + s.title }))]} />} />
}
