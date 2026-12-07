/**
 * Workout — `/workout` (EXE-01). The focus mode.
 *
 * IA.md §4: atmosphere `full`, guard protected + active session, and
 * exactly two exits — completion and abandonment. This file is the shell that
 * enforces that, and it is worth being precise about what "focus mode" means
 * here, because the requirement is emphatic that it is not a trap on the user:
 *
 *   · **In-app navigation is blocked.** A router navigation away from
 *     `/workout` — a link, a redirect, or the browser's own Back — is
 *     intercepted by `useBlocker` and turned into the abandon confirm. Nothing
 *     leaves this route without the session ending first, so the session can
 *     never be stranded half-performed by a stray tap.
 *   · **Leaving the app is not.** No `beforeunload`, no "are you sure" on
 *     close, nothing that argues with the platform. Closing the tab or
 *     backgrounding the phone persists what there is to persist — the rows are
 *     already written, and `usePersistedSection` keeps the open section — and
 *     the session surfaces on Home for resumption (HOME-01).
 *   · **Another route with a session running asks rather than strands.**
 *     A deep link never reaches this file, so the answer lives above it:
 *     `ResumableSession` is Home's card, and `ActiveSessionPrompt` is the
 *     modal `AppChrome` mounts for everywhere else.
 *
 * The other thing the shell owns is **block completion**, and it owns it by
 * mounting `BlockCompletionProvider` around every renderer: one
 * `block_results` write, for EMOM, AMRAP, For Time and the ladders alike
 * (EXE-01, read by OVR-03). The renderers (EXE-02…EXE-04c) reach it through
 * `useBlockCompletion` and report only the fields their structure observed;
 * which renderer performs which structure is `BLOCK_RENDERERS`, and none of
 * them touches the write.
 *
 * And it owns **when** a block is complete (REQ-013): the footer's one forward
 * action — Next section, or Finish workout on the last — saves every block in
 * the open section with what it observed, then continues. Missing counts are
 * saved as nothing rather than refused; no effort is asked. A failed save keeps
 * the athlete on the section with everything they entered and offers the
 * retry, which writes only what is still unsaved. Previous and the jump list
 * save nothing, so a section passed over is never marked complete, and none of
 * it touches the session clock.
 *
 * The four states (CORE-04): loading is the session hydrating, error is a
 * lifecycle or persistence failure — shown as a blocking dialog, because a
 * workout that silently failed to record is the defect this screen exists to
 * prevent — populated is the shell, and empty is n/a: a session with no
 * sections is a validation failure, not an empty state.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useBlocker, useNavigate } from 'react-router-dom'

import { useAuth } from '../state/auth-context'
import { useSectionCompletion } from '../state/block-completion'
import { useFlushSetLogs } from '../state/set-logging'
import { BlockCompletionProvider } from '../state/block-completion-provider'
import { conditioningHistoryQueryKey } from '../state/conditioning-queries'
import { trainingContextsQueryKey } from '../state/training-context-queries'
import { PreparationClockProvider } from '../state/preparation-clock-provider'
import { isPreparationSection, persistedPreparationReading } from '../state/preparation-guide'
import { RestTimerProvider } from '../state/rest-provider'
import { historyQueryPrefix } from '../state/history-queries'
import { useQueryClient } from '../state/query'
import { completedSessionQueryKey, streakQueryKey } from '../state/summary-queries'
import { SetLoggingProvider } from '../state/set-logging-provider'
import { useProfileQuery } from '../state/user-queries'
import type { AppError } from '../state/errors'
import { isErr } from '../state/errors'
import type { SessionSnapshot } from '../state/schemas'
import {
  clampSectionIndex,
  sessionProgress,
  startingSectionIndex,
  type SectionProgress,
  type SessionProgress,
} from '../state/workout-progress'
import { elapsedMinutes, useElapsedSeconds } from '../state/workout-clock'
import {
  defaultShellStorage,
  restoredPassedSections,
  restoredSectionIndex,
  usePersistedSection,
  type ShellStorage,
} from '../state/workout-persistence'
import {
  isActiveSession,
  useActiveSessionQuery,
  useWorkoutClients,
} from '../state/workout-queries'
import { BlockSlot } from '../ui/block-renderers'
import { ErrorDialog } from '../ui/blocking-dialog'
import { FittedScrollRegion } from '../ui/fitted-scroll-region'
import { PhoneFooter } from '../ui/composition'
import { PreparationGuide } from '../ui/preparation-guide'
import { useWorkoutExperiencePresentation } from '../ui/workout-experience-presentation'
import { SectionLabelContext } from '../ui/section-label-context'
import { SetLoggingSheetHost, SetLoggingSheetOverlay } from '../ui/set-logging-sheet'
import { useSetLoggingSheetOpen } from '../ui/set-logging-sheet-context'
import { SetSyncNotice } from '../ui/set-sync-notice'
import { ErrorView, LoadingView } from '../ui/view-state'
import {
  AbandonConfirmDialog,
  GlobalTimer,
  RestTimerBar,
  SectionHeader,
  WorkoutMenu,
  WorkoutNavigation,
} from '../ui/workout-chrome'
import { AUTHENTICATED_HOME } from './guards'
import { Screen } from './Screen'
import { SUMMARY_ROUTE } from './Summary'

/**
 * Where completion lands: SUM-01's debrief (IA.md §4, "out to Summary"). The
 * session is published as ended before the shell leaves, so `/summary` reads
 * the completed row it is about, and its Done is what returns the user Home.
 */
