import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { localToday } from '../../state/hyrox/schedule'
import type { HyroxTrack } from '../../state/schemas'
import { Card } from '../../ui/card'
import { CivilDateField } from '../../ui/CivilDateField'
import { addDays } from '../../ui/hyrox/flexible-plan-model'
import { loadTrack, withTracks } from './access'
import { loadActivities } from './activity-access'
import { LifecycleCorrection } from './LifecycleCorrection'
import { reviewSettings, settingsDraft, type SettingsDraft } from './lifecycle-plan'
import type { Workspace } from './navigation'

function Review({ track, draft }: { track: HyroxTrack, draft: SettingsDraft }) {
  const previous = track.plan.raceDate
  const { raceDate, goal, shared } = draft
  const summary = useRef<HTMLDivElement>(null)
  useEffect(() => { summary.current?.focus() }, [])
  return (
    <div ref={summary} tabIndex={-1} className="hy-stack-tight">
      <p className="hy-label">Review changes</p>
      <p>Race date · {previous === raceDate ? raceDate : previous + ' → ' + raceDate}</p>
      {raceDate > previous && <p>{previous} through {addDays(raceDate, -1)} will be unplanned. No training or taper will be added.</p>}
      {raceDate < previous && <p>{raceDate} becomes race day. {addDays(raceDate, 1)} through {previous} will be outside the plan.</p>}
      {previous !== raceDate && track.plan.days.at(-1)?.shared && <p>The shared race moves to {raceDate}.</p>}
      <p>Goal · {goal || 'None'}</p>
      {track.plan.days.filter(day => !!day.shared !== shared.includes(day.date)).map(day => (
        <p key={day.date}>{day.date} · {day.shared ? 'Remove shared anchor' : 'Share all sessions'}</p>
      ))}
      <p className="hy-note">Your start date and recorded activities stay the same.</p>
    </div>
  )
}

function Fields({ track, today, draft, change, disabled }: Pick<Workspace, 'track' | 'today'> & {
  draft: SettingsDraft, change: (patch: Partial<SettingsDraft>) => void, disabled: boolean,
}) {
  const days = track.plan.days.filter(d => d.date >= today && d.date >= track.activation_date &&
    d.date !== track.plan.raceDate && d.components.length)
  return (
    <>
      <CivilDateField label="Race date" kind="race" value={draft.raceDate} today={today}
        min={today < track.activation_date ? track.activation_date : today}
        disabled={disabled} onChange={raceDate => change({ raceDate })} />
      <Input label="Preparation goal (optional)" multiline rows={2} value={draft.goal}
        disabled={disabled} onChange={goal => change({ goal })} />
      <div className="hy-stack-tight">
        <p className="hy-label">Shared anchors</p>
        <p className="hy-note">{days.length ? 'Share all sessions on a date without moving them.' : 'No upcoming training sessions.'}</p>
        {days.map(day => {
          const label = day.components.map(c => c.title ?? (c.kind === 'run' ? c.purpose : c.sessionKind)).join(' + ')
          return <Checkbox key={day.date} disabled={disabled} label={day.date + ' · ' + label}
            checked={draft.shared.includes(day.date)}
            onChange={checked => change({ shared: checked
              ? [...draft.shared, day.date] : draft.shared.filter(date => date !== day.date) })} />
        })}
      </div>
    </>
  )
}

export function LifecycleSettings({ track, owner, today, reload, overview }: Workspace) {
  const [draft, setDraft] = useState(() => settingsDraft(track))
  const [review, setReview] = useState(false)
  const [message, setMessage] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const ended = today > track.plan.raceDate
  const inactive = ended || track.paused
  const dirty = draft.raceDate !== track.plan.raceDate || draft.goal !== (track.plan.goal ?? '') ||
    track.plan.days.some(d => !!d.shared !== draft.shared.includes(d.date))

  function openSaved() {
    if (mounted.current) overview()
    reload()
  }

  async function submit(action: 'review' | 'confirm' | 'toggle') {
    if (busy || conflict || ended || correcting) return
    setBusy(true)
    setMessage('')
    const retry = 'Couldn’t confirm your changes. Check your connection and try again.'
    try {
      const current = await loadTrack(owner)
      if (!current.ok) return setMessage(retry)
      if (current.value?.id !== track.id || current.value.revision !== track.revision) return setConflict(true)
      let patch
      if (action === 'toggle') {
        if (dirty) return
        if (localToday(new Date(), track.time_zone) > track.plan.raceDate) return openSaved()
        patch = { paused: !track.paused }
      } else {
        const records = draft.raceDate === track.plan.raceDate ? null : await loadActivities(owner)
        if (records && !records.ok) return setMessage(retry)
        const plan = reviewSettings(track, draft, localToday(new Date(), track.time_zone), records?.value ?? [])
        if (typeof plan === 'string') {
          setReview(false)
          return setMessage(plan)
        }
        if (action === 'review') return setReview(true)
        patch = { plan }
      }
      if (!mounted.current) return
      const saved = await withTracks(owner, tracks => tracks.save(track, patch))
      if (!saved.ok) {
        if (saved.error.code === ErrorCode.PERSISTENCE_CONFLICT) return setConflict(true)
        return setMessage(retry)
      }
      if (saved.value.user_id !== owner || saved.value.id !== track.id) return setConflict(true)
      openSaved()
    } catch {
      setMessage(retry)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card heading="Track settings">
        <div className="hy-stack" style={{ overflowWrap: 'anywhere' }}>
          <p className="hy-note">Started · {track.activation_date} · {track.time_zone}</p>
          {inactive ? (
            <p>{ended ? 'Preparation ended.' : 'Track paused.'} You can still correct saved activity details.</p>
          ) : review ? <Review track={track} draft={draft} /> : (
            <Fields track={track} today={today} draft={draft} disabled={busy || conflict}
              change={patch => { setMessage(''); setDraft({ ...draft, ...patch }) }} />
          )}
          {message && <p role="alert">{message}</p>}
          {conflict ? (
            <>
              <p role="alert">Your track or a recorded session changed. Reload the saved track before making changes.</p>
              <Button onClick={openSaved}>Reload saved track</Button>
            </>
          ) : (
            <>
              {!inactive && <Button variant="primary" loading={busy} disabled={busy || !dirty}
                onClick={() => submit(review ? 'confirm' : 'review')}>{review ? 'Save changes' : 'Review changes'}</Button>}
              {review && !inactive && <Button disabled={busy} onClick={() => { setReview(false); setMessage('') }}>Keep editing</Button>}
              {!ended && !review && <Button disabled={busy || dirty || correcting} onClick={() => submit('toggle')}>
                {track.paused ? 'Resume track' : 'Pause track'}
              </Button>}
              <Button disabled={busy || correcting} onClick={() => overview()}>{inactive ? 'Return to HYROX' : 'Cancel'}</Button>
            </>
          )}
        </div>
      </Card>
      {inactive && <LifecycleCorrection today={today} owner={owner} track={track} disabled={busy} onBusy={setCorrecting} />}
    </>
  )
}
