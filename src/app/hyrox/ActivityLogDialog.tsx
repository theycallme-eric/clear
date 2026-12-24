import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Input } from '../../design-system/index'
import { hyroxCivilDateSchema, type HyroxActual } from '../../state/schemas'
import { AppDialog } from '../../ui/app-dialog'
import { CivilDateField } from '../../ui/CivilDateField'
import { FittedScrollRegion } from '../../ui/fitted-scroll-region'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import './activity-log.css'

export interface LogDraft {
  modality: HyroxActual['modality']
  date: string
  time: string
  hr: string
}

export type LogResult<T> =
  | { status: 'saved' }
  | { status: 'failed' | 'blocked', message: string }
  | { status: 'conflict', message: string, rebased?: T }

type Slot<T> = (fields: { draft: T, patch: (change: Partial<T>) => void, disabled: boolean }) => ReactNode

export interface LogProps<T extends LogDraft> {
  owner: string
  today: string
  title: ReactNode
  initial: T
  /** Supply the opposite Run/Strength draft only for Add past activity. */
  alternate?: T
  saveLabel?: string
  /** Outside records have a name and a wider selection of activity types. */
  identity?: Slot<T>
  /** Keep an unacknowledged record immutable while allowing receipt retry. */
  fieldsLocked?: boolean
  runImport?: Slot<T>
  modality?: Slot<T>
  movements?: Slot<T>
  matching?: Slot<T>
  validate?: (draft: T) => string | undefined
  /** Consumer owns the activity identity, revision, retry receipt and readback. */
  onSave: (draft: T, signal: AbortSignal) => Promise<LogResult<T>>
  onClose: () => void
}

type Entry<T> = { draft: T, error?: string, conflict?: string, blocked?: string }

function issue({ date, time, hr }: LogDraft, today: string) {
  if (!hyroxCivilDateSchema.safeParse(date).success || date > today) return 'Choose a date through today.'
  if (time) {
    const match = time.trim().match(/^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/)
    if (!match || (match[1] && +match[2] > 59) || !/[1-9]/.test(time)) return 'Enter mm:ss or h:mm:ss.'
  }
  if (hr && (!/^\d+$/.test(hr.trim()) || +hr < 1 || +hr > 250)) return 'Enter a whole number from 1 to 250 bpm.'
}

/** Mount for one editing session. Key by activity ID when changing targets in place. */
export function ActivityLogDialog<T extends LogDraft>(props: LogProps<T>) {
  return <Editor key={props.owner} {...props} />
}

function Editor<T extends LogDraft>(props: LogProps<T>) {
  const [current, setCurrent] = useState<Entry<T>>({ draft: props.initial })
  const [other, setOther] = useState<Entry<T> | undefined>(() => props.alternate && { draft: props.alternate })
  const [open, setOpen] = useState(true)
  const [pending, setPending] = useState(false)
  const request = useRef<AbortController | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const feedback = useRef<HTMLParagraphElement>(null)
  const { draft, conflict, blocked, error } = current
  const message = blocked || conflict || error
  const disabled = pending || !open

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => request.current?.abort()
  }, [])

  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const dialog = body.current?.closest('dialog')
    if (!viewport || !dialog) return
    const update = () => {
      dialog.style.setProperty('--log-height', viewport.height + 'px')
      dialog.style.setProperty('--log-top', viewport.offsetTop + 'px')
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  useLayoutEffect(() => { if (message) feedback.current?.focus() }, [message])

  function patch(change: Partial<T> | Partial<LogDraft>) {
    if (disabled || props.fieldsLocked) return
    const modality = props.identity && !other ? change.modality ?? draft.modality : draft.modality
    setCurrent(entry => entry.draft.modality !== draft.modality ? entry : {
      ...entry, error: undefined, draft: { ...entry.draft, ...change, modality },
    })
  }

  async function save() {
    if (disabled || request.current || conflict || blocked) return
    const problem = issue(draft, props.today) || props.validate?.(draft)
    if (problem) return setCurrent({ draft, error: problem })
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setCurrent({ draft })
    try {
      const result = await props.onSave(draft, controller.signal)
      if (controller.signal.aborted) return
      switch (result.status) {
        case 'saved': return setOpen(false)
        case 'conflict': return setCurrent({ draft: result.rebased ?? draft, conflict: result.message })
        case 'blocked': return setCurrent({ draft, blocked: result.message })
        case 'failed': return setCurrent({ draft, error: result.message })
      }
    } catch {
      if (!controller.signal.aborted) setCurrent({ draft, error: 'Couldn’t confirm this activity. Please try again.' })
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  const fields = { draft, patch, disabled: disabled || !!props.fieldsLocked }
  return <AppDialog open={open} title={props.title} className="hx-log-dialog"
    onCancel={event => { event.preventDefault(); if (!request.current) setOpen(false) }}
    onAfterClose={() => { opener.current?.focus(); props.onClose() }}
    actions={<>
      <Button disabled={disabled} onClick={() => setOpen(false)}>Cancel</Button>
      <Button variant="primary" loading={pending} disabled={disabled || !!conflict || !!blocked}
        onClick={save}>{props.saveLabel ?? 'Save activity'}</Button>
    </>}>
    <FittedScrollRegion>
      <div ref={body} className="hy-stack-tight hx-log-body">
        {other && <SegmentedChoice label="Activity type" disabled={disabled} value={draft.modality}
          options={[{ value: 'run', label: 'Run' }, { value: 'strength', label: 'Strength' }]}
          onChange={() => { setOther(current); setCurrent(other) }} />}
        {message && <p role="alert" tabIndex={props.fieldsLocked ? 0 : -1} ref={feedback}>{message}</p>}
        {conflict && <Button onClick={() => setCurrent({ draft })}>Use my draft</Button>}
        {props.identity?.(fields)}
        <fieldset key={draft.modality} className="hy-stack-tight" disabled={fields.disabled}>
          {draft.modality === 'run' && props.runImport?.(fields)}
          <CivilDateField kind="performed" label="Performed on" today={props.today}
            value={draft.date} onChange={date => patch({ date })} disabled={fields.disabled} />
          {(draft.modality === 'run' || draft.modality === 'strength') && <div className="hx-log-metrics">
            <Input label="Time" placeholder="mm:ss" value={draft.time} onChange={time => patch({ time })} />
            <Input label="Avg HR" inputMode="numeric" unit="bpm" value={draft.hr} onChange={hr => patch({ hr })} />
          </div>}
          {props.modality?.(fields)}
          {draft.modality === 'strength' && props.movements?.(fields)}
          {props.matching?.(fields)}
        </fieldset>
      </div>
    </FittedScrollRegion>
  </AppDialog>
}