export const COMPLETION_ROUTE = SUMMARY_ROUTE

/** Where abandoning lands: Home, where the session's remains are resumable. */
export const ABANDON_ROUTE = AUTHENTICATED_HOME

const SCREEN_TITLE = 'Workout'

// ─────────────────────────────────────────────────────────────────────────────
// Route
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The state-dependent half of this route's guard (IA.md §1). Auth is the
 * route's `Protected`; whether there is a session to render is a fact about
 * the rows, and landing here without one redirects Home rather than rendering
 * an empty shell.
 */
export function Workout({ storage }: { storage?: ShellStorage | null }) {
  const query = useActiveSessionQuery()
  const navigate = useNavigate()

  const snapshot = query.state.status === 'ready' ? query.state.data : null
  const active = isActiveSession(snapshot)

  // Set when the shell itself ended the session. Its exit then chooses the
  // destination — Summary on completion — and the guard below must not race
  // it Home the moment the published session stops being active.
  const ended = useRef(false)
  const { publish } = query
  const endSession = useCallback(
    (next: SessionSnapshot | null) => {
      ended.current = true
      publish(next)
    },
    [publish],
  )

  // A redirect is an effect, not a render: `<Navigate>` here would compete
  // with the blocker below, which is mounted by the shell one render later.
  useEffect(() => {
    if (query.state.status === 'ready' && !active && !ended.current) {
      void navigate(AUTHENTICATED_HOME, { replace: true })
    }
  }, [active, navigate, query.state.status])

  switch (query.state.status) {
    case 'loading':
      return (
        <Screen title={SCREEN_TITLE}>
          <LoadingView label="Loading session" />
        </Screen>
      )
    case 'error':
      return (
        <Screen title={SCREEN_TITLE}>
          <ErrorView
            error={query.state.error}
            title="Your session didn’t load"
            actionLabel="Try again"
            onRetry={query.refetch}
          />
        </Screen>
      )
    case 'ready':
      if (snapshot === null || !active) {
        // The redirect above is in flight. Rendering the shell for one frame
        // would start a timer for a session that is not running.
        return (
          <Screen title={SCREEN_TITLE}>
            <LoadingView label="Returning home" />
          </Screen>
        )
      }
      return (
        <WorkoutShell
          key={snapshot.session.id}
          snapshot={snapshot}
          onSessionEnded={endSession}
          storage={storage}
        />
      )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shell
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The opened section's first card: the first card frame drawn after the
 * navigator, never one inside it or above it (the sync notice), and never a
 * clock's own timer card beside a block (a timer is not the section's work).
 */
function firstCardAfter(navigator: HTMLElement): HTMLElement | null {
  const scope = navigator.parentElement
  if (scope === null) return null
  for (const card of scope.querySelectorAll<HTMLElement>('.clr-card__body')) {
    if (navigator.contains(card)) continue
    if (card.matches('.clr-chamfer--timer, .clr-chamfer--timer-low')) continue
    if (navigator.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) return card
  }
  return null
}

interface WorkoutShellProps {
  snapshot: SessionSnapshot
  /** Publishes the session's end so every other screen agrees immediately. */
  onSessionEnded: (snapshot: SessionSnapshot | null) => void
  storage?: ShellStorage | null
}

function WorkoutShell({
  snapshot,
  onSessionEnded,
  storage,
}: WorkoutShellProps) {
  const presentation = useWorkoutExperiencePresentation()
  const { sessions } = useWorkoutClients()
  const { user } = useAuth()
  const cache = useQueryClient()
  const navigate = useNavigate()

  const [recordedBlocks, setRecordedBlocks] = useState<ReadonlySet<string>>(() => new Set())
  const rememberBlock = useCallback((blockId: string) => {
    setRecordedBlocks((current) => current.has(blockId) ? current : new Set([...current, blockId]))
  }, [])
  const sessionId = snapshot.session.id
  const shellStorage = storage === undefined ? defaultShellStorage() : storage
  // V4 TASK-016: a saved Warm-up or Cooldown guide writes nothing, so moving
  // on from it is what says it was passed. It never advances on its own.
  // V4 TASK-017 (JOURNEY-010): kept in the shell record beside the open
  // section, so a reload reads the same progress it showed before; otherwise a
  // guide reads passed once the work after it has started.
  const [passedGuides, setPassedGuides] = useState<ReadonlySet<string>>(
    () => restoredPassedSections(shellStorage, sessionId),
  )
  const passGuide = useCallback((sectionId: string) => {
    setPassedGuides((current) => current.has(sectionId) ? current : new Set([...current, sectionId]))
  }, [])
  const progress = useMemo(
    () => sessionProgress(snapshot, recordedBlocks, passedGuides),
    [snapshot, recordedBlocks, passedGuides],
  )

  // Where to start: the section the shell had open when the tab was closed,
  // and otherwise the first one the rows say is unfinished. The restored value
  // is read once — it is where the user *was*, not a second source of truth.
  const [restored] = useState(() => restoredSectionIndex(shellStorage, sessionId))
  const section = usePersistedSection(
    sessionId,
    clampSectionIndex(restored ?? startingSectionIndex(progress), progress),
    shellStorage,
    undefined,
    passedGuides,
  )
  const index = clampSectionIndex(section.index, progress)
  const current: SectionProgress | undefined = progress.sections[index]
  // The same section as the session holds it: `sessionProgress` keeps order.
  const preparation = snapshot.sections[index]

  // Focus follows a move the athlete made — Previous, Next or a jump — to the
  // section it opened. A restored section on mount is left to the route's own
  // focus, which the shell does not second-guess. Neither path touches the
  // session clock, which reads `started_at` and nothing else.
  //
  // A3 TASK-108 (TASK-027: C54): the compact navigator draws no heading of its
  // own, so every move lands on the opened section's first card — something
  // the athlete can see — as a focus target for that one move only. It falls
  // back to the section's heading when the section draws no card.
  const header = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const focusSectionHeader = useCallback(() => {
    const frame = header.current
    if (frame === null) return
    const card = firstCardAfter(frame)
    if (card !== null) {
      if (!card.hasAttribute('tabindex')) {
        card.setAttribute('tabindex', '-1')
        // A focus target for this one move, not a tab stop or a click target afterwards.
        card.addEventListener('blur', () => card.removeAttribute('tabindex'), { once: true })
      }
      card.focus()
      return
    }
    const heading = frame.querySelector('h2, h3, h4, h5, h6') ?? frame.parentElement?.querySelector('[data-movement-group-header] h2, [data-movement-group-header] h3')
    if (heading instanceof HTMLElement) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
      heading.focus()
    }
  }, [])
  const { setIndex } = section
  const goTo = useCallback(
    (next: number) => {
      moved.current = next !== index
      setIndex(next)
      // Reselecting the open section closes its jump list too, but does not
      // change `index`: restore focus before its selected chip becomes inert.
      if (next === index) focusSectionHeader()
    },
    [index, setIndex, focusSectionHeader],
  )
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    focusSectionHeader()
  }, [index, focusSectionHeader])

  const seconds = useElapsedSeconds(snapshot.session.started_at)

  const [askedToExit, setAskedToExit] = useState(false)
  const [failure, setFailure] = useState<AppError | null>(null)
  const [ending, setEnding] = useState(false)
  const [advancing, setAdvancing] = useState(false)

  /** Every block in the session, which is what a completion names. */
  const blocks = useMemo(
    () => progress.sections.flatMap((entry) => entry.blocks),
    [progress.sections],
  )

  /**
   * Every active prescription in the session, which is what a logged set is
   * attributed to. Taken from the same derivation as the blocks, so a set can
   * only be written against an exercise the user is actually performing.
   */
  const exercises = useMemo(() => blocks.flatMap((block) => block.exercises), [blocks])

  // The unit every set this session writes is stamped with. `weight_unit` is
  // NOT NULL on the row and is the profile's *at write time*; with no profile
  // in hand there is nothing to stamp, and the provider refuses the set rather
  // than guessing between kilograms and pounds.
  const profile = useProfileQuery()
  const weightUnit =
    profile.state.status === 'ready' ? (profile.state.data?.weight_unit ?? null) : null

  // Set synchronously, because the blocker is consulted during the navigation
  // this handler starts — a state flag would still be false when it is read.
  const leaving = useRef(false)

  // The focus-mode trap. Browser Back arrives here as a POP the blocker sees
  // exactly like a link click, which is why the confirm is the same confirm.
  const blocker = useBlocker(
    useCallback(
      ({
        currentLocation,
        nextLocation,
      }: {
        currentLocation: { pathname: string }
        nextLocation: { pathname: string }
      }) => !leaving.current && currentLocation.pathname !== nextLocation.pathname,
      [],
    ),
  )

  /**
   * The confirm is open for two reasons and they are asked the same way: the
   * header menu's Abandon item, and a navigation the blocker is holding — a
   * link, a redirect, or browser Back. The second is derived rather than
   * copied into state by an effect, so a blocked navigation and the dialog it
   * raises can never disagree about whether there is a question outstanding.
   */
  const blocked = blocker.state === 'blocked'
  const exiting = blocked || askedToExit

  /** Leaves the route for real: the one place `leaving` is lifted. */
  const depart = useCallback(
    (to: string) => {
      leaving.current = true
      section.forget()
      if (blocker.state === 'blocked') {
        blocker.proceed()
        return
      }
      void navigate(to, { replace: true })
    },
    [blocker, navigate, section],
  )

  const cancelExit = useCallback(() => {
    setAskedToExit(false)
    if (blocker.state === 'blocked') blocker.reset()
  }, [blocker])

  const confirmAbandon = useCallback(async () => {
    setEnding(true)
    const result = await sessions.abandon(sessionId)
    setEnding(false)

    if (isErr(result)) {
      // The session is still running and still the user's. Nothing is
      // discarded on a failed abandon, and the confirm stays available.
      setAskedToExit(false)
      if (blocker.state === 'blocked') blocker.reset()
      setFailure(result.error)
      return
    }

    // Abandoned is a state, not a delete: the structure, the logs and the
    // lineage remain, which is what HOME-01 resumption reads.
    onSessionEnded(null)
    setAskedToExit(false)
    depart(ABANDON_ROUTE)
  }, [blocker, depart, onSessionEnded, sessionId, sessions])

  const finish = useCallback(async () => {
    setEnding(true)
    // The elapsed time this screen measured, in whole minutes. The database
    // would measure it from `started_at` itself; the shell knows what the user
    // actually watched, so it says so.
    const result = await sessions.complete(sessionId, elapsedMinutes(seconds))
    setEnding(false)

    if (isErr(result)) {
      setFailure(result.error)
      return
    }

    // Everything a completion changes the answer to was cached before it —
    // Home read the streak and the recents on the way here — so it is read
    // again: the debrief is about this session, and its streak counts it.
    if (user !== null) {
      cache.invalidate(completedSessionQueryKey(user.id))
      cache.invalidate(streakQueryKey(user.id))
      cache.invalidate(historyQueryPrefix(user.id))
      // The blocks just scored are the next repeat's previous attempt, and
      // the density read generation takes next.
      cache.invalidate(conditioningHistoryQueryKey(user.id))
      // V4 TASK-014: the completion refreshed the prepared records in its own
      // saving call (TASK-012); the next Review reads them afresh. This
      // session's accepted targets are its own rows and are not re-read.
      cache.invalidate(trainingContextsQueryKey(user.id))
    }
    onSessionEnded(null)
    depart(COMPLETION_ROUTE)
  }, [cache, depart, onSessionEnded, seconds, sessionId, sessions, user])

  const canGoBack = index > 0
  const canGoForward = index < progress.total - 1

  return (
    // No swap path is mounted here (U37): a session in progress is not revised
    // from this screen, so no renderer below can offer or invoke one. Swapping
    // is Review's, before the session is written.
    //
    // The one completion path, mounted around every renderer and the footer's
    // forward action: the `block_results` write belongs to it, for every
    // structure type, and to no renderer inside it.
    <BlockCompletionProvider sessionId={sessionId} blocks={blocks} onRecorded={rememberBlock}>
      {/*
        The other write execution produces, on the same terms: one path, one
        row per set, written at log time, and the same error surface. A
        renderer reaches it through `useSetLogging` and never sees the client.
      */}
      <SetLoggingProvider
        sessionId={sessionId}
        exercises={exercises}
        weightUnit={weightUnit}
        onFailure={setFailure}
        storage={storage}
        // REQ-013: saved sets are corrected or cleared here, during the
        // workout they were performed in, and nowhere after it.
        corrections
      >
        {/*
          EXE-05: the session's one rest. Inside the set path because a
          logged set is what starts it, and at the shell rather than in a
          renderer so a second set — or a set in another section — replaces
          the rest instead of drawing a second bar beside it. Nothing here
          persists: a reload loses the countdown and nothing the session
          recorded.
        */}
        <RestTimerProvider>
          {/*
            A3 TASK-109 (TASK-022): every preparation clock of the session,
            held once here so leaving a Warm-up and coming back finds its
            clock as it was. Nothing in it persists or writes.
          */}
          <PreparationClockProvider>
          <SetLoggingSheetHost>
          <Screen
            title={SCREEN_TITLE}
            header={{
              className: 'clr-workout-header',
              meta: <GlobalTimer seconds={seconds} />,
              // REQ-019: Abandon sits in the framed top menu and asks the
              // same confirm it always did.
              actions: <WorkoutMenu onAbandon={() => setAskedToExit(true)} />,
            }}
            pinnedFoot={
              <PhoneFooter className="clr-workout-footer">
                <FooterContent>
                  {/*
                    B05 REQ-003: the capped entry area scrolls through the
                    public region, so a rest taller than its allowance keeps
                    the hard clip and the transient scroll cues.
                  */}
                  <FittedScrollRegion className="clr-workout-footer__entry">
                    {/*
                      While the set-logging sheet is open it draws the running
                      rest itself, so the footer's copy steps aside rather than
                      drawing a second.
                    */}
                    <FooterRest />
                  </FittedScrollRegion>
                  <SectionNavigation
                    section={current}
                    progress={progress}
                    currentIndex={index}
                    canGoBack={canGoBack}
                    canGoForward={canGoForward}
                    onPrevious={() => goTo(index - 1)}
                    onContinue={() => {
                      if (current !== undefined && current.blocks.length === 0) passGuide(current.sectionId)
                      goTo(index + 1)
                    }}
                    onFinish={() => void finish()}
                    ending={ending}
                    advancing={advancing}
                    onSavingChange={setAdvancing}
                  />
                </FooterContent>
              </PhoneFooter>
            }
          >
            <div className="clr-stack">
              {/*
                EXE-07's one statement about unsynced work. It is here rather
                than in the error dialog because a queue that is retrying is
                not a failed action: it must not interrupt a set, and it must
                say the count once rather than once per set.
              */}
              <SetSyncNotice />

              {current === undefined ? null : (
                <>
                  {/*
                    The one frame for the active section (U35): its name,
                    position, status and structures, with the session's
                    progress and the collapsible jump list (U34) inside it.
                  */}
                  <div ref={header}>
                    <SectionHeader
                      compact={presentation !== null}
                      section={current}
                      position={index + 1}
                      total={progress.total}
                      progress={progress}
                      bar={false}
                      onSelect={advancing || ending ? undefined : goTo}
                    />
                  </div>
                  {/*
                    A3 TASK-109 (TASK-022, TASK-034; C49; R01, R13, R14,
                    R15): a Warm-up or Cooldown is Round 7's concise guide —
                    read from this section's active rows, so a swap reads in
                    place — and its own separate preparation clock, never its
                    movements' set-by-set prescriptions. Every other section
                    draws its blocks, as before. Next section completes it the
                    same way either way (REQ-013).
                  */}
                  <SectionLabelContext value={current.title}>
                    {isPreparationSection(current.sectionType) && preparation !== undefined ? <PreparationGuide key={current.sectionId} reading={persistedPreparationReading(preparation, current.sectionType)} type={current.sectionType} withTimer clockKey={preparation.section.id} /> : <>
                    {current.blocks.map((block) => (
                      <BlockSlot key={block.blockId} block={block} />
                    ))}
                    </>}
                  </SectionLabelContext>
                </>
              )}

            </div>
          </Screen>

          {/*
            REQ-009: one set-logging half-sheet for the whole screen. B05-07.4:
            it floats over the lower content and the navigation, outside the
            pinned foot that would clip it, over a dim/blur backdrop.
          */}
          <SetLoggingSheetOverlay />

          <AbandonConfirmDialog
            open={exiting}
            onConfirm={() => void confirmAbandon()}
            onCancel={cancelExit}
          />

          {failure !== null && (
            <ErrorDialog
              open
              error={failure}
              title="That didn’t save"
              onDismiss={() => setFailure(null)}
            />
          )}
          </SetLoggingSheetHost>
          </PreparationClockProvider>
        </RestTimerProvider>
      </SetLoggingProvider>
    </BlockCompletionProvider>
  )
}

