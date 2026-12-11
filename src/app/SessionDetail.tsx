/**
 * Session Detail — `/history/:id` (HIST-01). One past workout, disclosed.
 *
 * IA.md §4: atmosphere `full`, guard protected, and three states rather than
 * four — a session always has content, so there is no empty. The error splits
 * two ways, because they are different facts with different recoveries:
 *
 *   · **Not found.** `session_as_performed` answers SQL NULL for a session that
 *     does not exist *and* for one RLS will not show this user, and the data
 *     layer reads both as `PERSISTENCE_NOT_FOUND`. Retrying cannot change that
 *     answer, so the action is the way back to History instead.
 *   · **The read failed.** Anything else — offline, a boundary parse — is worth
 *     asking again, so the action is a retry.
 *
 * **What this screen does not do is derive.** The reconstruction is read by
 * `useSessionDetailQuery` (`asPerformed`, the one question a record answers),
 * turned into words by `sessionDetail`, and turned into markup by the parts in
 * `src/ui/session-detail.tsx`. The screen arranges those three and nothing
 * else, so there is no fourth, per-screen idea of what a session contained.
 *
 * **Two actions, independent of each other (REQ-003).** Save as favorite is
 * Summary's own control, and Restart hands the session's stored prescription to
 * `/review` — rebuilt by `restartAcceptance`, with no generation call and no
 * favorite required. Neither reads the other's outcome: a failed save leaves
 * Restart exactly as it was, and restarting creates no favorite. A session
 * already running elsewhere is `ActiveSessionPrompt`'s question, asked above
 * this route before either action is reachable.
 */
import { useMemo, useState, type CSSProperties } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'

import {
  AlertCircle,
  ArrowLeft,
  Button,
  IconButton,
  Info,
  Play,
} from '../design-system/index'
import { ErrorCode, isErr, type AppError } from '../state/errors'
import { todayLocal } from '../state/favorites'
import { useSessionDetailQuery } from '../state/history-queries'
import { isPreparationSection, persistedPreparationReading } from '../state/preparation-guide'
import { reviewHandoff } from '../state/review-handoff'
import type { SessionReconstruction } from '../state/schemas'
import { sessionDetail, type SessionDetailView } from '../state/session-detail'
import {
  RESTART_FAILED_MESSAGE,
  restartAcceptance,
  restartEligibility,
  restartFailureMessage,
} from '../state/session-restart'
import { useProfileQuery } from '../state/user-queries'
import { useWorkoutClients } from '../state/workout-queries'
import { Card } from '../ui/card'
import { ActionRow, MetricFrame, MetricGrid, PhoneFooter, SummaryFacts, type SummaryFactReading } from '../ui/composition'
import { EquipmentSummary } from '../ui/equipment-summary'
import { HeadingSection } from '../ui/Heading'
import { MoodReading } from '../ui/mood'
import { PreparationGuide } from '../ui/preparation-guide'
import { useWorkoutExperiencePresentation } from '../ui/workout-experience-presentation'
import { SessionProvenance, SessionSectionCard } from '../ui/session-detail'
import { ErrorView, LoadingView } from '../ui/view-state'
import { FavoriteToggle } from './FavoriteToggle'
import { REVIEW_PATH } from './ReviewRoute'
import { Screen } from './Screen'

/** Document title and route announcement; the h1 is the workout's own title. */
export const SESSION_DETAIL_TITLE = 'Workout'

export const SESSION_DETAIL_BACK_LABEL = 'Back'
export const SESSION_DETAIL_LOADING_LABEL = 'Reading workout'
export const SESSION_DETAIL_NOT_FOUND_TITLE = 'Workout not found'
export const SESSION_DETAIL_NOT_FOUND_ACTION = 'Open history'
export const SESSION_DETAIL_ERROR_TITLE = 'Workout didn’t load'

/** The overview card's heading, inside it. */
export const SESSION_DETAIL_OVERVIEW_LABEL = 'Overview'
export const SESSION_DETAIL_FACTS_LABEL = 'Workout facts'
export const SESSION_DETAIL_MOOD_LABEL = 'Mood'
export const SESSION_DETAIL_NOTES_LABEL = 'Notes'
export const SESSION_DETAIL_NO_NOTES = 'No notes'
export const SESSION_DETAIL_SECTIONS_LABEL = 'Sections'
export const SESSION_DETAIL_RESTART_LABEL = 'Restart'

const HISTORY_PATH = '/history'

const LABEL_STYLE: CSSProperties = {
  fontFamily: 'var(--font-data)',
  fontSize: 'var(--label-xs-size)',
  letterSpacing: 'var(--tracking-data)',
  textTransform: 'uppercase',
  color: 'var(--text-card-label)',
  margin: 0,
}

const VALUE_STYLE: CSSProperties = {
  fontFamily: 'var(--font-data)',
  fontSize: 'var(--label-sm-size)',
  letterSpacing: 'var(--tracking-data)',
  color: 'var(--text-card-body)',
  marginInlineStart: 0,
}

