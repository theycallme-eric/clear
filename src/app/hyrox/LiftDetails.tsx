import { useRef, useState } from 'react'
import { Button, Input } from '../../design-system/index'
import { useQueryClient } from '../../state/query'
import type { HyroxActivity } from '../../state/schemas'
import { Select } from '../../ui/select'
import { SetEffortChoice } from '../../ui/set-effort'
import { ActivityLogDialog, type LogProps, type LogResult } from './ActivityLogDialog'
import { correctionRequest, saveActivity } from './activity-store'
import { savedStrengthWorkout } from './assignment'
import { convert } from './details'
import { liftCatalog, liftDetails, liftDraft, liftRow, movementKey, rebaseLift, type LiftDraft, type LiftRow } from './lift-draft'
import './lift-details.css'

type Fields = Parameters<NonNullable<LogProps<LiftDraft>['movements']>>[0]

export function LiftFields({ draft, patch, disabled }: Fields) {
  const [expanded, setExpanded] = useState(false)
  const { rows } = draft
  const available = liftCatalog.filter(item => !rows.some(r => movementKey(r.movement) === movementKey(item)))
  const planned = rows.filter(r => !r.extra)
  function field(row: LiftRow, index: number) {
    const name = row.movement.exercise
    if (row.archived) return <div key={index} className="hy-stack-tight">
      {index === 0 && <span className="hy-label">Main lift</span>}
      <span>{name}</span>
      <span className="hy-review-small">{row.target} × {row.prescription}</span>
      <span className="hy-note">Archived target · Add a catalog exercise to log completed work.</span>
    </div>
    function update(change: Partial<LiftRow>) {
      patch({ rows: rows.map(r => r === row ? { ...row, ...change } : r) })
    }
    function setWeight(weight: string) {
      const suggest = !row.weight && +weight > 0 && !row.sets && row.suggested === undefined && row.target
      if (suggest) update({ weight, sets: String(row.target), suggested: true })
      else if (!weight && row.suggested) update({ weight, sets: '', suggested: undefined })
      else update({ weight })
    }
    return <div className="hx-lift" key={movementKey(row.movement) + index}>
      <div className="hx-lift-name">
        {!row.extra && index === 0 && <span className="hy-label">Main lift</span>}
        <span>{name}</span>
        {row.prescription && <span className="hy-review-small">
          {row.prescription}{/sec|min|hold/i.test(row.prescription) ? '' : ' reps'}
        </span>}
        {row.basis === 'per hand' && <span className="hy-review-small">Per hand</span>}
      </div>
      <Input label="Sets" aria-label={name + ' sets'} inputMode="numeric" value={row.sets}
        placeholder={String(row.target ?? '–')} onChange={sets => update({ sets, suggested: false })} />
      {row.basis ? <Input label="Weight" aria-label={name + ' weight'} inputMode="decimal"
        value={row.weight} onChange={setWeight} unit={
          <select aria-label={name + ' weight unit'} value={row.unit} onChange={event => {
            const unit = event.target.value === 'kg' ? 'kg' : 'lb'
            update({ unit, weight: convert(row.weight, row.unit, unit) })
          }}>
            <option value="lb">LB</option><option value="kg">KG</option>
          </select>
        } /> : <span className="hy-review-small">Bodyweight</span>}
      {row.extra && <Button variant="quiet" size="sm" aria-label={'Remove ' + name}
        onClick={() => patch({ rows: rows.filter(r => r !== row) })}>Remove</Button>}
    </div>
  }
  return <>
    <SetEffortChoice scopeLabel="this workout" value={draft.effort} disabled={disabled}
      onChange={effort => patch({ effort })} />
    {planned.length > 0 && <>
      <p className="hy-review-small">Reps as prescribed · Edit completed sets</p>
      {field(planned[0], 0)}
      {planned.length > 1 && <Button size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Hide other movements' : 'Other movements (' + (planned.length - 1) + ')'}
      </Button>}
      {expanded && planned.slice(1).map((row, i) => field(row, i + 1))}
    </>}
    {rows.filter(r => r.extra).map((row, i) => field(row, i + planned.length))}
    {available.length > 0 && <Select label="Add exercise" value="" onChange={key => {
      const item = available.find(m => movementKey(m) === key)
      if (item) patch({ rows: [...rows, liftRow(item)] })
    }}>
      <option disabled value="">Choose a movement</option>
      {available.map(item => <option key={movementKey(item)} value={movementKey(item)}>{item.exercise}</option>)}
    </Select>}
    {draft.loads.map((load, i) => <p key={i} className="hy-note">
      Earlier entry · {load.exercise} · {load.load} {load.unit}
    </p>)}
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

export function LiftDetails({ initial, owner, today, active, close }: Props) {
  const client = useQueryClient()
  const [base, setBase] = useState(initial)
  const intent = useRef<{ draft: LiftDraft, request: ReturnType<typeof correctionRequest> } | null>(null)
  const unavailable = 'This completion is no longer available. Copy your draft before closing.'

  function validate(draft: LiftDraft) {
    try {
      liftDetails(base.actual, draft)
    } catch (error) {
      return (error as Error).message
    }
  }

  async function save(draft: LiftDraft, signal: AbortSignal): Promise<LogResult<LiftDraft>> {
    if (!active || base.user_id !== owner) return { status: 'blocked', message: unavailable }
    if (intent.current?.draft !== draft) {
      intent.current = { draft, request: correctionRequest(base, liftDetails(base.actual, draft)) }
    }
    const result = await saveActivity(client, owner, intent.current.request)
    if (signal.aborted || !result.ok) return { status: 'failed', message: 'Couldn’t confirm details. Please try again.' }
    intent.current = null
    const { row, conflict } = result.value
    if (!row || row.voided || row.component_id !== base.component_id || row.track_id !== base.track_id ||
      row.actual.modality !== 'strength') return { status: 'blocked', message: unavailable }
    if (!conflict) return { status: 'saved' }
    if (JSON.stringify(row.actual.recipe) !== JSON.stringify(base.actual.recipe)) {
      return { status: 'blocked', message: 'Workout changed. Copy your draft and reopen to review the current prescription.' }
    }
    const { rebased, conflicts } = rebaseLift(base.actual, draft, row.actual, savedStrengthWorkout(row))
    setBase(row)
    return {
      status: 'conflict', rebased,
      message: 'This record changed. Review your draft before saving again.' +
        (conflicts.length ? ' Saving replaces the latest values for ' + conflicts.join(', ') + '.' : ''),
    }
  }

  return <ActivityLogDialog owner={owner} today={today} saveLabel="Save details"
    title={<span className="hx-lift-title">Workout log <span className="hy-label">{initial.actual.title}</span></span>}
    initial={liftDraft(initial.actual, savedStrengthWorkout(initial))}
    movements={fields => <LiftFields {...fields} />}
    validate={validate} onSave={save} onClose={close} />
}
