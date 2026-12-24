import { useState } from 'react'
import type { HyroxActivity } from '../../state/schemas'
import { CollapsibleSection } from '../../ui/collapsible-section'
import { ListFrame, ListRow } from '../../ui/composition'
import { trendDate } from '../../ui/hyrox/trend-series'
import { LiftDetails } from './LiftDetails'
import { RunDetails } from './RunDetails'
import { previousSummary } from './merged-history'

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
        const facts = previousSummary(row.actual)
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
