import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Chip } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { assignedWorkout, strengthRevision } from '../../state/hyrox/recipes'
import { useQueryClient } from '../../state/query'
import type { HyroxActivityMutation } from '../../state/schemas'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { FOCUS_LABELS } from '../../ui/hyrox/flexible-plan-model'
import { RunPrescription } from '../../ui/hyrox/RunPrescription'
import { WrittenWorkout } from '../../ui/hyrox/WrittenWorkout'
import { loadTrack } from './access'
import { refreshCompletion } from './completion'
import { withActivities } from './activity-access'
import { durationChoice, practiceDose, savedStrengthWorkout, type Adjustable, type Minutes } from './assignment'
import type { SessionSlotProps } from './DaySlots'

type Edit = Extract<HyroxActivityMutation, { action: 'edit' }>
type Change = { minutes: Minutes, request: Edit, status: 'saving' | 'failed' | 'conflict' }

function Duration({ entry, component, selected }: {
  entry: SessionSlotProps, component: Adjustable, selected?: Minutes
}) {
  const [change, setChange] = useState<Change>()
  const { track, owner, session, reload, reloadActivities, credit, readOnly } = entry
  const client = useQueryClient()
  const host = useRef<HTMLDivElement>(null)
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (!returnFocus.current || change?.status === 'saving') return
    returnFocus.current = false
    if (document.activeElement !== document.body) return
    host.current?.querySelector<HTMLButtonElement>(
      change ? 'button:not(:disabled):not([aria-pressed])' : 'button[aria-pressed=true]',
    )?.focus()
  }, [change])
  if (readOnly || credit) return null
  const choices = ([30, 45, 60] as const).flatMap(minutes => {
    const choice = durationChoice(component, minutes)
    return choice ? [{ value: minutes, label: minutes + ' min', choice }] : []
  })
  if (!choices.length) return null

  function refresh() {
    reloadActivities()
    reload()
  }

  async function save(minutes: Minutes, request: Edit) {
    returnFocus.current = !!host.current?.contains(document.activeElement)
    setChange({ minutes, request, status: 'saving' })
    const result = await withActivities(owner, activities => activities.save(request))
    if (result.ok) {
      // Keep the control mounted for focus and the shared selection transition.
      // A replay may already have been superseded, so read both heads back.
      const key = 'hyrox-track:' + owner
      const before = client.getState(key)
      const [next, rows] = await Promise.all([loadTrack(owner), refreshCompletion(client, owner)])
      if (!next.ok || !next.value || !rows || before.status !== 'ready' || client.getState(key) !== before) {
        return refresh()
      }
      client.setData(key, next.value)
      setChange(undefined)
      return
    }
    const conflict = result.error.code === ErrorCode.PERSISTENCE_CONFLICT
    setChange({ minutes, request, status: conflict ? 'conflict' : 'failed' })
  }

  function choose(minutes: Minutes, choice: Adjustable) {
    if (minutes === selected || change?.status === 'saving') return
    if (change?.minutes === minutes) return void save(minutes, change.request)
    const plan = structuredClone(track.plan)
    const day = plan.days.find(d => d.date === entry.day)
    if (!day) return
    day.components = day.components.map(c => c.id === choice.id ? choice : c)
    void save(minutes, {
      action: 'edit', userId: owner, mutationId: crypto.randomUUID(), trackId: track.id,
      trackRevision: track.revision, plan, voids: [],
    })
  }

  const [first, second, third] = choices
  const disabled = change?.status === 'saving' || change?.status === 'conflict'
  return (
    <div ref={host} className="hy-stack-tight">
      {second ? (
        <SegmentedChoice
          label={session.title + ' duration'}
          options={third ? [first, second, third] : [first, second]}
          value={selected ?? ''}
          disabled={disabled}
          onChange={value => {
            const option = choices.find(item => item.value === value)
            if (option) choose(option.value, option.choice)
          }}
        />
      ) : (
        <Chip selected={first.value === selected} disabled={disabled}
          onClick={() => choose(first.value, first.choice)}>{first.label}</Chip>
      )}
      {change?.status === 'saving' && <p role="status">Saving {change.minutes} minutes…</p>}
      {change?.status === 'failed' && (
        <div className="hy-stack-tight">
          <p role="alert">Couldn’t confirm {change.minutes} minutes. Showing the last saved session.</p>
          <Button size="sm" onClick={() => void save(change.minutes, change.request)}>Retry</Button>
        </div>
      )}
      {change?.status === 'conflict' && (
        <div className="hy-stack-tight">
          <p role="alert">The schedule changed. Reload before choosing {change.minutes} minutes.</p>
          <Button size="sm" onClick={refresh}>Reload schedule</Button>
        </div>
      )}
    </div>
  )
}

export function AssignmentSlot(entry: SessionSlotProps) {
  const { session, credit, track } = entry
  const saved = credit?.planned
  if (credit && saved?.source === 'outside') {
    return <p className="hy-note">Covered by outside activity · {credit.actual.title} ({credit.actual.modality})</p>
  }
  const unavailable = <p role="alert">This workout version is unavailable.</p>
  if (credit && !saved) return unavailable
  const c = saved?.component ?? entry.component
  const instructions = c.instructions?.map((line, i) => <p key={i}>{line}</p>)

  if (c.kind === 'run') {
    // Day already labels a timed run with its minutes, or a distance-only run with its km.
    const showTime = c.targetMinutes && c.targetMinutes !== session.minutes
    const showDistance = c.targetMinutes || c.targetKm !== session.prescription?.targetKm
    const prescription = { ...c, instructions: c.instructions ?? [], targetKm: showDistance ? c.targetKm : undefined }
    return (
      <>
        {(showTime || c.effort) && <dl className="hx-run-facts">
          {showTime && <div><dt>Time</dt><dd>{c.targetMinutes} min</dd></div>}
          {c.effort && <div><dt>Effort</dt><dd>{c.effort}</dd></div>}
        </dl>}
        {(prescription.targetKm || c.display) && <RunPrescription session={{ ...session, prescription }} />}
        {instructions}
      </>
    )
  }

  if (c.sessionKind === 'strength') {
    const workout = credit
      ? savedStrengthWorkout(credit)
      : track.plan.contentRevision === strengthRevision && assignedWorkout(c)
    if (!workout) return unavailable
    const label = Object.entries(FOCUS_LABELS).find(([key]) => key === workout.family)?.[1]
    const focus = label + ' · ' + workout.variant
    return (
      <>
        {session.title !== focus && <p className="hy-label">{focus}</p>}
        {workout.targetMinutes !== session.minutes && <p>Saved prescription · {workout.targetMinutes} min</p>}
        <Duration entry={entry} component={c} selected={c.chosenMinutes} />
        <WrittenWorkout bare workout={workout} />
      </>
    )
  }

  if (c.sessionKind === 'hybrid') {
    if ((saved?.contentRevision ?? track.plan.contentRevision) !== strengthRevision ||
        (saved && saved.contentId !== c.hybridId)) return unavailable
    const dose = practiceDose(c)
    if (!dose) return unavailable
    const simulation = dose.baseId === 'simulation'
    return (
      <>
        <Duration entry={entry} component={c} selected={dose.minutes} />
        {dose.minutes && <p className="hy-label">{dose.minutes} min</p>}
        <p className="hx-prescription-fact">{simulation ? 'Simulation segments' : 'Practice rounds'} <strong>{dose.count}</strong></p>
        {instructions}
        {c.modifier && <p className="hy-note">{c.modifier}</p>}
      </>
    )
  }

  return <>{instructions}</>
}
