import { useSearchParams } from 'react-router-dom'
import { Button } from '../../design-system/index'
import { createError } from '../../state/errors'
import type { HyroxActivity } from '../../state/schemas'
import { Card } from '../../ui/card'
import { CollapsibleSection } from '../../ui/collapsible-section'
import { ListFrame, ListRow } from '../../ui/composition'
import { FOCUS_LABELS } from '../../ui/hyrox/flexible-plan-model'
import { ErrorView, LoadingView } from '../../ui/view-state'
import { derivedPace, draftOf } from './details'
import type { Workspace } from './navigation'
import { useActivities } from './useActivities'

function sessionName({ component: c }: NonNullable<HyroxActivity['planned']>) {
  if (c.title) return c.title
  if (c.kind === 'run') return 'Run · ' + c.purpose
  if (c.sessionKind === 'strength') return FOCUS_LABELS[c.focus] + ' · ' + c.variant
  return c.sessionKind === 'race' ? 'Race day' : 'HYROX practice'
}

function RecordRow({ row, openDay, openWorkout }: Pick<Workspace, 'openDay' | 'openWorkout'> & { row: HyroxActivity }) {
  const { actual, planned, voided } = row
  const d = draftOf(actual)
  const details = [
    d.purpose, d.distance && d.distance + ' ' + d.distanceUnit,
    d.elapsed && d.elapsed + ' sec', d.pace ? d.pace + ' / ' + d.paceUnit : derivedPace(d),
    d.hr && d.hr + ' bpm',
  ].filter(Boolean).join(' · ')
  const day = planned?.date ?? actual.date
  const recipe = planned?.source === 'planned' && planned.component.kind === 'workout'
    && planned.component.sessionKind === 'strength' && planned.contentId

  return (
    <ListRow>
      <div className="hy-stack-tight" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <p>{actual.title}{voided && ' · Undone'}</p>
        <p className="hy-review-small">Performed {actual.date} · {actual.modality}</p>
        {planned && <p className="hy-review-small">
          {voided ? 'Previously credited to' : 'Counts toward'} {sessionName(planned)} · {planned.date}
        </p>}
        {details && <p className="hy-review-small">{details}</p>}
        {d.loads.map((load, index) => <p key={index} className="hy-review-small">
          {load.exercise} · {load.load} {load.unit}
        </p>)}
        {actual.observations.movements?.map((movement, index) => <p key={index} className="hy-review-small">
          {[movement.exercise, movement.sets && movement.sets + (movement.sets === 1 ? ' set' : ' sets'),
            movement.load && [movement.load, movement.unit, movement.basis === 'per hand' && movement.basis]
              .filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
        </p>)}
        {d.note && <p className="hy-note">{d.note}</p>}
        {recipe && <Button size="sm" variant="quiet"
          onClick={() => openWorkout(recipe, { activity: row.id, back: 'progress' })}>
          View logged workout
        </Button>}
        <Button size="sm" variant="quiet" onClick={() => openDay(day)}>Open day {day}</Button>
      </div>
    </ListRow>
  )
}

function Records(props: Workspace) {
  const { state, refetch } = useActivities(props.owner)
  if (state.status === 'loading') return <LoadingView label="Reading workout history" />
  if (state.status === 'error') return <ErrorView title="History didn’t load"
    error={createError(state.error.code)} onRetry={refetch} actionLabel="Try again" />
  const rows = [...state.data].reverse().sort((a, b) => b.actual.date.localeCompare(a.actual.date))
  return (
    <Card heading="Recorded sessions">
      {!rows.length ? <p className="hy-note">Complete a session or log an outside activity to see it here.</p>
        : <ListFrame>{rows.map(row => <RecordRow key={row.id} row={row}
          openDay={props.openDay} openWorkout={props.openWorkout} />)}</ListFrame>}
    </Card>
  )
}

export function History(props: Workspace) {
  const [query] = useSearchParams()
  const expanded = query.get('history') === 'open'
  return (
    <CollapsibleSection label="Workout history" expanded={expanded}
      onExpandedChange={open => props.overview({ history: open ? 'open' : 'closed' })}>
      {expanded && <Records {...props} />}
    </CollapsibleSection>
  )
}
