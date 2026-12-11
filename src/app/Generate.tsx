/**
 * Generate — `/generate` (GEN-04).
 *
 * IA.md §4: atmosphere `full`, protected, in from Home, out to Loading →
 * Review. Composition is the export's Form Screen template — a stack inside the
 * shell, the Balanced program as context, the Focus — recommended, or a label plus
 * a wrapping row of chips to choose one — the `IntensitySlider`, the inputs,
 * and one full-width primary action in the measured pinned footer. 0.14.3
 * contains the form: only the screen title sits on the atmosphere, and one
 * `Card` holds every group, label and field. The deload suggestion is that
 * card's ruled sub-group rather than a second card, the Focus read's loading
 * state is content of it, and the action stays outside it in the footer.
 *
 * The form itself is `state/generation-form.ts`: this file renders a draft and
 * the edits that can be made to it, and decides nothing about them. Four
 * properties are the requirement rather than decoration:
 *
 *   1. **The program is Balanced, and is not asked here.** It is shown as
 *      context (REQ-005, `state/program.ts`); the profile's stored Goal is not
 *      read for it, so a missing or legacy one neither changes nor blocks a
 *      workout. While the profile is loading there is no form, and when the
 *      read fails there is an error with Retry; neither can send.
 *   2. **The CTA is disabled until there is a Focus.** Nothing else disables
 *      it, and the Focus area says why there is none. A blank time target or a
 *      missing place refuses at submit with a sentence on the field, because a
 *      button that is disabled for an unexplained reason has told the user
 *      nothing.
 *   3. **Nothing is sent that CORE-03 has not parsed.** `requestFrom` is the
 *      only path to `generate`, and a refusal renders on the field the schema
 *      named instead. The screen cannot send a payload the function would have
 *      to reject, and `Generate.test.tsx` holds it to that.
 *   4. **The Focus is history's to recommend, and the screen says only what is
 *      true.** History is read through the shared `useHistoryQuery` and handed
 *      to the shared eligibility rule on the client, before any request. A
 *      recommendation is shown with its reason; it carries no intensity (V4
 *      TASK-007: an average of past prescribed intensity is not a generation
 *      input), so the slider opens at the program's start; with nothing
 *      completed, or nothing recent, the four choices are asked for with no
 *      claim about history; a read still in flight is a loading state; and a
 *      read that failed says so, offers Retry, and still lets a Focus be
 *      chosen. A bare Focus in the URL is not a choice the athlete made here,
 *      so the prefill seeds nothing.
 *   5. **What is decided for this workout only is said as that, and lives in
 *      the URL.** V4 TASK-006 (REQ-006; gallery clear-workout-v4 @ dbaacf3,
 *      UI-D03, reconciled with TASK-024's interaction): beside a
 *      recommendation the Focus value itself opens the shared focused dialog
 *      (`LoggingOverlay`, its X named `Close focus`). Normal offers the four
 *      focuses; `Recovery session` switches the dialog to Recovery, which
 *      offers only Upper, Lower and Full body — Power is never a Recovery
 *      focus. Choosing a focus commits focus and mode together; closing
 *      leaves the draft as it was, so a mode switch nobody committed is
 *      cancelled. A chosen focus other than the recommendation is marked
 *      `this workout only`. With nothing to recommend, the Anchor is chosen
 *      on the card, Recovery beside it. Both are the draft's explicit intent
 *      parameters, so a refresh restores them, and neither writes the profile.
 *   6. **Intensity is the 1–10 slider titled Intensity, and nothing else.**
 *      Its label and value text are its whole description: no helper, range
 *      or composed-as sentence (V4 REQ-006).
 *
 * Pressing Generate hands the screen to the shared Loading host (REQ-004): the
 * Loading screen is the screen for the whole run, success lands on Review with
 * the validated workout, and cancelling puts this form back. What the user
 * composed is held above the host — the Loading screen replaces the form's
 * components, and cancelling must not replace the user's answers with defaults.
 *
 * The request's `goal` is the resolved program's — `balanced`, or
 * `active_recovery` for a Recovery session — never a Goal the athlete stored.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import {
  ArrowLeft,
  Button,
  Chip,
  ChoiceGroup,
  EmptyState,
  FormField,
  IconButton,
  Input,
  IntensitySlider,
  TextAction,
} from '../design-system/index'
import {
  clampedIntensity,
  confirmsHardIntensity,
  type DeloadSuggestion,
} from '../state/deload'
import { useDeloadBanner } from '../state/deload-queries'
import { generateRequestId, isErr } from '../state/errors'
import { useGeneration, type GenerationMutation } from '../state/generation'
import {
  ANCHORS,
  anchorAllowed,
  canGenerate,
  GENERATE_PATH,
  initialDraft,
  inputFrom,
  intentFrom,
  needsFirstWorkoutGuidance,
  NOTES_MAX_LENGTH,
  POWER_REFUSAL,
  RECOVERY_NOTE,
  refusalFrom,
  REQUESTED_INTENSITY_RANGE,
  requestFrom,
  requestPrefillFrom,
  resolveGeneration,
  searchWithIntent,
  withAnchor,
  withDuration,
  withIntensity,
  withLocation,
  withNotes,
  withOverride,
  withRecovery,
  type DraftRefusal,
  type FocusHistory,
  type GenerationContext,
  type GenerationDraft,
  type RequestPrefill,
} from '../state/generation-form'
import { useHistoryQuery, type HistoryQuery } from '../state/history-queries'
import { PROGRAM_LABEL, RECOVERY_GOAL } from '../state/program'
import type { Location } from '../state/schemas'
import { reviewHandoff } from '../state/review-handoff'
import { suggestionEligibility } from '../state/session-suggestion'
import { localDayIn } from '../state/streak'
import { useLocationsQuery, useProfileQuery } from '../state/user-queries'
import {
  viewError,
  viewEmpty,
  viewLoading,
  viewReady,
  type ViewState,
} from '../state/view-state'
import { useWorkoutExperiencePresentation } from '../ui/workout-experience-presentation'
import { AppDialog } from '../ui/app-dialog'
import { Card } from '../ui/card'
import { ActionGroup, ActionRow, PhoneFooter } from '../ui/composition'
import { DeloadBanner } from '../ui/deload-banner'
import { ForegroundEchoFrame } from '../ui/foreground-echo'
import { LoggingOverlay } from '../ui/logging-overlay'
import { Select } from '../ui/select'
import { ErrorView, LoadingView } from '../ui/view-state'
import { GenerationLoadingHost } from './GenerationLoadingHost'
import { Screen, type ScreenHeader } from './Screen'

type Places = readonly Location[]

/** What the form needs before it can be filled in: the places. */
interface Loaded {
  readonly places: Places
}

