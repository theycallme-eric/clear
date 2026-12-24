import { useRef, useState } from 'react'
import { Input } from '../../design-system/index'
import { useQueryClient } from '../../state/query'
import type { HyroxActivity } from '../../state/schemas'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { Select } from '../../ui/select'
import { RunImport } from './RunImport'
import { ActivityLogDialog, type LogProps, type LogResult } from './ActivityLogDialog'
import { correctionRequest, saveActivity } from './activity-store'
import { convert, derivedPace, draftOf, parseDetails, reconcile } from './details'
import { purpose } from './progress-observations'
import { runDetails, runDraft, type RunDraft } from './run-draft'

const units = [{ value: 'mi', label: 'mi' }, { value: 'km', label: 'km' }] as const
const types = ['easy', 'long', 'tempo', 'intervals', 'other']

type RunFieldsProps = Parameters<NonNullable<LogProps<RunDraft>['modality']>>[0]

export function RunFields({ draft, patch, disabled, original }: RunFieldsProps & { original?: string }) {
  const calculated = derivedPace(runDetails(draft))
  const options = [...new Set([...types, original ?? '', draft.purpose])].filter(Boolean)
    .map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) }))
  return <>
    <Select label="Run type" value={draft.purpose} onChange={purpose => patch({ purpose })}
      options={[{ value: '', label: 'Choose run type', disabled: true }, ...options]} />
    <div className="hx-log-metrics">
      <Input label="Distance" inputMode="decimal" value={draft.distance} onChange={distance => patch({ distance })} />
      <SegmentedChoice label="Distance unit" value={draft.distanceUnit} options={units} disabled={disabled}
        onChange={distanceUnit => patch({ distanceUnit, distance: convert(draft.distance, draft.distanceUnit, distanceUnit) })} />
    </div>
    <div className="hx-log-metrics">
      <Input label="Avg cadence" unit="spm" inputMode="numeric" value={draft.cadence} onChange={cadence => patch({ cadence })} />
      <Input label="Avg pace" placeholder="mm:ss" value={draft.pace} onChange={pace => patch({ pace })} />
    </div>
    <SegmentedChoice label="Pace unit" options={units} value={draft.paceUnit} disabled={disabled}
      onChange={paceUnit => patch({ paceUnit, pace: convert(draft.pace, draft.paceUnit, paceUnit, true) })} />
    {calculated && <p className="hy-note">Calculated pace {calculated}</p>}
    <Input label="Activity note" multiline rows={2} value={draft.note} onChange={note => patch({ note })} />
  </>
}

interface Props {
  initial: HyroxActivity
  owner: string
  today: string
  active: boolean
  close: () => void
}

export function RunDetails({ initial, owner, today, active, close }: Props) {
  const client = useQueryClient()
  const [base, setBase] = useState(initial)
  const intent = useRef<{ draft: RunDraft, request: ReturnType<typeof correctionRequest> } | null>(null)
  const unavailable = 'This completion is no longer available. Copy your draft before closing.'

  function validate(draft: RunDraft) {
    if (!draft.purpose.trim()) return 'Choose a run type.'
    if (draft.cadence && !/^\d+$/.test(draft.cadence.trim())) return 'Enter a positive whole cadence.'
    try {
      parseDetails(base.actual, runDetails(draft))
    } catch (error) {
      return (error as Error).message
    }
  }

  async function save(draft: RunDraft, signal: AbortSignal): Promise<LogResult<RunDraft>> {
    if (!active || base.user_id !== owner) return { status: 'blocked', message: unavailable }
    const edited = runDetails(draft)
    if (intent.current?.draft !== draft) {
      intent.current = { draft, request: correctionRequest(base, parseDetails(base.actual, edited)) }
    }
    const result = await saveActivity(client, owner, intent.current.request)
    if (signal.aborted || !result.ok) return { status: 'failed', message: 'Couldn’t confirm details. Please try again.' }
    intent.current = null
    const { row, conflict } = result.value
    if (!row || row.voided || row.component_id !== base.component_id || row.track_id !== base.track_id ||
      row.actual.modality !== 'run') return { status: 'blocked', message: unavailable }
    if (!conflict) return { status: 'saved' }
    const { next, conflicts } = reconcile(base.actual, edited, row.actual)
    setBase(row)
    return {
      status: 'conflict', rebased: runDraft(next),
      message: 'This record changed. Review your draft before saving again.' +
        (conflicts.length ? ' Saving replaces the latest values for ' + conflicts.join(', ') + '.' : ''),
    }
  }

  return <ActivityLogDialog owner={owner} today={today} title="Log run" saveLabel="Save details"
    initial={runDraft({ ...draftOf(initial.actual), purpose: purpose(initial) })}
    runImport={fields => !fields.disabled && active && base.user_id === owner &&
      <RunImport {...fields} today={today} linkedDate={base.planned?.date} />}
    modality={fields => <RunFields {...fields} original={purpose(initial)} />}
    validate={validate} onSave={save} onClose={close} />
}
