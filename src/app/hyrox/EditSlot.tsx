import { useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, Input, Pencil } from '../../design-system/index'
import type { HyroxActivity } from '../../state/schemas'
import { FittedScrollRegion } from '../../ui/fitted-scroll-region'
import './edit-plan.css'
import { AppDialog } from '../../ui/app-dialog'
import { Heading, HeadingLevelProvider } from '../../ui/Heading'
import { CivilDateField } from '../../ui/CivilDateField'
import { addDays, FOCUS_LABELS } from '../../ui/hyrox/flexible-plan-model'
import { loadTrack } from './access'
import { loadActivities, withActivities } from './activity-access'
import type { DaySlotProps } from './DaySlots'
import { credit, prepare, split, type Draft, type Entry } from './edit-plan'
import { useEditReturn } from './edit-plan-focus'
import { EditPlanStrength } from './EditPlanStrength'

export function EditSlot(props: DaySlotProps) {
  const [editing, setEditing] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { day, track, state, readOnly } = props
  const requestReturn = useEditReturn(track.id, trigger)
  const outside = props.activities.some(a => !a.track_id && !a.voided && a.actual.date === day)
  if (!outside && (readOnly || day >= track.plan.raceDate || !state.knownDates.includes(day))) return null
  return <>
    <IconButton buttonRef={trigger} label="Edit day" icon={<Pencil size={18} />} aria-haspopup="dialog"
      onClick={() => setEditing(true)} />
    {editing && <Editor {...props} finish={refresh => {
      setEditing(false)
      if (refresh) {
        requestReturn()
        props.reloadActivities()
        props.reload()
      } else trigger.current?.focus()
    }} />}
  </>
}