/**
 * What the user has composed, and what they agreed to while composing it.
 *
 * The deload answer travels with the draft because it is part of the request:
 * a draft clamped by an applied deload, handed back without the directive,
 * would send a light number with nothing saying why.
 */
interface Composition {
  readonly draft: GenerationDraft
  readonly applied: DeloadSuggestion | null
  readonly overridden: boolean
}

/**
 * What the history read says about a Focus. The rows in hand go to the shared
 * eligibility rule — the one Home uses — and a failed read is `history-error`,
 * never the first-workout state. A read still in flight is `null`: there is no
 * answer yet, and the screen shows that rather than one of the others.
 */
function focusHistoryFrom(state: HistoryQuery['state']): FocusHistory | null {
  if (state.status === 'loading') return null
  if (state.status === 'error') return { status: 'history-error' }
  return suggestionEligibility(state.data.sessions)
}

/**
 * What `resolveGeneration` is told: what history says. While history is unread
 * there is nothing recommended, so the resolver is told so — the Focus stays
 * unresolved and nothing can send.
 */
function contextFrom(history: FocusHistory | null): GenerationContext {
  return { history: history ?? { status: 'no-completed-history' } }
}

/** The Focus area while the history read is in flight. */
export const HISTORY_LOADING_LABEL = 'Reading your history'

