import { useRef, useState } from 'react'
import { Button } from '../../design-system/index'
import type { HyroxActivity } from '../../state/schemas'
import { Card } from '../../ui/card'
import type { DaySlotProps } from './DaySlots'
import { LiftDetails } from './LiftDetails'
import { modalities } from './outside-activity'
import { OutsideEditor } from './OutsideEditor'

function Summary({ row, edit }: { row: HyroxActivity, edit?: () => void }) {
  const { actual: { title, modality, observations: o }, planned } = row
  return <Card heading={title} meta={modalities[modality]}>
    <div className="hy-stack-tight">
      {planned && <span>Strength credit · {planned.date}</span>}
      {o.purpose && <span>{o.purpose}</span>}
      {o.elapsedSeconds && <span>{o.elapsedSeconds / 60} min</span>}
      {o.distance && <span>{o.distance} {o.distanceUnit}</span>}
      {o.paceSeconds && <span>{Math.floor(o.paceSeconds / 60)}:{String(o.paceSeconds % 60).padStart(2, '0')} / {o.paceUnit}</span>}
      {o.hr && <span>{o.hr} bpm</span>}
      {o.loads?.map((row, i) => <span key={i}>{row.exercise} · {row.load} {row.unit}</span>)}
      {o.movements?.map((m, i) => <span key={i}>
        {[m.exercise, m.sets && m.sets + (m.sets === 1 ? ' set' : ' sets'),
          m.load && [m.load, m.unit, m.basis === 'per hand' && m.basis].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
      </span>)}
      {o.note && <span>{o.note}</span>}
      {edit && modality === 'strength' && <Button aria-label={'Edit details for ' + title} onClick={edit}>Edit details</Button>}
    </div>
  </Card>
}

export function OutsideActivitySlot(props: DaySlotProps) {
  const { owner, day, today, activities, readOnly, openDay } = props
  const [editing, setEditing] = useState<HyroxActivity | 'new'>()
  const [saved, setSaved] = useState(false)
  const add = useRef<HTMLButtonElement>(null)
  const records = activities.filter(a => a.user_id === owner && !a.voided && a.actual.date === day &&
    (!a.track_id || a.planned?.source === 'outside'))

  function close(date?: string) {
    setEditing(undefined)
    if (date && date !== day) return openDay(date)
    if (editing === 'new') {
      add.current?.focus()
      setSaved(!!date)
    }
  }

  return <>
    {records.map(row => <Summary key={row.id} row={row} edit={readOnly ? undefined : () => setEditing(row)} />)}
    <span role="status" className="a11y-hidden">{saved && 'Activity recorded.'}</span>
    {!readOnly && <>
      <Button buttonRef={add} onClick={() => { setEditing('new'); setSaved(false) }}>Record outside activity</Button>
      {editing === 'new' ? <OutsideEditor {...props} close={close} /> : editing &&
        <LiftDetails key={editing.id} initial={editing} owner={owner} today={today}
          active={records.some(row => row.id === editing.id)} close={close} />}
    </>}
  </>
}