const BODY_STYLE: CSSProperties = {
  fontFamily: 'var(--font-body)',
  fontSize: 'var(--body-sm-size)',
  color: 'var(--text-card-body)',
  margin: 0,
  whiteSpace: 'pre-wrap',
}

const STACK_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-300)',
}

export function SessionDetail() {
  const navigate = useNavigate()
  const location = useLocation()
  const { id } = useParams()
  const query = useSessionDetailQuery(id ?? null)

  // V4 TASK-018: the athlete's unit for a legacy single load — the same unit
  // Review and `/workout` read that saved number in. The route guard has
  // already read the profile, so this is the cached answer, not a new read.
  const profile = useProfileQuery()
  const weightUnit = profile.state.status === 'ready' ? (profile.state.data?.weight_unit ?? null) : null

  const payload = query.state.status === 'ready' ? query.state.data : null
  const view = useMemo(
    () => (payload === null ? null : sessionDetail(payload, { weightUnit })),
    [payload, weightUnit],
  )

  // Back is back when there is somewhere to go back to (History, or Home's
  // recents). A detail opened by URL has no in-app past, so it falls to History.
  const goBack = () => {
    if (location.key === 'default') void navigate(HISTORY_PATH)
    else void navigate(-1)
  }

  return (
    <>
      <Screen
        title={SESSION_DETAIL_TITLE}
        heading={view?.title}
        header={{
          actions: (
            <IconButton
              label={SESSION_DETAIL_BACK_LABEL}
              icon={<ArrowLeft size={20} />}
              onClick={goBack}
            />
          ),
        }}
        pinnedFoot={
          query.state.status === 'error' ? (
            <SessionDetailErrorAction
              error={query.state.error}
              onRetry={query.refetch}
              onOpenHistory={() => void navigate(HISTORY_PATH)}
            />
          ) : payload !== null ? (
            <SessionActions record={payload} />
          ) : null
        }
      >
        {query.state.status === 'loading' ? (
          <LoadingView label={SESSION_DETAIL_LOADING_LABEL} />
        ) : query.state.status === 'error' ? (
          <SessionDetailError
            error={query.state.error}
          />
        ) : (
          payload !== null &&
          view !== null && <SessionDetailBody view={view} record={payload} onRetry={query.refetch} />
        )}
      </Screen>
    </>
  )
}

function SessionDetailError({
  error,
}: {
  error: AppError
}) {
  return error.code === ErrorCode.PERSISTENCE_NOT_FOUND ? (
    <ErrorView
      error={error}
      title={SESSION_DETAIL_NOT_FOUND_TITLE}
    />
  ) : (
    <ErrorView error={error} title={SESSION_DETAIL_ERROR_TITLE} />
  )
}

function SessionDetailErrorAction({
  error,
  onRetry,
  onOpenHistory,
}: {
  error: AppError
  onRetry: () => void
  onOpenHistory: () => void
}) {
  const notFound = error.code === ErrorCode.PERSISTENCE_NOT_FOUND
  return (
    <PhoneFooter>
      <ActionRow>
        <Button variant="primary" onClick={notFound ? onOpenHistory : onRetry}>
          {notFound ? SESSION_DETAIL_NOT_FOUND_ACTION : 'Retry'}
        </Button>
      </ActionRow>
    </PhoneFooter>
  )
}

/**
 * The populated record: what it was, where the answer came from, and each
 * section. One overview card holds the facts, the provenance and the debrief;
 * each section is a card of its own. Nothing but the title sits on the
 * atmosphere, and no card holds another.
 */
