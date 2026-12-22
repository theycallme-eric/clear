import { useEffect, useRef, useState } from 'react'

import { Button, Checkbox, Input } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { localToday } from '../../state/hyrox/schedule'
import { Card, CardActions } from '../../ui/card'
import { Select } from '../../ui/select'
import { loadTrack, withTracks } from './access'
import { isCurrent, reviewFile, type Draft } from './activation'
import { ActivationReview } from './ActivationReview'
import { LifecycleSettings } from './LifecycleSettings'
import type { SetupProps } from './navigation'

const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = [...new Set([deviceZone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])])]
  .map(value => ({ value, label: value }))

export function Setup(props: SetupProps) {
  if (props.track) return (
    <>
      <LifecycleSettings {...props} track={props.track} />
      <Card heading="Saved schedule">
        <p>Importing another file cannot replace your saved plan or history.</p>
      </Card>
    </>
  )
  return <ImportSchedule {...props} />
}

function ImportSchedule({ owner, overview, reload }: SetupProps) {
  const picker = useRef<HTMLInputElement>(null)
  const [zone, setZone] = useState(deviceZone)
  const [draft, setDraft] = useState<Draft>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [conflict, setConflict] = useState(false)
  const active = useRef(false)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  function cancel() {
    setDraft(undefined)
    setConfirmed(false)
    setMessage('')
  }

  // The owner query may be stale after another device starts a plan. Read
  // again at review and on retry, including after a lost insert response.
  async function available() {
    const existing = await loadTrack(owner)
    if (!existing.ok) {
      setMessage('Couldn’t check your account. Check your connection and try again.')
      return false
    }
    if (existing.value) setConflict(true)
    return !existing.value
  }

  async function choose(file: File) {
    setMessage('')
    setBusy(true)
    try {
      const review = await reviewFile(file, zone)
      if (typeof review === 'string') setMessage(review)
      else if (await available()) setDraft(review)
    } catch {
      setMessage('Couldn’t check your schedule. Choose the file to try again.')
    } finally {
      setBusy(false)
    }
  }

  function openPlan(date?: string) {
    if (active.current) overview({ tab: 'plan', view: 'month', ...(date && { date }) })
    reload()
  }

  async function save() {
    if (!draft || !confirmed || busy || conflict) return
    setBusy(true)
    setMessage('')
    try {
      // The unique owner constraint closes the race after this read.
      if (!await available()) return
      if (!isCurrent(draft)) {
        setConfirmed(false)
        setMessage('The local date changed. Cancel and choose the file again to review your start.')
        return
      }
      const saved = await withTracks(owner, tracks => tracks.activate(draft))
      if (!saved.ok) {
        if (saved.error.code === ErrorCode.PERSISTENCE_CONFLICT && isCurrent(draft)) setConflict(true)
        else setMessage('Couldn’t confirm activation. Check your local date and connection, then try again.')
        return
      }
      if (saved.value.user_id === owner) openPlan(saved.value.activation_date)
      else setMessage('Couldn’t confirm your account. Return to HYROX and check your plan.')
    } catch {
      setMessage('Couldn’t confirm activation. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (conflict) return (
    <Card heading="Schedule conflict">
      <p role="alert">This account already has a plan. Import cannot replace it or its history.</p>
      <CardActions><Button onClick={() => openPlan()}>Open saved plan</Button></CardActions>
    </Card>
  )

  if (!draft) return (
    <Card heading="Prepare for HYROX">
      <div className="hy-stack">
        <p>Choose a prepared JSON schedule to review. The file stays on this device.</p>
        <Select label="Track time zone" options={zones} value={zone} disabled={busy}
          onChange={value => { setZone(value); setMessage('') }}
          helperText={'Local start · ' + localToday(new Date(), zone)} />
        <Input type="file" accept=".json,application/json" inputRef={picker} style={{ display: 'none' }}
          aria-label="Prepared schedule" onChange={() => {
            const input = picker.current
            const file = input?.files?.[0]
            if (input) input.value = ''
            if (file) void choose(file)
          }} />
        {message && <p role="alert">{message}</p>}
        <Button variant="primary" loading={busy} onClick={() => picker.current?.click()}>Choose plan file</Button>
      </div>
    </Card>
  )

  return (
    <Card heading="Review schedule">
      <div className="hy-stack">
        <ActivationReview draft={draft} />
        <p className="hy-note">No conflicts found. Activation saves the schedule privately to your account.</p>
        <Checkbox label={'Confirm start on ' + draft.activationDate + ' in ' + draft.timeZone}
          checked={confirmed} disabled={busy} onChange={setConfirmed} />
        {message && <p role="alert">{message}</p>}
        <CardActions>
          <Button disabled={busy} onClick={cancel}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!confirmed || busy} onClick={save}>Activate plan</Button>
        </CardActions>
      </div>
    </Card>
  )
}