/**
 * Why a Focus is asked for before anything has been completed (REQ-005), shown
 * only while it is needed (U26). Stale history and a failed read get no
 * guidance beyond the field's own label: neither is a first workout.
 */
export const FIRST_WORKOUT_MESSAGE = 'First workout: choose a starting focus.'

/** A failed history read is said as one, and does not block generation (REQ-006). */
export const HISTORY_ERROR_MESSAGE =
  'Your history could not be read. Retry, or choose the focus for this workout.'
export const HISTORY_RETRY_LABEL = 'Retry'

/** The deliberate way off a recommendation, and the way back to it (REQ-007). */
export const CHANGE_FOCUS_LABEL = 'Change focus'
/**
 * The Focus value is that control (decision 4 of 2026-11-13). Its name starts
 * with the value it shows, so a screen reader hears the value and a spoken
 * "Tap Lower body" reaches it (WCAG 2.5.3, label in name; Eric, 2026-11-30).
 */
const changeFocusName = (value: string) => `${value}, ${CHANGE_FOCUS_LABEL.toLowerCase()}`
export const OVERRIDE_SCOPE = 'this workout only'
export const OVERRIDE_CANCEL_LABEL = 'Use the recommended focus'

/** The one-workout Recovery mode, and what it says while it is on (REQ-008). */
export const RECOVERY_LABEL = 'Recovery session'

/**
 * V4 TASK-006 (UI-D03): the shared focused dialog the Focus value opens, as
 * the accepted gallery names it — `Focus` in Normal, `Recovery focus` while
 * Recovery is switched on — and its X, named for what it closes.
 */
export const FOCUS_TITLE = 'Focus'
export const RECOVERY_FOCUS_TITLE = 'Recovery focus'
export const FOCUS_CLOSE_LABEL = 'Close focus'
/** A committed Recovery, said in the Focus value beside the focus (`Lower body · Recovery`). */
export const RECOVERY_MARK = 'Recovery'

/** The field copy, kept short (U28). The unit is spelled out, never `min`. */
export const DURATION_LABEL = 'Time available'
export const DURATION_UNIT = 'minutes'
export const PLACE_HELPER = 'Uses this place’s equipment.'
export const NOTES_HELPER = 'Optional, today only. Ongoing limits go in Settings.'
export const NOTES_PLACEHOLDER = 'Tight hamstrings today.'