/**
 * The footer's rest and navigation. B05-07.4: while the set-logging sheet
 * floats over them they are out of sight, so they leave the focus order too;
 * collapsing the sheet restores them as they were.
 */
function FooterContent({ children }: { children: ReactNode }) {
  return (
    <div className="clr-workout-footer__content" inert={useSetLoggingSheetOpen()}>
      {children}
    </div>
  )
}

/** The footer's rest, unless the open set-logging sheet is drawing it. */
function FooterRest() {
  return useSetLoggingSheetOpen() ? null : <RestTimerBar />
}

// ─────────────────────────────────────────────────────────────────────────────
// The forward action (REQ-013)
// ─────────────────────────────────────────────────────────────────────────────

interface SectionNavigationProps {
  /** The open section, whose blocks the forward action completes. */
  section: SectionProgress | undefined
  /** The session's progress, drawn directly above the paired actions (REQ-018). */
  progress: SessionProgress
  currentIndex: number
  canGoBack: boolean
  canGoForward: boolean
  onPrevious: () => void
  /** Moves on once the section is saved. */
  onContinue: () => void
  /** Ends the session once the last section is saved. */
  onFinish: () => void
  /** The session is being completed or abandoned. */
  ending: boolean
  advancing: boolean
  onSavingChange: (saving: boolean) => void
}

