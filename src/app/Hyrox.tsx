import { useCallback, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'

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
  const previous = useRef(active)
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const frame = host.current
    const scroller = frame?.closest<HTMLElement>('.clr-scroll-region__scroller')
    if (!frame || !scroller) return
    // A shorter panel would clamp scrollTop during the switch. Reserve only
    // the visible space below the tabs, never a long panel's full height.
    const reserve = () => {
      const bounds = scroller.getBoundingClientRect()
      const top = frame.getBoundingClientRect().top
      const space = bounds.bottom - Math.max(top, bounds.top)
      frame.style.minHeight = scroller.scrollTop > 0 ? Math.max(0, space) + 'px' : ''
    }
    scroller.addEventListener('scroll', reserve)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reserve)
    observer?.observe(scroller)
    return () => {
      observer?.disconnect()
      scroller.removeEventListener('scroll', reserve)
    }
  }, [])
  useLayoutEffect(() => {
    if (previous.current === active) return
    previous.current = active
    // History can hide the previously focused panel, including a focused child.
    const target = document.getElementById(idBase + '-tab-' + active)
    const region = host.current?.closest('.clr-scroll-region__scroller')?.getBoundingClientRect()
    const tab = target?.getBoundingClientRect()
    // Native focus reveals an offscreen tab. Keep the region still when it is already visible.
    target?.focus({ preventScroll: !!region && !!tab && tab.top >= region.top && tab.bottom <= region.bottom })
  }, [active])

  const panels = [
    <Plan {...props} />,
    <Library {...props} />,
    <Progress {...props} />,
  ]
  return (
    <>
      <Lifecycle {...props} />
      <div ref={host} style={{ minWidth: 0 }}>
        <FolderTabCard
          aria-label="HYROX preparation"
          tabs={['Plan', 'Workouts', 'Progress']}
          active={active}
          onKeyDownCapture={event => {
            if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return
            // Default Tab focus can center a tall panel and push its header out of view.
            const panel = document.getElementById(idBase + '-panel-' + active)
            const scroller = host.current?.closest('.clr-scroll-region__scroller')
            if (panel && scroller && panel.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom) {
              event.preventDefault()
              panel.focus({ preventScroll: true })
            }
          }}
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
      </div>
    </>
  )
}

export function Hyrox({ page }: { page: keyof typeof headings }) {
  const { date, id } = useParams()
  const navigate = useNavigate()
  const fromHistory = useLocation().state?.fromHistory === true && page === 'day'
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
            label={overview ? 'Home' : fromHistory ? 'Back to History' : 'Back to HYROX'}
            icon={<ArrowLeft size={20} />}
            onClick={overview ? nav.home : fromHistory ? () => void navigate(-1) : () => nav.overview()}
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