export function Generate() {
  const navigate = useNavigate()
  const profile = useProfileQuery()
  const locations = useLocationsQuery()

  // The run and the composition both live above the host: the Loading screen
  // replaces everything below it, and the form it hands back on cancel is the
  // one the user left. Null is "untouched" — the form's own defaults.
  const generation = useGeneration()
  const [composition, setComposition] = useState<Composition | null>(null)

  // The hand-off. The mutation's success state is the only place the validated
  // workout exists, and Review is the route the IA sends it to.
  useEffect(() => {
    if (generation.state.status !== 'success') return
    void navigate('/review', {
      state: reviewHandoff(generation.state.acceptance),
    })
  }, [generation.state, navigate])

  // The profile is read first, then the places. Their empty case is real rather
  // than theoretical — a user with no place has nothing to send as
  // `location_id`, so this screen sends them to the one that fixes it.
  const profileSettled = profile.state.status === 'ready'
  const state: ViewState<Loaded> =
    profile.state.status === 'loading'
      ? viewLoading()
      : profile.state.status === 'error'
        ? viewError(profile.state.error)
        : locations.state.status === 'loading'
          ? viewLoading()
          : locations.state.status === 'error'
            ? viewError(locations.state.error)
            : locations.state.data.length === 0
              ? viewEmpty()
              : viewReady({ places: locations.state.data })

  // REQ-009: cancel returns to the draft's own address — the override and
  // Recovery it was sent with, beside whatever else the query string carried —
  // so the form that comes back and a refresh of it resolve the same intent.
  const [searchParams] = useSearchParams()
  const draftSearch =
    composition === null
      ? searchParams.toString()
      : searchWithIntent(searchParams, composition.draft).toString()
  const cancelTo = draftSearch === '' ? GENERATE_PATH : `${GENERATE_PATH}?${draftSearch}`

  // GEN-05's screen has no route of its own: while a run this screen started is
  // in flight — or has failed and is being answered — the shared host makes it
  // the screen, and cancelling puts the form back where the user left it.
  // REQ-007: Back is the shared framed icon-only housing; its name stays "Home".
  const header: ScreenHeader = {
    actions: (
      <IconButton
        label="Home"
        icon={<ArrowLeft size={20} />}
        onClick={() => void navigate('/')}
      />
    ),
  }

  return (
    <GenerationLoadingHost generation={generation} cancelTo={cancelTo}>
      {state.status === 'loading' ? (
        <Screen title="Generate" header={header}>
          <LoadingView
            label={profileSettled ? 'Reading your places' : 'Reading your profile'}
          />
        </Screen>
      ) : state.status === 'error' ? (
        <Screen
          title="Generate"
          header={header}
          pinnedFoot={
            <PhoneFooter>
              <ActionRow>
                <Button
                  variant="primary"
                  onClick={profileSettled ? locations.refetch : profile.refetch}
                >
                  Retry
                </Button>
              </ActionRow>
            </PhoneFooter>
          }
        >
          <ErrorView
            error={state.error}
            title={profileSettled ? 'Your places didn’t load' : 'Your profile didn’t load'}
          />
        </Screen>
      ) : state.status === 'empty' ? (
        <Screen
          title="Generate"
          header={header}
          pinnedFoot={
            <PhoneFooter>
              <ActionRow>
                <Button
                  variant="primary"
                  onClick={() => void navigate('/settings/locations')}
                >
                  Add a place
                </Button>
              </ActionRow>
            </PhoneFooter>
          }
        >
          {/* U08: the fact, with Add a place pinned as the way on. */}
          <ForegroundEchoFrame>
            <EmptyState title="No places yet" />
          </ForegroundEchoFrame>
        </Screen>
      ) : (
        <GenerateForm
          header={header}
          places={state.data.places}
          generation={generation}
          composition={composition}
          onCompose={setComposition}
        />
      )}
    </GenerationLoadingHost>
  )
}