/**
 * The footer's navigation, with the one forward action wired to the section
 * save. Next section and Finish workout are the same action — save the open
 * section's explicit completion and observations, then continue — differing
 * only in where they continue to. A component of its own because the seam it
 * reads is provided inside the shell, not above it.
 */
function SectionNavigation({
  section,
  progress,
  currentIndex,
  canGoBack,
  canGoForward,
  onPrevious,
  onContinue,
  onFinish,
  ending,
  advancing,
  onSavingChange,
}: SectionNavigationProps) {
  const { completeSection, saving } = useSectionCompletion()
  const flushSetLogs = useFlushSetLogs()
  const inFlight = useRef(false)
  const [failure, setFailure] = useState<AppError | null>(null)

  const forward = useCallback(async () => {
    if (section === undefined || inFlight.current) return
    inFlight.current = true
    onSavingChange(true)
    try {
      let result = await flushSetLogs()
      if (!isErr(result)) result = await completeSection(section.blocks.map((block) => block.blockId))
      // Include a set logged while a block write was in flight as well.
      if (!isErr(result)) result = await flushSetLogs()
      if (isErr(result)) {
        // Nowhere to go: the athlete stays on this section, its renderers keep
        // what was entered, and the retry below is the same action again.
        setFailure(result.error)
        return
      }
      if (canGoForward) onContinue()
      else onFinish()
    } finally {
      inFlight.current = false
      onSavingChange(false)
    }
  }, [canGoForward, completeSection, flushSetLogs, onContinue, onFinish, onSavingChange, section])

  return (
    <>
      <WorkoutNavigation
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onPrevious={onPrevious}
        onNext={() => void forward()}
        onFinish={() => void forward()}
        busy={ending || saving || advancing}
        progress={progress}
        currentIndex={currentIndex}
      />
      {failure !== null && (
        <ErrorDialog
          open
          error={failure}
          title="That didn’t save"
          actionLabel="Try again"
          onRetry={() => void forward()}
          onDismiss={() => setFailure(null)}
        />
      )}
    </>
  )
}
