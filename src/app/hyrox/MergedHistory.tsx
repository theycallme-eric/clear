import { useNavigate } from 'react-router-dom'
import { formatDay } from '../../state/history'
import { sessionDetailPath } from '../../state/home'
import type { HyroxActivity } from '../../state/schemas'
import { ListFrame, ListRow } from '../../ui/composition'
import { WorkoutListItem, type WorkoutListItemProps } from '../../ui/history-list'
import { LoadingView, ErrorView } from '../../ui/view-state'
import { LiftDetails } from './LiftDetails'
import { previousSummary, type MergedEntry } from './merged-history'
import { RunDetails } from './RunDetails'
import { useActivities } from './useActivities'

export function MergedHistory({ entries, label, openingId, onOpen, edit }: {
  entries: readonly MergedEntry[]
  label: string
  openingId: string | null
  onOpen: WorkoutListItemProps['onOpen']
  edit: (row: HyroxActivity) => void
}) {
  const navigate = useNavigate()
  return <ListFrame as="ul" aria-label={label} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
    {entries.map(entry => {
      if (entry.kind !== 'hyrox') return <WorkoutListItem key={entry.key} as="li" entry={entry}
        sourceLabel="CLEAR" to={entry.kind === 'session' ? sessionDetailPath(entry.id) : undefined}
        onOpen={onOpen} opening={entry.kind === 'session' && openingId === entry.id} />
      const { row, day } = entry
      const { actual, planned } = row
      const editable = !planned && (actual.modality === 'run' || actual.modality === 'strength')
      const summary = previousSummary(actual, editable ? 'Add details' : 'Completed')
      return <ListRow key={entry.key} as="li" style={{ padding: 0 }}>
        <button type="button" className="hx-session-row" style={{ overflowWrap: 'anywhere' }}
          onClick={() => editable ? edit(row) :
            void navigate('/hyrox/day/' + (planned?.date ?? day), { state: { fromHistory: true } })}>
          <span className="hy-inline clr-text-data-xs"><time dateTime={day}>{formatDay(day)}</time><span>HYROX</span></span>
          <strong>{actual.title}</strong>
          <span className="hy-review-small">{summary}</span>
        </button>
      </ListRow>
    })}
  </ListFrame>
}

// The existing correction path requires an authenticated activity cache for
// revision readback. Mount it only during an edit, independent of list reloads.
export function HistoryEditor({ owner, today, row, close }: {
  owner: string, today: string, row: HyroxActivity, close: () => void
}) {
  const { state, refetch } = useActivities(owner)
  if (state.status === 'loading') return <LoadingView label="Reading workout details" />
  if (state.status === 'error') return <ErrorView title="Workout didn’t load" error={state.error} onRetry={refetch} />
  const Details = row.actual.modality === 'run' ? RunDetails : LiftDetails
  return <Details owner={owner} today={today} initial={row} close={close}
    active={state.data.some(item => item.id === row.id && !item.voided)} />
}
