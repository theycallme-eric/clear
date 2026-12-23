import { useCallback, useEffect } from 'react'
import { useParams } from 'react-router-dom'

import { ArrowLeft, Button, IconButton } from '../design-system/index'
import { useAuth } from '../state/auth-context'
import { createError, ErrorCode } from '../state/errors'
import { useQuery } from '../state/query'
import { hyroxCivilDateSchema } from '../state/schemas'
import { Card, CardActions } from '../ui/card'
import { FolderTabCard, TabPanel } from '../ui/folder-tabs'
import { ErrorView, LoadingView } from '../ui/view-state'
import '../ui/hyrox/FlexiblePlan.css'
import { Screen } from './Screen'
import { loadTrack } from './hyrox/access'
import { Day } from './hyrox/Day'
import { EditPlanFocus } from './hyrox/EditPlanFocus'
import { History } from './hyrox/History'
import { Library } from './hyrox/Library'
import { useTrackDate } from './hyrox/lifecycle-date'
import { Lifecycle } from './hyrox/Lifecycle'
import { tabs, useHyroxNavigation, type Workspace } from './hyrox/navigation'
import { Plan } from './hyrox/Plan'
import { Progress } from './hyrox/Progress'
import { Setup } from './hyrox/Setup'
import { Workout } from './hyrox/Workout'

const headings = {
  overview: 'HYROX',
  setup: 'Setup',
  day: 'Day',
  workout: 'Workout',
  unknown: 'HYROX',
}

const idBase = 'hyrox-connected'

function Overview(props: Workspace) {
  const active = tabs.indexOf(props.tab)
  // Browser history changes selection without TabBar activation.
  useEffect(() => {
    if (document.activeElement?.id.startsWith(idBase + '-tab-')) {
      document.getElementById(idBase + '-tab-' + active)?.focus()
    }
  }, [active])

  const panels = [
    <Plan {...props} />,
    <Library {...props} />,
    <div className="hy-stack"><Progress {...props} /><History {...props} /></div>,
  ]
  return (
    <>
      <Lifecycle {...props} />
      <FolderTabCard
        tabs={['Plan', 'Workouts', 'Progress']}
        active={active}
        onChange={index => {
          if (index !== active) props.overview({ tab: tabs[index] })
        }}
        idBase={idBase}
      >
        {panels.map((content, index) => (
          <TabPanel
            key={tabs[index]} idBase={idBase} index={index} active={active}
            data-date={props.date} data-view={props.view}
          >
            {content}
          </TabPanel>
        ))}
      </FolderTabCard>
    </>
  )
}

export function Hyrox({ page }: { page: keyof typeof headings }) {
  const { date, id } = useParams()
  const { user } = useAuth()
  const owner = user?.id ?? ''
  const missing = page === 'unknown' || (page === 'day' && !hyroxCivilDateSchema.safeParse(date).success)
  const { state, refetch } = useQuery(
    owner && !missing ? 'hyrox-track:' + owner : null,
    useCallback(() => loadTrack(owner), [owner]),
  )
  const track = state.status === 'ready' ? state.data : null
  const today = useTrackDate(track?.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  const nav = useHyroxNavigation(today, state.status === 'ready')
  const common = { ...nav, owner, today, reload: refetch }

  function content() {
    if (missing) {
      return (
        <Card heading="Page not found">
          <CardActions><Button onClick={() => nav.overview()}>Return to HYROX</Button></CardActions>
        </Card>
      )
    }
    if (state.status === 'loading') return <LoadingView label="Reading your HYROX plan" />
    if (state.status === 'error') {
      const restricted = state.error.code === ErrorCode.AUTH_UNAUTHORIZED
      return (
        <ErrorView
          title={restricted ? 'HYROX is unavailable for this account' : 'Your HYROX plan didn’t load'}
          error={createError(state.error.code)}
          actionLabel="Try again"
          onRetry={restricted ? undefined : refetch}
        />
      )
    }
    if (page === 'setup') return <Setup {...common} track={track} />
    if (!track) {
      return (
        <Card heading="Prepare for HYROX">
          <p>Start with your race date and a prepared training plan.</p>
          <CardActions><Button variant="primary" onClick={nav.openSetup}>Set up HYROX</Button></CardActions>
        </Card>
      )
    }
    if (page === 'day' && date) return <Day {...common} track={track} day={date} />
    if (page === 'workout' && id) return <Workout {...common} track={track} id={id} />
    return <Overview {...common} track={track} />
  }

  const overview = page === 'overview'
  return (
    <Screen
      title={headings[page]}
      header={{
        actions: (
          <IconButton
            label={overview ? 'Home' : 'Back to HYROX'}
            icon={<ArrowLeft size={20} />}
            onClick={overview ? nav.home : () => nav.overview()}
          />
        ),
      }}
    >
      <div className="hy-stack" key={owner}>
        {state.status === 'ready' && nav.repaired && (
          <Card heading="Link corrected">
            <p role="status">Invalid {nav.repaired}. Showing {nav.tab} for {nav.date} in {nav.view} view.</p>
          </Card>
        )}
        {page === 'day' && date && (state.status === 'loading' || track)
          ? <EditPlanFocus key={date}>{content()}</EditPlanFocus>
          : content()}
      </div>
    </Screen>
  )
}
