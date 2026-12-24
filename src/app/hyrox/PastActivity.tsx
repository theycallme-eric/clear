import { useRef, useState } from 'react'
import { Button } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { useQueryClient } from '../../state/query'
import type { HyroxActivityMutation } from '../../state/schemas'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { addDays } from '../../ui/hyrox/flexible-plan-model'
import { Select } from '../../ui/select'
import { ActivityLogDialog, type LogResult } from './ActivityLogDialog'
import { saveActivity } from './activity-store'
import { LiftFields } from './LiftDetails'
import { RunFields } from './RunDetails'
import { chooseWorkout, pastActual, pastDraft, workouts, type PastDraft } from './past-draft'

type Request = Extract<HyroxActivityMutation, { action: 'record' }>
type Props = { owner: string, today: string, initial: PastDraft['modality'] }

function PastEditor({ owner, today, initial, close }: Props & { close: (saved: boolean) => void }) {
  const client = useQueryClient()
  const [retry, setRetry] = useState<Request>()
  const saved = useRef(false)
  const yesterday = addDays(today, -1)

  async function save(draft: PastDraft, signal: AbortSignal): Promise<LogResult<PastDraft>> {
    let request: Request
    try {
      request = retry ?? { action: 'record', id: crypto.randomUUID(), mutationId: crypto.randomUUID(),
        userId: owner, actual: pastActual(draft) }
    } catch (error) {
      return { status: 'failed', message: (error as Error).message }
    }
    try {
      const result = await saveActivity(client, owner, request)
      if (signal.aborted) return { status: 'blocked', message: 'Activity unavailable.' }
      if (!result.ok && result.error.code === ErrorCode.VALIDATION_CONSTRAINT) {
        setRetry(undefined)
        return { status: 'failed', message: 'Check your activity details and try again.' }
      }
      if (result.ok ? result.value.conflict : result.error.code === ErrorCode.PERSISTENCE_CONFLICT) {
        return { status: 'blocked', message: 'Activity changed. Close to review workout history.' }
      }
      if (!result.ok || !result.value.row) throw Error()
      saved.current = true
      return { status: 'saved' }
    } catch {
      if (!signal.aborted) setRetry(request)
      return { status: 'failed', message: 'Save not confirmed. Retry to check and save this activity once.' }
    }
  }

  return <ActivityLogDialog<PastDraft> owner={owner} today={today} title="Add past activity"
    initial={pastDraft(yesterday, initial)} alternate={pastDraft(yesterday, initial === 'run' ? 'strength' : 'run')}
    saveLabel={retry ? 'Retry save' : 'Save activity'} fieldsLocked={!!retry}
    onSave={save} onClose={() => close(saved.current)}
    modality={({ draft, patch, disabled }) => draft.modality === 'run'
      ? <RunFields draft={draft} patch={patch} disabled={disabled} />
      : <>
        <Select label="Workout" options={workouts} value={draft.workout}
          onChange={value => patch(chooseWorkout(draft, value, draft.minutes))} />
        {draft.workout && <SegmentedChoice label="Workout duration" disabled={disabled} value={draft.minutes}
          options={[{ value: 30, label: '30 min' }, { value: 45, label: '45 min' }, { value: 60, label: '60 min' }]}
          onChange={minutes => patch(chooseWorkout(draft, draft.workout, minutes))} />}
      </>}
    movements={({ draft, patch, disabled }) => draft.modality === 'strength' &&
      <LiftFields key={draft.workout + draft.minutes} draft={draft} patch={patch} disabled={disabled} />}
    matching={() => <p className="hy-review-small">Adds to History and trends. Plan checkmarks stay unchanged.</p>} />
}

export function PastActivity(props: Props) {
  const [state, setState] = useState<'closed' | 'open' | 'saved'>('closed')
  const button = useRef<HTMLButtonElement>(null)
  return <div className="hy-stack-tight">
    <Button variant="primary" buttonRef={button} onClick={() => setState('open')}>Add past activity</Button>
    <p className="hy-review-small">Include runs and strength workouts from before your plan started.</p>
    {state === 'saved' && <p role="status" className="hy-note">Activity saved in Workout history. Plan checkmarks stay unchanged.</p>}
    {state === 'open' && <PastEditor {...props} close={saved => {
      setState(saved ? 'saved' : 'closed')
      button.current?.focus()
    }} />}
  </div>
}