function SessionDetailBody({
  view,
  record,
  onRetry,
}: {
  view: SessionDetailView
  /** The reconstruction the view was read from, section for section. */
  record: SessionReconstruction
  /** Reads the record again (a malformed preparation row's retry). */
  onRetry: () => void
}) {
  const presentation = useWorkoutExperiencePresentation()
  // TASK-004 (AC-C14-01, R20), carried by A3 TASK-103 with the F1 detail
  // tests: the readings the record shares with the plan first, in Review's
  // Overview order, then the record's own date and status. A3 TASK-118: each
  // carries its kind, so Round 7's `SummaryFacts` gives it Review's glyph,
  // place and term visibility (C14) over the record's own value (AC-R004-03).
  const facts: readonly SummaryFactReading[] = [
    // A session nobody timed has no duration, and no term for one.
    ...(view.duration === null ? [] : [{ kind: 'duration', term: 'Duration', value: view.duration } as const]),
    { kind: 'focus', term: 'Focus', value: view.focus },
    // V4 TASK-007: no Intensity reading where it had no applied effect.
    ...(view.intensity === null ? [] : [{ kind: 'intensity', term: 'Intensity', value: String(view.intensity) } as const]),
    { kind: 'date', term: 'Date', value: view.day },
    { kind: 'status', term: 'Status', value: view.stateLabel },
  ]

  return (
    <div className="clr-stack">
      <Card heading={SESSION_DETAIL_OVERVIEW_LABEL}>
        {/* Inside the card `MetricFrame` is a bare readout, so the card is the
            only frame around the facts. */}
        {presentation ? <SummaryFacts aria-label={SESSION_DETAIL_FACTS_LABEL} facts={facts} /> : <MetricGrid as="dl" aria-label={SESSION_DETAIL_FACTS_LABEL} style={{ margin: 0 }}>
          {facts.map(({ term, value }) => (
            <MetricFrame key={term}>
              <dt style={LABEL_STYLE}>{term}</dt>
              <dd style={VALUE_STYLE}>{value}</dd>
            </MetricFrame>
          ))}
        </MetricGrid>}
        {/* A3 TASK-118 (TASK-004: C13, C14, AC-R004-02): the Overview's
            Required equipment group, Round 7's `EquipmentSummary`, from the
            record's own rows — each row's saved `equipment_used`, once each,
            bodyweight excluded, so `None — bodyweight only` is said only of a
            record whose rows name no equipment. The sections below keep each
            movement's own equipment. */}
        <EquipmentSummary equipment={view.equipment} />
        <SessionProvenance provenance={view.provenance} />

        {/* The debrief's two answers are ruled sub-groups one level down,
            never a second frame. */}
        <HeadingSection>
          <Card heading={SESSION_DETAIL_MOOD_LABEL}>
            <MoodReading step={view.mood} />
          </Card>
        </HeadingSection>
        <HeadingSection>
          <Card heading={SESSION_DETAIL_NOTES_LABEL}>
            {/* An unwritten note is said, not left blank: an empty panel reads
                as a note that failed to load. */}
            <p style={view.notes === null ? LABEL_STYLE : BODY_STYLE}>
              {view.notes ?? SESSION_DETAIL_NO_NOTES}
            </p>
          </Card>
        </HeadingSection>
      </Card>

      <section aria-label={SESSION_DETAIL_SECTIONS_LABEL} className="clr-stack">
        {view.sections.map((section, index) => {
          // A3 TASK-109 (TASK-022, TASK-034): a Warm-up or Cooldown is
          // Round 7's concise guide, read from the record's own active rows
          // (a swap reads in place) — never the gallery's sample. A malformed
          // row is the guide's error with its retry, never a guessed guide.
          // `sessionDetail` keeps the record's section order.
          const entry = record.sections[index]
          return isPreparationSection(section.type) && entry !== undefined ? (
            <PreparationGuide key={section.id} reading={persistedPreparationReading(entry, section.type)} type={section.type} onRetry={onRetry} />
          ) : (
            <SessionSectionCard key={section.id} section={section} />
          )
        })}
      </section>
    </div>
  )
}

const NOTICE_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-200)',
  margin: 0,
}

/**
 * Restart and Save as favorite, side by side and unaware of each other.
 *
 * Restart reads the session's *intended at start* reconstruction when tapped —
 * the prescription as it stood before anything was logged, which is also what a
 * favorite saves — and hands it to Review. A rebuild that fails is reported
 * here and the user stays here; nothing was written, so the original session
 * is exactly as it was. Eligibility is decided from the record already on
 * screen, so an unavailable Restart is explained before anyone taps it.
 *
 * The favorite is offered for a completed session only: saving one counts it
 * as the favorite's first completion, which an abandoned session is not.
 */
function SessionActions({ record }: { record: SessionReconstruction }) {
  const navigate = useNavigate()
  const { sessions } = useWorkoutClients()
  const eligibility = restartEligibility(record)
  const sessionId = record.session.id

  const [restarting, setRestarting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function restart() {
    setRestarting(true)
    setFailure(null)

    const intended = await sessions.asIntendedAtStart(sessionId)
    if (isErr(intended)) {
      setRestarting(false)
      setFailure(RESTART_FAILED_MESSAGE)
      return
    }

    const acceptance = restartAcceptance(intended.value, todayLocal())
    if (isErr(acceptance)) {
      setRestarting(false)
      setFailure(restartFailureMessage(acceptance.error))
      return
    }

    // No favorite id: a restart belongs to no favorite, so Review's Start
    // writes a plain session and no attempt row.
    await navigate(REVIEW_PATH, { state: reviewHandoff(acceptance.value) })
  }

  return (
    <PhoneFooter>
      <div style={STACK_STYLE}>
        {failure !== null && (
          <p role="alert" style={{ ...NOTICE_STYLE, color: 'var(--text-negative)' }}>
            <span aria-hidden="true" style={{ display: 'flex' }}>
              <AlertCircle size={16} />
            </span>
            {failure}
          </p>
        )}
        {!eligibility.available && (
          <p style={NOTICE_STYLE}>
            <span aria-hidden="true" style={{ display: 'flex' }}>
              <Info size={16} />
            </span>
            {eligibility.message}
          </p>
        )}
        {(eligibility.available || record.state === 'completed') && (
          <ActionRow>
            {eligibility.available && (
              <Button
                variant="primary"
                icon={<Play size={20} />}
                loading={restarting}
                onClick={() => void restart()}
              >
                {SESSION_DETAIL_RESTART_LABEL}
              </Button>
            )}
            {record.state === 'completed' && (
              <FavoriteToggle sessionId={sessionId} compact />
            )}
          </ActionRow>
        )}
      </div>
    </PhoneFooter>
  )
}
