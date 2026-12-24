import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input } from '../../design-system/index'
import { Select } from '../../ui/select'
import { draftOf } from './details'
import { readRunScreenshot, runReaderAvailable } from './local-reader'
import { runDraft, type RunDraft } from './run-draft'
import { extractRunFields, type RunFields } from './run-fields'

type Suggestions = Extract<RunFields, { status: 'review' }>
interface Props {
  draft: RunDraft
  patch: (change: Partial<RunDraft>) => void
  today: string
  linkedDate?: string
}

export function RunImport(props: Props) {
  return runReaderAvailable() ? <Reader {...props} /> : null
}

function Reader(props: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const attempt = useRef<AbortController | null>(null)
  const [reading, setReading] = useState(false)
  const [message, setMessage] = useState('')
  const [review, setReview] = useState<Suggestions>()

  useLayoutEffect(() => {
    function clear() {
      attempt.current?.abort()
      setReading(false)
      setReview(undefined)
      setMessage('')
    }
    window.addEventListener('pagehide', clear)
    window.addEventListener('popstate', clear)
    return () => {
      window.removeEventListener('pagehide', clear)
      window.removeEventListener('popstate', clear)
      attempt.current?.abort()
    }
  }, [])

  async function read() {
    const input = picker.current
    if (!input?.files?.length) return
    attempt.current?.abort()
    const controller = new AbortController()
    attempt.current = controller
    setReading(true)
    setMessage('Reading screenshot on this device…')
    const result = await readRunScreenshot(input, controller.signal, text => extractRunFields(text, props.today))
    if (controller.signal.aborted) return
    attempt.current = null
    setReading(false)
    if (result.status === 'cancelled') return setMessage('')
    if (result.status === 'invalid') return setMessage('Choose a readable PNG or JPEG up to 16 MB.')
    if (result.status !== 'read') return setMessage('Reader unavailable. Try again or enter details manually.')
    if (result.value.status === 'mismatch') return setMessage('This looks like another activity. Choose a run.')
    if (!Object.keys(result.value.observations).length) return setMessage('No run measurements found. Try a clearer screenshot.')
    setMessage('Review the suggestions before applying them.')
    setReview(result.value)
  }

  function finish(change?: Partial<RunDraft>) {
    attempt.current?.abort()
    setReading(false)
    setReview(undefined)
    setMessage(change ? 'Suggestions applied. Check your details before saving.' : '')
    if (change) props.patch(change)
    trigger.current?.focus()
  }

  return <>
    <Input type="file" accept="image/png,image/jpeg" inputRef={picker} style={{ display: 'none' }}
      aria-label="Run screenshot" onChange={() => void read()} />
    <Button size="sm" buttonRef={trigger} onClick={() => reading || review ? finish() : picker.current?.click()}>
      {reading ? 'Cancel reading' : review ? 'Discard suggestions' : 'Upload screenshot'}
    </Button>
    {message && <p role="status" className="hy-review-small">{message}</p>}
    {review && <Review {...props} suggestions={review} apply={finish} />}
  </>
}

type Metric = 'date' | 'time' | 'distance' | 'pace' | 'cadence' | 'hr'
const labels: Record<Metric, string> = {
  date: 'performed date', time: 'workout time', distance: 'distance', pace: 'average pace',
  cadence: 'average cadence', hr: 'average heart rate',
}

function describe(draft: RunDraft, key: Metric) {
  if (!draft[key]) return ''
  switch (key) {
    case 'distance': return draft.distance + ' ' + draft.distanceUnit
    case 'pace': return draft.pace + ' / ' + draft.paceUnit
    case 'cadence': return draft.cadence + ' spm'
    case 'hr': return draft.hr + ' bpm'
    default: return draft[key]
  }
}

function Review({ draft, suggestions, linkedDate, apply }: Props & {
  suggestions: Suggestions, apply: (change: Partial<RunDraft>) => void
}) {
  const [choices, choose] = useState<Partial<Record<Metric, { current: string, value: string }>>>({})
  const [date, confirmDate] = useState('')
  const [purpose, confirmPurpose] = useState('')
  const suggested = runDraft(draftOf({ modality: 'run', title: 'Run',
    date: suggestions.date ?? '', observations: suggestions.observations }))
  const change: Partial<RunDraft> = {}
  let unresolved = false
  const rows = (Object.keys(labels) as Metric[]).map(key => {
    const next = describe(suggested, key)
    if (!next) return null
    const current = describe(draft, key)
    const choice = choices[key]
    const conflict = !!current && current !== next
    const value = choice?.current === current ? choice.value : conflict ? '' : 'use'
    if (!value) unresolved = true
    if (value === 'use' && current !== next) {
      change[key] = suggested[key]
      if (key === 'distance') change.distanceUnit = suggested.distanceUnit
      if (key === 'pace') change.paceUnit = suggested.paceUnit
      if (key === 'time') change.elapsed = suggested.elapsed
    }
    const onChange = (value: string) => choose({ ...choices, [key]: { current, value } })
    if (conflict) return <Select key={key} label={'Choose ' + labels[key]} value={value} onChange={onChange}
      helperText={'Current ' + current + ' · Screenshot ' + next}
      options={[{ value: '', label: 'Choose a value', disabled: true },
        { value: 'keep', label: 'Keep ' + current }, { value: 'use', label: 'Use ' + next }]} />
    if (current) return <p key={key} className="hy-review-small">Matches {labels[key]} · {next}</p>
    return <Checkbox key={key} label={'Use ' + labels[key] + ' · ' + next}
      checked={value === 'use'} onChange={checked => onChange(checked ? 'use' : 'keep')} />
  })
  const performed = change.date ?? draft.date
  return <>
    {rows}
    {suggestions.calculatedPace && <p className="hy-review-small">
      Calculated from screenshot time and distance · {suggestions.calculatedPace}
    </p>}
    {linkedDate && <p className="hy-review-small">Linked session stays on {linkedDate}.</p>}
    <Checkbox label={'Confirm date · ' + performed} checked={date === performed}
      onChange={checked => confirmDate(checked ? performed : '')} />
    {draft.purpose ? <Checkbox label={'Confirm run type · ' + draft.purpose} checked={purpose === draft.purpose}
      onChange={checked => confirmPurpose(checked ? draft.purpose : '')} />
      : <p className="hy-review-small">Choose a run type below, then confirm it here.</p>}
    <Button disabled={unresolved || date !== performed || !draft.purpose || purpose !== draft.purpose}
      onClick={() => apply(change)}>Apply suggestions</Button>
  </>
}
