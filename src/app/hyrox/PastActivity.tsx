import { useRef, useState } from 'react'
import { Button } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { useQueryClient } from '../../state/query'
import type { HyroxActivity, HyroxActivityMutation } from '../../state/schemas'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { addDays } from '../../ui/hyrox/flexible-plan-model'
import { Select } from '../../ui/select'
import { RunImport } from './RunImport'
import { ActivityLogDialog, type LogResult } from './ActivityLogDialog'
import { saveActivity } from './activity-store'
import { PastMatches } from './PastMatches'
import { readMatches, type Review } from './past-matches'
import { useActivities } from './useActivities'
import { LiftDetails, LiftFields } from './LiftDetails'
import { RunDetails, RunFields } from './RunDetails'
import { chooseWorkout, pastActual, pastDraft, workouts, type PastDraft } from './past-draft'

type Request = Extract<HyroxActivityMutation, { action: 'record' }>
type Props = { owner: string, today: string, initial: PastDraft['modality'] }

type Outcome = HyroxActivity | 'saved' | 'linked' | 'closed'

function PastEditor({ owner, today, initial, close }: Props & { close: (outcome: Outcome) => void }) {
  const client = useQueryClient()
  const [retry, setRetry] = useState<Request>()
  const saved = useRef<Outcome>('closed')
  const [review, setReview] = useState<Review>()
  const [checking, setChecking] = useState(false)
  const yesterday = addDays(today, -1)

  async function save(draft: PastDraft, signal: AbortSignal): Promise<LogResult<PastDraft>> {
    setChecking(true)
    try {
      return await submit(draft, signal)
    } finally {
      if (!signal.aborted) setChecking(false)
    }
  }

  async function submit(draft: PastDraft, signal: AbortSignal): Promise<LogResult<PastDraft>> {
    let request = retry
    if (!request) {
      try {
        const actual = pastActual(draft)
        const latest = await readMatches(client, owner, actual, signal)
        if (review && latest.signature !== review.signature) {
          setReview(latest)
          return { status: 'failed', message: 'Matches changed. Review the latest options.' }
        }
        const selected = latest.options.find(item => item.value === review?.choice)
        if ((review || latest.options.length) && !selected && review?.choice !== 'independent') {
          setReview(latest)
          return { status: 'failed', message: 'Review possible matches before saving.' }
        }
        if (selected?.row) {
          saved.current = selected.row
          return { status: 'saved' }
        }
        request = { action: 'record', id: crypto.randomUUID(), mutationId: crypto.randomUUID(),
          userId: owner, actual, ...(selected?.link && { link: selected.link }) }
      } catch (error) {
        return { status: 'failed', message: (error as Error).message }
      }
    }
    try {
      const result = await saveActivity(client, owner, request)
      if (signal.aborted) return { status: 'blocked', message: 'Activity unavailable.' }
      if (request.link && !result.ok && (result.error.code === ErrorCode.PERSISTENCE_CONFLICT ||
          result.error.code === ErrorCode.VALIDATION_CONSTRAINT)) {
        setRetry(undefined)
        setReview(current => current && { ...current, choice: '' })
        return { status: 'failed', message: 'Credit changed. Save again to check the latest matches.' }
      }
      if (!result.ok && result.error.code === ErrorCode.VALIDATION_CONSTRAINT) {
        setRetry(undefined)
        return { status: 'failed', message: 'Check your activity details and try again.' }
      }
      if (result.ok ? result.value.conflict : result.error.code === ErrorCode.PERSISTENCE_CONFLICT) {
        return { status: 'blocked', message: 'Activity changed. Close to review workout history.' }
      }
      if (!result.ok || !result.value.row) throw Error()
      saved.current = request.link ? 'linked' : 'saved'
      return { status: 'saved' }
    } catch {
      if (!signal.aborted) setRetry(request)
      return { status: 'failed', message: 'Save not confirmed. Retry to check and save this activity once.' }
    }
  }

  return <ActivityLogDialog<PastDraft> owner={owner} today={today} title="Add past activity"
    initial={pastDraft(yesterday, initial)} alternate={pastDraft(yesterday, initial === 'run' ? 'strength' : 'run')}
    saveLabel={retry ? 'Retry save' : review?.choice.startsWith('edit:') ? 'Edit workout' : 'Save activity'}
    fieldsLocked={!!retry || !!review}
    identity={() => review && <PastMatches review={review} disabled={checking || !!retry}
      choose={choice => setReview({ ...review, choice })} back={() => setReview(undefined)} />}
    onSave={save} onClose={() => close(saved.current)}
    runImport={({ draft, patch, disabled }) => !disabled && draft.modality === 'run' &&
      <RunImport draft={draft} patch={patch} today={today} />}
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
    matching={() => !review && <p className="hy-review-small">We’ll check for matches before saving.</p>} />
}

export function PastActivity(props: Props) {
  const [state, setState] = useState<Outcome | 'open'>('closed')
  const button = useRef<HTMLButtonElement>(null)
  const { state: records } = useActivities(props.owner)
  const Details = typeof state === 'object' && state.actual.modality === 'run' ? RunDetails : LiftDetails
  return <div className="hy-stack-tight">
    <Button variant="primary" buttonRef={button} onClick={() => setState('open')}>Add past activity</Button>
    <p className="hy-review-small">Include runs and strength workouts from before your plan started.</p>
    {state === 'saved' && <p role="status" className="hy-note">Activity saved in Workout history. Plan checkmarks stay unchanged.</p>}
    {state === 'linked' && <p role="status" className="hy-note">Activity saved and linked to your plan.</p>}
    {typeof state === 'object' && <Details key={state.id} owner={props.owner} today={props.today} initial={state}
      active={records.status === 'ready' && records.data.some(row => row.id === state.id && !row.voided)}
      close={() => { setState('closed'); button.current?.focus() }} />}
    {state === 'open' && <PastEditor {...props} close={saved => {
      setState(saved)
      button.current?.focus()
    }} />}
  </div>
}