function GenerateForm({
  header,
  places,
  generation,
  composition,
  onCompose,
}: {
  header: ScreenHeader
  places: Places
  generation: GenerationMutation
  composition: Composition | null
  onCompose: (update: (previous: Composition | null) => Composition) => void
}) {
  // REQ-007/REQ-008: the one-workout intent is the URL's, so an untouched form
  // opens on whatever override or Recovery the address carries, and nothing
  // else in the query string — a bare Focus prefill least of all — seeds it.
  // U20: Home's next-workout entry also carries the last request's minutes and
  // place, which history cannot re-derive; Goal, Focus and intensity stay the
  // resolver's, so the handoff sends what a direct visit with those would.
  const presentation = useWorkoutExperiencePresentation()
  const [searchParams, setSearchParams] = useSearchParams()
  const untouched = (): Composition => ({
    draft: initialDraft(
      defaultLocationId(places),
      null,
      intentFrom(searchParams),
      carriedRequest(searchParams, places),
    ),
    applied: null,
    overridden: false,
  })
  const { draft, applied, overridden } = composition ?? untouched()

  // REQ-004: the recommendation is derived here, from the shared history read,
  // before any request — no model decides the Goal or the Focus.
  const history = useHistoryQuery()
  const focusHistory = useMemo(() => focusHistoryFrom(history.state), [history.state])
  const context = contextFrom(focusHistory)
  const resolved = resolveGeneration(draft, context)

  // A Focus the athlete chose is theirs and is shown as chosen, whatever the
  // read is doing: a retry that succeeds does not take it back (REQ-006).
  const focusLoading = focusHistory === null && draft.anchor === null
  const recommended =
    resolved.status === 'ready' && resolved.focusSource === 'recommended' ? resolved : null
  // A Focus chosen over a recommendation history still makes. With no
  // recommendation the same choice is the manual one and carries no marker.
  const override =
    resolved.status === 'ready' && resolved.focusSource === 'override' ? resolved : null
  // A Focus to show beside the Goal, and so one for its value to change.
  const focused = recommended !== null || override !== null
  const focusLabel = ANCHORS.find((anchor) => anchor.value === resolved.focus)?.label ?? ''
  // UI-D03: a committed Recovery is said in the Focus value itself.
  const focusText = draft.recovery ? `${focusLabel} · ${RECOVERY_MARK}` : focusLabel

  // UI-D03: the Focus value opens the shared focused dialog. The dialog's mode
  // is its own until a focus is chosen — a choice commits focus and mode
  // together, and closing leaves the committed draft as it was (AC-V4-006-01).
  const focusValueId = useId()
  const [focusOpen, setFocusOpen] = useState(false)
  const [dialogRecovery, setDialogRecovery] = useState(draft.recovery)
  const dialogTitle = dialogRecovery ? RECOVERY_FOCUS_TITLE : FOCUS_TITLE
  const dialogGoal = dialogRecovery ? RECOVERY_GOAL : null
  // Recovery is Upper, Lower or Full body; Power is Normal's alone.
  const dialogChoices = ANCHORS.filter((anchor) => anchorAllowed(dialogGoal, anchor.value))
  const dialogChecked = dialogChoices.some((anchor) => anchor.value === resolved.focus)
    ? (resolved.focus ?? undefined)
    : undefined
  const recommendedFocus = focusHistory?.status === 'recommended' ? focusHistory.focus : null
  // The way back to the recommendation while an override is in force (REQ-007).
  const canRestoreRecommendation =
    override !== null && recommendedFocus !== null && anchorAllowed(dialogGoal, recommendedFocus)

  // The draft's intent is written where a refresh will find it. Replaced rather
  // than pushed: an edit to a draft is not a place to go back to.
  const intendedSearch = searchWithIntent(searchParams, draft).toString()
  const search = searchParams.toString()
  useEffect(() => {
    if (intendedSearch !== search) setSearchParams(intendedSearch, { replace: true })
  }, [intendedSearch, search, setSearchParams])

  /** One edit to what the user composed, laid over whatever is already held. */
  function compose(change: Partial<Composition>) {
    onCompose((previous) => ({ ...(previous ?? untouched()), ...change }))
  }
  function setDraft(next: GenerationDraft) {
    compose({ draft: next })
  }

  const [refusal, setRefusal] = useState<DraftRefusal | null>(null)

  // OVR-04. The user's own day draws the boundary every trigger is counted in,
  // so the zone is read once here rather than inside a rule (SES-01c's rule).
  const today = useMemo(
    () => localDayIn(Intl.DateTimeFormat().resolvedOptions().timeZone)(new Date()),
    [],
  )
  const deload = useDeloadBanner(today)
  /*
   * `applied` is the suggestion the user applied, held in the composition
   * rather than read back from `deload`: recording an applied deload is what
   * *suppresses* the suggestion (§4's window starts the moment it is accepted),
   * so the hook rightly stops offering one and this screen would otherwise
   * forget, mid-compose, what the user just agreed to. Null is "not applied",
   * and it is also what Apply sends.
   */
  const [confirming, setConfirming] = useState<number | null>(null)

  // What the banner states, and what makes today a flagged day: an applied
  // deload is still the reason this session is light.
  const suggestion = applied ?? deload.suggestion

  const range = REQUESTED_INTENSITY_RANGE
  const intensity = resolved.intensity ?? draft.intensity ?? range.start

  /** The dialog opens on the committed mode; a switch inside it is not yet a choice. */
  function openFocus() {
    setDialogRecovery(draft.recovery)
    setFocusOpen(true)
  }

  /**
   * A choice commits the focus and the dialog's mode together. The recommended
   * Focus chosen again is the recommendation, not an override (REQ-007).
   */
  function commitFocus(focus: NonNullable<GenerationDraft['anchor']>) {
    const moded = withRecovery(draft, dialogRecovery)
    setDraft(withOverride(moded, focus === recommendedFocus ? null : focus))
    setFocusOpen(false)
  }

  /** Once the dialog has closed, focus is back on the Focus value (AC-V4-006-05). */
  function returnToFocusValue() {
    document.getElementById(focusValueId)?.focus({ preventScroll: true })
  }

  /** §2.3, with no history to recommend: a Power choice is cleared, not substituted. */
  function toggleRecovery() {
    setDraft(withRecovery(draft, !draft.recovery))
  }

  /**
   * §4's Apply: the intensity is clamped and the directive rides on the request.
   * Nothing else changes, and nothing changed before the user pressed it — the
   * requirement's first sentence is that this is never automatic.
   */
  function applyDeload() {
    if (deload.suggestion === null) return
    compose({
      applied: deload.suggestion,
      draft: withIntensity(draft, clampedIntensity(intensity)),
    })
    deload.answer('applied')
  }

  /**
   * §4: a hard intensity on a flagged day confirms **once**, then does what was
   * asked. `overridden` is what makes it once: the user has answered, and an app
   * that asked again at submit would be arguing rather than confirming.
   */
  function chooseIntensity(value: number) {
    if (!overridden && confirmsHardIntensity(value, suggestion !== null)) {
      setConfirming(value)
      return
    }
    setDraft(withIntensity(draft, value))
  }

  function submit() {
    const request = requestFrom(
      draft,
      context,
      generateRequestId(),
      applied !== null,
      today,
    )

    // The one path to the client, and it is a total function: a refused draft
    // becomes sentences on the fields that caused it and nothing is sent.
    if (isErr(request)) {
      setRefusal(refusalFrom(request.error))
      return
    }

    // The host takes the screen from here. A second press cannot reach a form
    // that is no longer rendered, and GEN-03's in-flight guard refuses one
    // landing in the same tick.
    setRefusal(null)
    generation.generate(inputFrom(request.value))
  }

  return (
    <>
      <Screen
        title="Generate"
        header={header}
        pinnedFoot={
          <PhoneFooter>
            <ActionRow>
              <Button
                variant="primary"
                size="lg"
                disabled={!canGenerate(draft, context)}
                onClick={submit}
              >
                Generate workout
              </Button>
            </ActionRow>
          </PhoneFooter>
        }
      >
        {/* The one form card. A refused draft is the card's own state: it
            takes the urgency role, and the sentence is inside it. */}
        <Card role={refusal !== null ? 'urgency' : undefined}>
        <div className="clr-stack">
          {refusal !== null && (
            <p role="alert" style={{ margin: 0, color: 'var(--text-negative)' }}>
              {refusal.message}
            </p>
          )}

        {/* Goal and Focus at the top, said alike (B05-02.6/02.7). The Goal is
            the one Balanced program, as context (REQ-005); never asked per
            workout, and never the profile's stored Goal. The Focus value is
            the one control that changes it: it opens the Focus dialog below
            (V4 UI-D03), and no detached Change focus exists. */}
        <div className="clr-v4-program-summary">
          <div className="clr-stack clr-stack--tight">
            <span className="clr-text-data-xs clr-text-data-xs--upper">Goal</span>
            <strong className="clr-v4-program-value">{PROGRAM_LABEL}</strong>
          </div>
          {focused ? (
            <div className="clr-stack clr-stack--tight">
              <span className="clr-text-data-xs clr-text-data-xs--upper">Focus</span>
              <TextAction
                id={focusValueId}
                className="clr-v4-focus-value"
                aria-label={changeFocusName(focusText)}
                aria-haspopup="dialog"
                onClick={openFocus}
              >
                {focusText}
              </TextAction>
              {override !== null && <span className="clr-text-data-xs">{OVERRIDE_SCOPE}</span>}
            </div>
          ) : null}
        </div>
        {draft.recovery && <p style={{ margin: 0 }}>{RECOVERY_NOTE} {POWER_REFUSAL}</p>}

        {/* Focus — recommended from history when history can (the summary's
            value), asked for when it cannot, and never drawn before the read
            has answered */}
        {focusLoading ? (
          <LoadingView label={HISTORY_LOADING_LABEL} />
        ) : focused ? null : (
          <>
            {focusHistory?.status === 'history-error' && (
              <div className="clr-stack clr-stack--tight">
                <p role="alert" style={{ margin: 0, color: 'var(--text-negative)' }}>
                  {HISTORY_ERROR_MESSAGE}
                </p>
                <ActionGroup>
                  <Button variant="quiet" onClick={history.refetch}>
                    {HISTORY_RETRY_LABEL}
                  </Button>
                </ActionGroup>
              </div>
            )}

            {/* AC-V4-006-02: with nothing to recommend, the Anchor is chosen
                here before Generate workout is enabled. Recovery offers only
                the three body focuses; the Recovery note says why. */}
            <FormField
              label="Anchor"
              required
              helperText={
                needsFirstWorkoutGuidance(draft, focusHistory)
                  ? FIRST_WORKOUT_MESSAGE
                  : undefined
              }
              errorText={refusal?.fields.focus}
            >
              <div className="clr-row" role="group" aria-label="Anchor" style={CHIP_ROW}>
                {ANCHORS.filter((anchor) => anchorAllowed(resolved.goal, anchor.value)).map(
                  (anchor) => (
                    <Chip
                      key={anchor.value}
                      selected={draft.anchor === anchor.value}
                      onClick={() => setDraft(withAnchor(draft, anchor.value))}
                    >
                      {anchor.label}
                    </Chip>
                  ),
                )}
              </div>
              {/* No history: keep the released manual Anchor flow, with
                  Recovery grouped inside those choices rather than above. */}
              <div className="clr-row" style={CHIP_ROW}>
                <Chip selected={draft.recovery} onClick={toggleRecovery}>
                  {RECOVERY_LABEL}
                </Chip>
              </div>
            </FormField>
          </>
        )}

        {/* Deload — above the intensity selector (IA §4), and only when §4 fired */}
        {suggestion !== null && (
          <DeloadBanner
            suggestion={suggestion}
            applied={applied !== null}
            onApply={applyDeload}
            onDismiss={() => deload.answer('dismissed')}
          />
        )}

        {/* Intensity — the existing 1–10 slider titled Intensity (V4 REQ-006).
            Its label and value text say everything: no helper, range or
            composed-as sentence. Nothing is wired as its description either,
            as before: the shared slider would otherwise point it at its own
            readout, which the value text already says. */}
        <IntensitySlider
          label="Intensity"
          min={range.min}
          max={range.max}
          step={1}
          value={intensity}
          valueText={`${intensity} of ${range.max}`}
          aria-describedby={undefined}
          onChange={chooseIntensity}
        />

        <Select
          label="Place"
          value={draft.locationId ?? ''}
          options={places.map((location) => ({
            value: location.id,
            label: location.name,
          }))}
          helperText={presentation ? undefined : PLACE_HELPER}
          errorText={refusal?.fields.location_id}
          onChange={(value) => setDraft(withLocation(draft, value))}
        />

        <Input
          label={DURATION_LABEL}
          type="number"
          inputMode="numeric"
          min={1}
          value={draft.durationMins}
          unit={DURATION_UNIT}
          errorText={refusal?.fields.requested_duration_mins}
          onChange={(value) => setDraft(withDuration(draft, value))}
        />

          <Input
            label="Notes"
            multiline
            rows={3}
            value={draft.notes}
            placeholder={NOTES_PLACEHOLDER}
            helperText={presentation ? undefined : NOTES_HELPER}
            errorText={refusal?.fields.notes}
            maxLength={NOTES_MAX_LENGTH}
            onChange={(value) => setDraft(withNotes(draft, value))}
          />
        </div>
        </Card>
      </Screen>

      {/* V4 UI-D03: the shared focused dialog the Focus value opens. Its mode
          is uncommitted until a focus is chosen; closing cancels it. */}
      <LoggingOverlay
        open={focusOpen}
        title={dialogTitle}
        closeLabel={FOCUS_CLOSE_LABEL}
        onClose={() => setFocusOpen(false)}
        onAfterClose={returnToFocusValue}
      >
        <div className="clr-stack">
          <ChoiceGroup
            legend={dialogTitle}
            value={dialogChecked}
            options={dialogChoices.map((anchor) => ({ value: anchor.value, label: anchor.label }))}
            onChange={(value) => {
              const chosen = dialogChoices.find((anchor) => anchor.value === value)
              if (chosen !== undefined) commitFocus(chosen.value)
            }}
          />
          <div className="clr-row" style={CHIP_ROW}>
            <Chip selected={dialogRecovery} onClick={() => setDialogRecovery(!dialogRecovery)}>
              {RECOVERY_LABEL}
            </Chip>
          </div>
          {canRestoreRecommendation && recommendedFocus !== null && (
            <ActionGroup>
              <Button variant="quiet" onClick={() => commitFocus(recommendedFocus)}>
                {OVERRIDE_CANCEL_LABEL}
              </Button>
            </ActionGroup>
          )}
        </div>
      </LoggingOverlay>

      {/* §4: confirm once, then honour it. The user knows things the app doesn't. */}
      <AppDialog
        open={confirming !== null}
        title="Train hard today?"
        onClose={() => setConfirming(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              Keep it easier
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const value = confirming
                setConfirming(null)
                // Going hard withdraws the deload rather than sending a light
                // session at a heavy number, and §4's answer to it is to log
                // the override and stop asking — not to keep making the case.
                compose({
                  overridden: true,
                  applied: null,
                  ...(value !== null && { draft: withIntensity(draft, value) }),
                })
                deload.answer('dismissed')
              }}
            >
              Go hard anyway
            </Button>
          </>
        }
      >
        <p>
          {suggestion?.reason} Intensity {confirming} is a hard session on a day the app
          flagged. You know things it doesn’t — this is the only time it asks.
        </p>
      </AppDialog>
    </>
  )
}

/**
 * The chip row wraps on a phone rather than overflowing it, on the same 8px
 * label/control step as every other in-card group (U05).
 */
const CHIP_ROW = { flexWrap: 'wrap', gap: 'var(--spacing-200)' } as const

/** The profile's default place, or the first one — never nothing when one exists. */
function defaultLocationId(locations: readonly Location[]): string | null {
  const preferred = locations.find((location) => location.is_default) ?? locations[0]
  return preferred?.id ?? null
}

/**
 * U20: the request Home carried, with its place kept only while it is still
 * one of the athlete's. A place since removed is no place, so the draft opens
 * on the default rather than on an id nothing can send.
 */
function carriedRequest(search: URLSearchParams, places: Places): RequestPrefill {
  const carried = requestPrefillFrom(search)
  const known = places.some((place) => place.id === carried.locationId)

  return known ? carried : { ...carried, locationId: null }
}
