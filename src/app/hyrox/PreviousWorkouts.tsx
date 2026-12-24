import { useState } from 'react'
import type { HyroxActivity } from '../../state/schemas'
import { CollapsibleSection } from '../../ui/collapsible-section'
import { ListFrame, ListRow } from '../../ui/composition'
import { trendDate } from '../../ui/hyrox/trend-series'
import { SET_EFFORT_CHOICES } from '../../ui/set-effort'
import { LiftDetails } from './LiftDetails'
import { RunDetails } from './RunDetails'
import { elapsed } from './progress-observations'

function summary({ observations: o }: HyroxActivity['actual']) {
  const sets = o.movements?.reduce((sum, m) => sum + (m.sets ?? 0), 0)
  const movement = o.movements?.find(m => m.load)
  const first = movement ?? o.loads?.[0]
  const count = (o.movements?.filter(m => m.load).length ?? 0) + (o.loads?.length ?? 0)
  return [
    o.distance && o.distance + ' ' + o.distanceUnit,
    o.cadenceSpm && o.cadenceSpm + ' spm',
    o.hr && o.hr + ' bpm',
    sets && (sets === 1 ? '1 set' : sets + ' sets'),
    first && first.load + ' ' + first.unit + (movement?.basis === 'per hand' ? ' per hand' : '') +
      (count > 1 ? ' +' + (count - 1) : ''),
    o.elapsedSeconds && elapsed(o.elapsedSeconds),
    o.paceSeconds && elapsed(o.paceSeconds) + ' / ' + o.paceUnit,
    SET_EFFORT_CHOICES.find(choice => choice.value === o.effort)?.label,
  ].filter(Boolean).join(' · ') || o.note || 'Add details'
}

interface Props {
  owner: string
  today: string
  activities: readonly HyroxActivity[]
}

export function PreviousWorkouts({ owner, today, activities }: Props) {
  const [expanded, setExpanded] = useState(false)
  // Freeze the revision opened by the athlete. Only the editor can accept
  // a newer head after conflict review. The list still follows readback.
  const [editing, setEditing] = useState<HyroxActivity>()
  const rows = activities.filter(row => row.user_id === owner &&
    (row.actual.modality === 'run' || row.actual.modality === 'strength'))
  const Details = editing?.actual.modality === 'run' ? RunDetails : LiftDetails

  return <>
    <CollapsibleSection label="Review or edit previous workouts" expanded={expanded} onExpandedChange={setExpanded}>
      {expanded && !rows.length && <p className="hy-note">No previous runs or strength workouts yet.</p>}
      {expanded && rows.length > 0 && <ListFrame>{rows.map(row => {
        const { title, date } = row.actual
        const facts = summary(row.actual)
        return <ListRow key={row.id} as="button" className="hx-session-row"
          aria-label={'Edit ' + title + ' on ' + trendDate(date) + ' · ' + facts}
          onClick={() => setEditing(row)}>
          <span className="hy-inline">
            <strong>{title}</strong>
            <time className="hy-note" dateTime={date}>{trendDate(date)}</time>
          </span>
          <span className="hy-review-small">{facts}</span>
        </ListRow>
      })}</ListFrame>}
    </CollapsibleSection>
    {editing && <Details key={editing.id} owner={owner} today={today} initial={editing}
      active={rows.some(row => row.id === editing.id)} close={() => setEditing(undefined)} />}
  </>
}