function Editor(props: DaySlotProps & { finish: (refresh: boolean) => void }) {
  const { owner, day, finish } = props
  const [track, setTrack] = useState(props.track)
  const [records, setRecords] = useState(props.activities)
  const source = track.plan.days.find(d => d.date === day)
  const scheduled = !props.readOnly && !track.paused && props.today <= track.plan.raceDate &&
    day < track.plan.raceDate && props.state.knownDates.includes(day)
  const entries = scheduled ? source?.components.map(component => ({ component, date: day })) ?? [] : []
  const [draft, setDraft] = useState<Draft>({ entries, voids: [] })
  const [mutationId, setMutationId] = useState(() => crypto.randomUUID())
  const [open, setOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState('')
  const [refresh, setRefresh] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { cancel.current?.setAttribute('autofocus', '') }, [])
  useLayoutEffect(() => {
    const dialog = cancel.current?.closest('dialog')
    const viewport = window.visualViewport
    if (!dialog || !viewport) return
    const measure = () => {
      dialog.style.setProperty('--edit-top', viewport.offsetTop + 'px')
      dialog.style.setProperty('--edit-height', viewport.height + 'px')
    }
    measure()
    viewport.addEventListener('resize', measure)
    viewport.addEventListener('scroll', measure)
    return () => {
      viewport.removeEventListener('resize', measure)
      viewport.removeEventListener('scroll', measure)
    }
  }, [])
  const feedback = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (!busy && (error || review)) feedback.current?.focus()
  }, [busy, error, review])
  const separate = draft.voids.some(a => !a.track_id)
  const locked = busy || separate || !scheduled
  const changed = draft.voids.length > 0 || JSON.stringify(entries) !== JSON.stringify(draft.entries)
  const request = prepare(track, day, draft, mutationId)
  const [lastField, setLastField] = useState<string>()
  const issue = changed && typeof request === 'string' ? request : ''
  const invalid = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    invalid.current?.scrollIntoView({ block: 'nearest' })
  }, [issue, lastField])
  const suggested = scheduled && !locked ? split(track, day, draft, records) : undefined
  const outside = records.filter(a => a.user_id === owner && !a.voided && !a.track_id && a.actual.date === day)

  function stage(next: Draft, field?: string) {
    setLastField(field)
    setDraft(next)
    setMutationId(crypto.randomUUID())
    setError('')
  }
  function update(entry: Entry, patch: Partial<Entry>) {
    stage({ ...draft, entries: draft.entries.map(e => e === entry ? { ...e, ...patch } : e) }, entry.component.id)
  }
  function undo(activity: HyroxActivity) {
    stage({ ...draft, voids: [...draft.voids, activity] })
  }
  function add(kind: 'run' | 'workout') {
    const id = crypto.randomUUID()
    const component = kind === 'run'
      ? { id, kind, purpose: 'Easy', targetMinutes: 20 } as const
      : { id, kind, sessionKind: 'strength', focus: 'upper', variant: 'A',
        chosenMinutes: 30, strengthId: 'HXS-UPPER-A-30' } as const
    stage({ ...draft, entries: [...draft.entries, { component, date: day, added: true }] })
  }

  async function save() {
    if ((!scheduled && !separate) || busy || !changed || typeof request === 'string') return
    setBusy(true)
    try {
      const result = await withActivities(owner, client => client.save(request))
      if (!result.ok) throw Error()
      setRefresh(true)
      setOpen(false)
    } catch {
      setError('Save not confirmed. Retry or review the latest plan and activities.')
      setBusy(false)
    }
  }

  async function reconcile() {
    setBusy(true)
    try {
      const [latest, heads] = await Promise.all([loadTrack(owner), loadActivities(owner)])
      if (!latest.ok || !latest.value || !heads.ok) throw Error()
      const next = latest.value
      setRefresh(true)
      const current = next.plan.days.find(d => d.date === day)
      if (track.id !== next.id || (!separate && (next.paused || props.today > next.plan.raceDate ||
          JSON.stringify(source) !== JSON.stringify(current))) ||
          draft.voids.some(a => !heads.value.some(b => b.id === a.id && b.revision === a.revision && !b.voided)) ||
          (!separate && entries.some(({ component }) =>
            JSON.stringify(credit(records, track, component.id)) !== JSON.stringify(credit(heads.value, next, component.id))))) {
        setError('This day or activity changed. Check your draft, then cancel to reload before editing again.')
        return
      }
      setTrack(next)
      setRecords(heads.value)
      stage({ ...draft, voids: draft.voids.map(a => heads.value.find(b => b.id === a.id)!) })
      setReview('Review your draft against the latest plan before saving.')
    } catch {
      setError('Refresh failed. Retry when connected.')
    } finally {
      setBusy(false)
    }
  }

  return <AppDialog open={open} title="Edit day" className="hx-plan-dialog"
    onKeyDown={event => {
      if (event.key !== 'Tab') return
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
        'button:enabled,input:enabled,[tabindex="0"]:not(:disabled)',
      ))
      const first = controls[0]
      const last = controls.at(-1)
      const atStart = event.target === first || (!error && event.target === feedback.current)
      if (event.shiftKey ? atStart : event.target === last) {
        event.preventDefault()
        const target = event.shiftKey ? last : first
        target?.focus()
      }
    }} onClose={() => setOpen(false)}
    onAfterClose={() => finish(refresh)} {...(busy && { onCancel: event => event.preventDefault() })}
    actions={<>
      <Button buttonRef={cancel} disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={(!scheduled && !separate) || !changed || typeof request === 'string'}
        onClick={save}>Save changes</Button>
    </>}>
    <FittedScrollRegion className="hx-plan-fields"><HeadingLevelProvider level={3}><div className="hy-stack hx-day-editor" style={{ overflowWrap: 'anywhere' }}>
      {review && !error && <p tabIndex={-1} ref={feedback} role="status">{review}</p>}
      {source?.shared && scheduled && <span className="hy-review-small">Shared session · this occurrence only</span>}
      {suggested && <Button onClick={() => stage({ ...draft, entries: suggested })}>Split day</Button>}
      {draft.entries.map(entry => {
        const { component: c, date, added } = entry
        const linked = credit(records, track, c.id)
        const done = linked && !draft.voids.includes(linked)
        const title = c.title ?? (c.kind === 'run' ? 'Run · ' + c.purpose : c.sessionKind === 'strength'
          ? FOCUS_LABELS[c.focus] + ' · ' + c.variant : 'HYROX practice')
        return <section key={c.id} className="hx-edit-session" aria-label={'Edit ' + title}>
          <Heading className="hy-label">{title}</Heading>
          {done ? <Button disabled={locked} onClick={() => undo(linked)}>
            {linked.planned?.source === 'outside' ? 'Undo ' + linked.actual.title : 'Undo completion'}
          </Button> : <>
            {linked && <span>Undo staged · observations retained</span>}
            {!added && !(c.kind === 'run' && c.group) && <>
              <CivilDateField kind="schedule" today={props.today}
                min={track.activation_date} max={addDays(track.plan.raceDate, -1)}
                label={'Scheduled date for ' + title} value={date} disabled={locked}
                onChange={value => update(entry, { date: value })} />
              {issue && lastField === c.id && <p role="alert" ref={invalid} className="hy-feedback">{issue}</p>}
              <span className="hy-review-small">Original {c.originalScheduledDate ?? day} · Scheduled {date}</span>
            </>}
            {added && c.kind === 'run' && <>
              <Input label="Run name" value={c.purpose} disabled={locked}
                onChange={purpose => update(entry, { component: { ...c, purpose } })} />
              <Input label="Planned minutes" type="number" value={String(c.targetMinutes || '')} disabled={locked}
                onChange={value => update(entry, { component: { ...c, targetMinutes: Number(value) } })} />
            </>}
            {c.kind === 'workout' && c.sessionKind === 'strength' &&
              <EditPlanStrength value={c} disabled={locked} change={component => update(entry, { component })} />}
            {issue && lastField === c.id && (added || (c.kind === 'run' && c.group)) &&
              <p role="alert" className="hy-feedback">{issue}</p>}
            {added && <Button disabled={locked} onClick={() =>
              stage({ ...draft, entries: draft.entries.filter(e => e !== entry) })}>Remove addition</Button>}
          </>}
        </section>
      })}
      {scheduled && !source?.components.length && <>
        <span className="hy-label">Add session · {day}</span>
        {(['run', 'workout'] as const).map(kind =>
          <Button key={kind} disabled={locked || draft.entries.some(e => e.component.kind === kind) ||
            (source?.availableFor && !source.availableFor.includes(kind)) || (kind === 'workout' && source?.away)}
            onClick={() => add(kind)}>{kind === 'run' ? 'Add run' : 'Add strength'}</Button>)}
      </>}
      {!!outside.length && <span>Save each independent activity undo separately. Observations are retained.</span>}
      {outside.map(a => <Button key={a.id} disabled={busy || changed} onClick={() => undo(a)}>
        {draft.voids.includes(a) ? 'Undo staged · ' + a.actual.title : 'Undo ' + a.actual.title}
      </Button>)}
      {issue && !lastField && <p role="alert" className="hy-feedback">{issue}</p>}
      {error && <><p tabIndex={-1} ref={feedback} role="alert" className="hy-feedback">{error}</p>
        <Button disabled={busy} onClick={reconcile}>Review latest</Button></>}
    </div></HeadingLevelProvider></FittedScrollRegion>
  </AppDialog>
}
