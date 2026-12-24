import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Button, Calendar, ChamferedFrame, Check } from '../design-system/index'
import { hyroxCivilDateSchema } from '../state/schemas'
import './CivilDateField.css'

interface CivilDateFieldProps {
  label: string
  kind: 'performed' | 'schedule' | 'race'
  /** ISO civil dates. Pass the plan's useTrackDate result for today. */
  today: string
  value: string
  min?: string
  max?: string
  disabled?: boolean
  inputRef?: RefObject<HTMLButtonElement | null>
  onChange: (date: string) => void
}

// UTC is only a coordinate system for civil arithmetic and formatting.
const dayLabel = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
})
const monthLabel = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'long', year: 'numeric',
})
const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

export function CivilDateField({
  label, value, today, kind, min = '0001-01-01', max = '9999-12-31', disabled, inputRef, onChange,
}: CivilDateFieldProps) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const ref = inputRef ?? trigger
  const current = useRef<HTMLButtonElement>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const end = kind === 'performed' && today < max ? today : max
  const unavailable = disabled || min > end ||
    ![min, max, today].every(date => hyroxCivilDateSchema.safeParse(date).success)
  const selected = hyroxCivilDateSchema.safeParse(value).success ? value : ''
  const clamp = (date: string) => date < min ? min : date > end ? end : date
  const open = cursor !== null && !unavailable
  if (unavailable && cursor !== null) setCursor(null)
  const active = open ? clamp(cursor) : null
  useLayoutEffect(() => {
    current.current?.focus()
  }, [active])

  function close() {
    setCursor(null)
    ref.current?.focus()
  }

  const month = (active ?? today).slice(0, 7)
  const first = new Date(month + '-01')
  const last = new Date(first)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  function moveMonth(delta: number) {
    const target = new Date(first)
    target.setUTCMonth(first.getUTCMonth() + delta)
    setCursor(clamp(target.toISOString().slice(0, 10)))
  }

  return (
    <div className="clr-civil" onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
      <span className="clr-text-data-xs clr-text-data-xs--upper">{label}</span>
      <Button buttonRef={ref} disabled={unavailable} icon={<Calendar size={16} />}
        aria-label={label + (selected ? ', ' + dayLabel.format(new Date(selected)) : ', choose date')}
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => open ? close() : setCursor(clamp(selected || today))}>
        {selected ? dayLabel.format(new Date(selected)) : 'Choose date'}
      </Button>
      {active && <div id={id} role="group" aria-label="Calendar picker">
        <div className="clr-civil__nav">
          <Button size="sm" aria-label="Previous month" disabled={month <= min.slice(0, 7)}
            onClick={() => moveMonth(-1)}>Prev</Button>
          <strong aria-live="polite">{monthLabel.format(first)}</strong>
          <Button size="sm" aria-label="Next month" disabled={month >= end.slice(0, 7)}
            onClick={() => moveMonth(1)}>Next</Button>
        </div>
        <div className="clr-civil__days">
          {Array.from('MTWTFSS', (letter, i) =>
            <span className="clr-text-data-xs" key={i} aria-hidden="true">{letter}</span>)}
          {Array.from({ length: last.getUTCDate() }, (_, i) => {
            const date = month + '-' + String(i + 1).padStart(2, '0')
            const chosen = date === selected
            return <button key={date} type="button" aria-label={dayLabel.format(new Date(date))}
              style={i === 0 ? { gridColumnStart: (first.getUTCDay() + 6) % 7 + 1 } : undefined}
              aria-pressed={chosen} aria-current={date === today ? 'date' : undefined}
              disabled={date < min || date > end} tabIndex={date === active ? 0 : -1}
              ref={date === active ? current : undefined}
              onKeyDown={event => {
                const step = steps[event.key]
                if (!step) return
                event.preventDefault()
                const target = new Date(date)
                target.setUTCDate(target.getUTCDate() + step)
                const iso = target.toISOString()
                if (target.getUTCFullYear() >= 1 && target.getUTCFullYear() <= 9999) {
                  setCursor(clamp(iso.slice(0, 10)))
                }
              }}
              onClick={() => { onChange(date); close() }}>
              <ChamferedFrame cornerSize="sm" trace={false} role={chosen ? 'selection' : 'interaction'}
                style={{ padding: 0 }}>
                {chosen && <Check size={10} aria-hidden="true" />}{i + 1}
              </ChamferedFrame>
            </button>
          })}
        </div>
        <Button size="sm" onClick={close}>Cancel</Button>
      </div>}
    </div>
  )
}
