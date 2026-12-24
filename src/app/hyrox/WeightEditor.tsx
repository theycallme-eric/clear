import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Input } from '../../design-system/index'
import { ErrorCode, type Result } from '../../state/errors'
import type { WeightReading } from '../../state/schemas'
import { AppDialog } from '../../ui/app-dialog'
import { CivilDateField } from '../../ui/CivilDateField'
import { FittedScrollRegion } from '../../ui/fitted-scroll-region'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { convert } from './details'
import './edit-plan.css'

type Reading = Pick<WeightReading, 'unit' | 'amount' | 'revision'>
type Draft = { text: string, unit: Reading['unit'], original?: string }
type Status = 'loading' | 'unavailable' | 'ready' | 'saving' | 'retry' | 'conflict'
interface Props {
  initial: string
  today: string
  load: (date: string) => Promise<Result<Reading[]>>
  save: (date: string, amount: number, unit: Reading['unit'], revision?: number) => Promise<Result<unknown>>
  finish: (saved?: string, refresh?: boolean) => void
}

function draftOf(row?: Reading): Draft {
  return row ? { text: String(row.amount), unit: row.unit } : { text: '', unit: 'lb' }
}

export function WeightEditor({ initial, today, load, save, finish }: Props) {
  const [open, setOpen] = useState(true)
  const [date, setDate] = useState(initial)
  const [status, setStatus] = useState<Status>('loading')
  const [base, setBase] = useState<Reading>()
  const [draft, edit] = useState<Draft>(draftOf)
  const [saved, setSaved] = useState<string>()
  const cancel = useRef<HTMLButtonElement>(null)
  const feedback = useRef<HTMLParagraphElement>(null)
  const wrote = useRef(false)
  const pending = useRef(false)
  const mounted = useRef(false)
  const amount = Number(draft.text)
  const valid = Number.isFinite(amount) && amount > 0 && date <= today
  const locked = !open || status !== 'ready'

  useLayoutEffect(() => {
    mounted.current = true
    const viewport = window.visualViewport
    const dialog = cancel.current?.closest('dialog')
    function measure() {
      if (!viewport || !dialog) return
      dialog.style.setProperty('--edit-top', viewport.offsetTop + 'px')
      dialog.style.setProperty('--edit-height', viewport.height + 'px')
    }
    measure()
    viewport?.addEventListener('resize', measure)
    viewport?.addEventListener('scroll', measure)
    return () => {
      mounted.current = false
      viewport?.removeEventListener('resize', measure)
      viewport?.removeEventListener('scroll', measure)
    }
  }, [])

  // Always look up the chosen day, even when it falls outside the chart.
  useEffect(() => {
    if (status !== 'loading') return
    let active = true
    void load(date).then(result => {
      if (!active) return
      if (!result.ok) return setStatus('unavailable')
      const row = result.value[0]
      setBase(row)
      if (row) edit(draftOf(row))
      setStatus('ready')
    }, () => { if (active) setStatus('unavailable') })
    return () => { active = false }
  }, [date, load, status])

  useLayoutEffect(() => { feedback.current?.focus() }, [status])

  async function submit() {
    if (!open || pending.current || !valid || (status !== 'ready' && status !== 'retry')) return
    pending.current = true
    wrote.current = true
    setStatus('saving')
    try {
      const result = await save(date, amount, draft.unit, base?.revision)
      if (!mounted.current) return
      if (!result.ok) {
        if (result.error.code !== ErrorCode.PERSISTENCE_CONFLICT) return setStatus('retry')
        const current = await load(date)
        if (!mounted.current) return
        const row = current.ok && current.value[0]
        if (!row) return setStatus('retry')
        // A retried correction can have committed before its reply was lost.
        if (row.amount !== amount || row.unit !== draft.unit) {
          setBase(row)
          return setStatus('conflict')
        }
      }
      setSaved(date)
      setOpen(false)
    } catch {
      if (mounted.current) setStatus('retry')
    } finally {
      pending.current = false
    }
  }

  function changeUnit(unit: Draft['unit']) {
    const converted = Number(convert(draft.text, draft.unit, unit))
    const rounded = Number(converted.toFixed(2)) || converted
    edit({ unit, text: draft.original ?? (valid ? String(rounded) : draft.text),
      original: draft.original === undefined ? draft.text : undefined })
  }

  const retry = status === 'retry' || status === 'unavailable'
  return <AppDialog open={open} title={base ? 'Edit weight' : 'Log weight'} className="hx-plan-dialog"
    onCancel={event => { event.preventDefault(); if (!pending.current) setOpen(false) }}
    onAfterClose={() => finish(saved, wrote.current)}
    actions={<>
      <Button buttonRef={cancel} disabled={!open || status === 'saving'} onClick={() => setOpen(false)}>Cancel</Button>
      <Button variant="primary" loading={status === 'saving' && open}
        disabled={!open || (!retry && (locked || !valid))}
        onClick={() => status === 'unavailable' ? setStatus('loading') : void submit()}>
        {retry ? 'Retry' : base ? 'Update weight' : 'Save weight'}
      </Button>
    </>}>
    <FittedScrollRegion className="hx-plan-fields">
      <div className="hy-stack-tight hx-day-editor">
        {status === 'loading' && <span role="status">Checking date…</span>}
        {status === 'unavailable' && <p ref={feedback} role="alert" tabIndex={-1}>Could not load this date.</p>}
        {status === 'retry' && <p ref={feedback} role="alert" tabIndex={-1}>Could not confirm this weight. Retry to check the save.</p>}
        {status === 'conflict' && base && <>
          <p ref={feedback} role="alert" tabIndex={-1}>Weight changed to {base.amount} {base.unit}. Review before replacing it.</p>
          <Button onClick={() => { edit(draftOf(base)); setStatus('ready') }}>Use saved weight</Button>
          <Button onClick={() => setStatus('ready')}>Use my draft</Button>
        </>}
        <CivilDateField label="Date" kind="performed" value={date} today={today} disabled={locked && status !== 'loading'}
          onChange={next => {
            if (next === date) return
            if (base) edit(draftOf())
            setBase(undefined)
            setDate(next)
            setStatus('loading')
          }} />
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) min(7.1rem, 46%)',
          alignItems: 'end', gap: 'var(--spacing-300)' }}>
          <Input label="Body weight" type="number" inputMode="decimal" step="any" min="0"
            disabled={locked} value={draft.text} invalid={!!draft.text && !valid}
            onChange={text => edit({ text, unit: draft.unit })} />
          <SegmentedChoice label="Body weight unit" disabled={locked} value={draft.unit}
            options={[{ value: 'lb', label: 'Lb' }, { value: 'kg', label: 'Kg' }]} onChange={changeUnit} />
        </div>
        {draft.text && !valid && <p role="alert" className="hy-review-small">Enter a weight above zero.</p>}
      </div>
    </FittedScrollRegion>
  </AppDialog>
}
