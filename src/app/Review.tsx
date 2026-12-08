/**
 * Review — REV-01. The pre-workout briefing, and the handoff into SES-01.
 *
 * IA.md §4 gives this screen the composition it has: an overview card of the
 * facts the workout was composed under and the equipment it needs, one card
 * per section, Start pinned in the footer and Regenerate at the end of the
 * scrolling content (REQ-006). Nothing but the title sits on the atmosphere.
 * Everything it renders comes from `reviewBriefing`, which is where the
 * decisions about *words* live; this file is the markup and the two things the
 * markup cannot be — starting, and discarding.
 *
 * **Start is where the session begins to exist.** Nothing has been written when
 * this screen mounts: generation answers a composed workout, not a row, and the
 * screen is handed the acceptance payload rather than a session id. So Start
 * does the two calls SES-01 defines, in order — `accept` persists the session,
 * its sections, blocks and prescriptions in one transaction, and `start` moves
 * it `prescribed → active` — and only then navigates to `/workout`. Doing it
 * here rather than at generation is what makes the other action honest:
 *
 * **Regenerate discards, and a discard that left rows behind would not be one.**
 * A workout the user rejected has written nothing, so there is nothing to
 * abandon, nothing orphaned in `prescribed`, and no half-session for Home to
 * offer to resume (`ResumableSession` is explicit that a prescribed session
 * belongs to Review). The confirm is therefore about the composition rather
 * than about data: it is gone, and the next one will be different.
 *
 * The states are the ones this screen can actually be in. Its content is
 * given to it, so there is no read to be loading or to fail, and no empty case
 * at all — `generationOutputSchema` refuses a workout with no sections, which
 * is what IA.md §4 means by "empty: n/a" here. What *is* asynchronous is the
 * handoff: the CTA carries its own pending state, and a failed accept or start
 * is a blocking `ErrorDialog` rather than a toast, because a user who pressed
 * Start and got a screen that did not move has to be told why before they
 * press it again.
 *
 * **The one read is the prepared context's, and it qualifies the briefing
 * rather than gating it.** V4 TASK-014 (REQ-014): the athlete's stored
 * prepared movement records (TASK-012) give each prescription its supported
 * starting load through the one shared reading generation uses
 * (`preparedTargets`, `src/state/v4-accepted-target.ts`); it is shown in the
 * movement's own target row. While the records load or after the read fails,
 * the suggestion surface says so inline and everything else renders and starts
 * as normal. What the briefing shows is the acceptance `acceptTargets`
 * produces — the suggestion, or the athlete's explicit override, with its
 * provenance — and Start persists exactly that. Nothing is written here
 * before Start, and no prepared record is ever written from this screen.
 *
 * Atmosphere is `full` and is the route's, not this screen's: `/review` is
 * already in `SCREEN_ATMOSPHERE`, so `RootLayout` resolves it from the pathname
 * the day the journey that owns this screen routes it.
 */
import { use, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'

import {
  Button,
  Info,
  Play,
  RefreshCw,
  Rest,
} from '../design-system/index'
import { useAuth } from '../state/auth-context'
import { createError, ErrorCode, isErr, type AppError } from '../state/errors'
import { GenerationClientContext } from '../state/generation'
import { composedPreparationGuide } from '../state/preparation-guide'
import {
  reviewBriefing,
  sequenceOrdinal,
  type ReviewBlockView,
  type ReviewCadence,
  type ReviewExerciseView,
  type ReviewFact,
  type ReviewSectionView,
} from '../state/review'
import {
  prescriptionSiteKey,
  type LoadOverride,
  type LoadOverrides,
} from '../state/load-suggestions'
import { useQueryClient } from '../state/query'
import type { SessionAcceptance, SessionSnapshot } from '../state/schemas'
import { isRegenerableSection, withSection } from '../state/section-regeneration'
import { ReviewSwapProvider } from '../state/swap-provider'
import { toastQueue } from '../state/toasts'
import { useTrainingContextsQuery } from '../state/training-context-queries'
import { useProfileQuery } from '../state/user-queries'
import { acceptTargets, NO_TARGETS, preparedTargets, type PreparedTargets } from '../state/v4-accepted-target'
import { legacyDistanceNote } from '../state/v4-legacy-distance'
import { activeSessionQueryKey, useWorkoutClients } from '../state/workout-queries'
import { ErrorDialog, ConfirmDialog } from '../ui/blocking-dialog'
import { Card } from '../ui/card'
import { CollapsibleSection } from '../ui/collapsible-section'
import { EquipmentSummary } from '../ui/equipment-summary'
import { LadderPrescription } from '../ui/ladder-rungs'
import { MovementGroupHeader, MovementList } from '../ui/movement-presentation'
import { ReviewExerciseRow } from '../ui/review-exercise-row'
import { PreparationGuide } from '../ui/preparation-guide'
import { useWorkoutExperiencePresentation } from '../ui/workout-experience-presentation'
import { ActionRow, PhoneFooter, SummaryFacts, type SummaryFactReading } from '../ui/composition'
import {
  LoadSuggestionDialog,
  LoadSuggestionsStatus,
} from '../ui/load-suggestion'
import { StructureBadge } from '../ui/workout-chrome'
import { WORKOUT_ROUTE } from './ActiveSessionPrompt'
import { Screen } from './Screen'

export const REVIEW_TITLE = 'Review'
export const START_LABEL = 'Start workout'
export const REGENERATE_LABEL = 'Regenerate'
/** V4 TASK-016: one section's control, followed by the section's own title. */
export const REGENERATE_SECTION_LABEL = 'Regenerate'
/** V4 TASK-016: a regeneration that failed; the workout on screen is unchanged. */
export const REGENERATE_SECTION_FAILED = 'Couldn’t regenerate that section'
/** The overview card's heading, inside it. */
export const OVERVIEW_LABEL = 'Overview'
export const FACTS_LABEL = 'Workout facts'

export interface ReviewProps {
  /**
   * The composed workout together with the facts it was composed under —
   * what the Generate → Loading journey assembled, and what `accept` sends.
   * One prop for all three of IA.md §2's entry paths: a fresh generation, a
   * regeneration and a favourite restart differ in where it came from.
   */
  readonly acceptance: SessionAcceptance
  /** Discards this composition and asks for another. Confirmed before it fires. */
  readonly onRegenerate: () => void
  /**
   * FAV-02's repeat surface, when this composition came from a favorite: what
   * happened the last times it was performed. A slot rather than a query,
   * because the history belongs to the favorite and this screen renders a
   * composition — a fresh generation has no such history, and passing nothing
   * is how it says so.
   *
   * V4 TASK-018 (AC-V4-018-03): or a function of the composition as the
   * athlete has settled it, swaps and regenerated sections included, so a
   * best is only ever stated for the work about to be performed.
   */
  readonly progression?: ReactNode | ((composition: SessionAcceptance) => ReactNode)
  /** The persisted, running session — for a caller that has state to clear. */
  readonly onStarted?: (snapshot: SessionSnapshot) => void
}

export function Review({
  acceptance,
  onRegenerate,
  onStarted,
  progression = null,
}: ReviewProps) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { sessions } = useWorkoutClients()
  const queryCache = useQueryClient()

  // U37: the workout as the user has settled it, swaps included. It starts as
  // what generation composed and starts over when a new composition arrives;
  // everything below — the briefing, the suggestions and what Start persists —
  // reads this rather than the prop.
  //
  // V4 TASK-016: `baseline` is what a swap's undo returns to — generation's
  // composition, with any section the athlete regenerated as it came back.
  const [held, setHeld] = useState(() => ({ source: acceptance, composition: acceptance, baseline: acceptance }))
  const current = held.source === acceptance
  const composition = current ? held.composition : acceptance
  const baseline = current ? held.baseline : acceptance
  if (!current) setHeld({ source: acceptance, composition: acceptance, baseline: acceptance })

  // The profile's unit, for an `absolute` load. Null while the query is
  // settling and null when it failed: `reviewBriefing` states such a load
  // without a unit rather than in one guessed from a default, so a slow
  // profile read costs a suffix and never a wrong number.
  const profile = useProfileQuery()
  const weightUnit =
    profile.state.status === 'ready' ? (profile.state.data?.weight_unit ?? null) : null

  // V4 TASK-014 (REQ-014). The prepared records feed the target rows and
  // nothing else: while the read is settling or has failed, the briefing
  // renders and Start works exactly as it would for an athlete with no
  // history. The numbers are the stored decisions' — read through the shared
  // fallback by `preparedTargets`; this screen does no arithmetic.
  const contextsQuery = useTrainingContextsQuery()
  const contextsState = contextsQuery.state
  const targets: PreparedTargets =
    contextsState.status === 'ready'
      ? preparedTargets({ acceptance: composition, contexts: contextsState.data, weightUnit })
      : NO_TARGETS
  const suggestionsLoading = contextsState.status === 'loading'
  const suggestionsError = contextsState.status === 'error' ? contextsState.error : null

  // Overrides live here and only here, until `accept` persists them as this
  // session's accepted target. Nothing else is written from this screen.
  const [overrides, setOverrides] = useState<LoadOverrides>(() => new Map())
  // What the briefing shows is what Start persists: the composition with every
  // supported target accepted — the suggestion, or the explicit override —
  // and its provenance. Always derived from the composition, so a re-render
  // or a retried Start accepts the same targets once.
  const accepted = acceptTargets(composition, targets, overrides)
  const briefing = reviewBriefing(accepted, weightUnit)
  const [explaining, setExplaining] = useState<string | null>(null)
  const explained = explaining === null ? undefined : targets.get(explaining)

  function setOverride(key: string, override: LoadOverride | null) {
    setOverrides((current) => {
      const next = new Map(current)
      if (override === null) next.delete(key)
      else next.set(key, override)
      return next
    })
  }

  /**
   * A swapped slot keeps its sets, target and rest but not its load override:
   * that was a weight for the movement that is no longer there.
   */
  function swapped(next: SessionAcceptance, site: string) {
    setHeld({ source: acceptance, composition: next, baseline })
    setOverride(site, null)
    if (explaining === site) setExplaining(null)
  }

  // V4 TASK-016 (REQ-008, AC-V4-008-06; JOURNEY-004 ENTRY-008): one section
  // regenerated under the same program, context and composition policy, with
  // the whole session's duration rechecked by `generate-section`. Nothing is
  // written; the answer replaces only that section of what Start will persist.
  // A failure is the existing typed error, and the workout stays as it was.
  const generation = use(GenerationClientContext)
  const [regenerating, setRegenerating] = useState<number | null>(null)
  const [regenerationFailure, setRegenerationFailure] = useState<AppError | null>(null)
  const regeneration = useRef<object | null>(null)

  async function regenerateSection(index: number) {
    if (generation === null || starting || regenerating !== null) return
    const token = {}
    regeneration.current = token
    setRegenerating(index)
    setRegenerationFailure(null)
    const answer = await generation.regenerateSection({ acceptance: composition, section_index: index })
    // A newer composition or another request owns the screen now.
    if (regeneration.current !== token) return
    regeneration.current = null
    setRegenerating(null)
    if (isErr(answer)) {
      setRegenerationFailure(answer.error)
      return
    }
    const next = answer.value.acceptance
    const section = next.workout.sections[index]
    setHeld({
      source: acceptance,
      composition: next,
      baseline: { ...baseline, workout: withSection(baseline.workout, index, section) },
    })
    // Overrides and an open explanation were about movements that are gone.
    const site = prescriptionSiteKey(index, 0, 0).replace(/block-0-exercise-0$/, '')
    setOverrides((overridden) => new Map([...overridden].filter(([key]) => !key.startsWith(site))))
    setExplaining(null)
    toastQueue.show({ variant: 'positive', message: `Regenerated ${briefing.sections[index]?.title ?? 'the section'}.` })
  }

  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState<AppError | null>(null)
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false)

  const userId = user?.id ?? null

  /**
   * The handoff. Not wrapped in `useCallback`: the compiler memoizes it, and a
   * hand-written dependency list here was one the compiler could not preserve —
   * which would have cost the whole component its optimization to save nothing.
   */
  async function start() {
    if (userId === null) {
      setFailure(createError(ErrorCode.AUTH_UNAUTHENTICATED))
      return
    }

    setStarting(true)
    setFailure(null)

    // Two calls, and the order is the requirement: there is no session to
    // start until acceptance has written one. A failure of either leaves the
    // user on this screen with the workout still in front of them — the
    // composition is in memory and is not lost by a write that did not land.
    const saved = await sessions.accept(userId, accepted)
    if (isErr(saved)) {
      setStarting(false)
      setFailure(saved.error)
      return
    }

    const started = await sessions.start(saved.value.session.id)
    if (isErr(started)) {
      setStarting(false)
      setFailure(started.error)
      return
    }

    // `Review` and `Workout` share the active-session query. Home may already
    // have cached the truthful pre-start answer (`null`), so navigating before
    // publishing the write's answer makes Workout immediately redirect Home.
    // Preserve the accepted structure and replace only the session/state that
    // `start_session` returned; this is the complete active snapshot Workout
    // needs, with no redundant round trip and no stale-cache race.
    const running: SessionSnapshot = {
      ...saved.value,
      session: started.value.session,
      state: started.value.state,
    }
    queryCache.setData(activeSessionQueryKey(userId), running)
    onStarted?.(running)
    await navigate(WORKOUT_ROUTE)
  }

  return (
    <>
      <Screen
        title={REVIEW_TITLE}
        heading={briefing.title}
        header={{}}
        pinnedFoot={
          <PhoneFooter>
            {/* REQ-006: Start is the one pinned decision. Regenerate is read
                after the workout, at the end of the scrolling content. */}
            <ActionRow>
              <Button
                variant="primary"
                size="lg"
                icon={<Play />}
                loading={starting}
                // V4 TASK-016: never persist a composition a section is still being regenerated in.
                disabled={regenerating !== null}
                onClick={() => void start()}
              >
                {START_LABEL}
              </Button>
            </ActionRow>
          </PhoneFooter>
        }
      >
      {/* U37: the one place a movement is swapped. Each row's control asks;
          the provider reads alternatives under the original constraints and
          hands back the revised composition. Its dialog sits beside the
          stack, with this screen's other dialogs. */}
      <ReviewSwapProvider
        userId={userId}
        composition={composition}
        original={baseline}
        onSwapped={swapped}
        locked={starting || regenerating !== null}
      >
      <div
        className="clr-stack"
        style={{ display: 'flex', flexDirection: 'column' }}
      >
        <BriefingOverview
          facts={briefing.facts}
          adjustment={briefing.adjustment}
          legacyDistance={legacyDistanceNote(composition)}
          movementCount={briefing.movementCount}
          equipment={briefing.equipment}
        />

        {/* Above the sections, because it is context for the workout rather
            than part of the prescription: what happened last time is what a
            person reads before deciding how to attack it. */}
        {typeof progression === 'function' ? progression(composition) : progression}

        {suggestionsLoading ? (
          <LoadSuggestionsStatus status="loading" />
        ) : suggestionsError !== null ? (
          <LoadSuggestionsStatus
            status="error"
            error={suggestionsError}
            onRetry={() => contextsQuery.refetch()}
          />
        ) : null}

        {briefing.sections.map((section, index) => {
          // A3 TASK-109 (TASK-022, TASK-034; C49, R01, R13): a Warm-up or
          // Cooldown is Round 7's concise guide, in its own place, read by
          // TASK-034 from the composition Start persists (a swap reads in
          // place) — never the gallery's sample and never its blocks'
          // prescriptions. Every other section is its blocks, as before.
          const composed = accepted.workout.sections[index]
          const guide = composed === undefined ? null : composedPreparationGuide(composed)
          return guide === null ? (
            <ReviewSectionCard
              key={section.key}
              section={section}
              suggestions={targets}
              overrides={overrides}
              onExplain={setExplaining}
              action={
                generation !== null && isRegenerableSection(composition.workout, index) ? (
                  <ActionRow>
                    <Button
                      variant="quiet"
                      icon={<RefreshCw />}
                      loading={regenerating === index}
                      disabled={starting || (regenerating !== null && regenerating !== index)}
                      onClick={() => void regenerateSection(index)}
                    >
                      {`${REGENERATE_SECTION_LABEL} ${section.title}`}
                    </Button>
                  </ActionRow>
                ) : null
              }
            />
          ) : (
            <PreparationGuide key={section.key} reading={{ status: 'ready', guide }} type={guide.type} />
          )
        })}

        {/* REQ-006: the way out of this composition, once it has been read.
            Discarding is confirmed and irreversible, so it is a framed button
            rather than a text action. */}
        <ActionRow>
          <Button
            variant="secondary"
            size="lg"
            icon={<RefreshCw />}
            disabled={starting || regenerating !== null}
            onClick={() => setConfirmingRegenerate(true)}
          >
            {REGENERATE_LABEL}
          </Button>
        </ActionRow>
      </div>
      </ReviewSwapProvider>

      {explained !== undefined && (
        <LoadSuggestionDialog
          open
          target={explained}
          override={overrides.get(explained.key) ?? null}
          onClose={() => setExplaining(null)}
          onOverride={(override) => setOverride(explained.key, override)}
          onClearOverride={() => setOverride(explained.key, null)}
        />
      )}

      <RegenerateConfirmDialog
        open={confirmingRegenerate}
        onCancel={() => setConfirmingRegenerate(false)}
        onConfirm={() => {
          setConfirmingRegenerate(false)
          onRegenerate()
        }}
      />

      {regenerationFailure !== null && (
        <ErrorDialog
          open
          error={regenerationFailure}
          title={REGENERATE_SECTION_FAILED}
          onDismiss={() => setRegenerationFailure(null)}
        />
      )}

      {failure !== null && (
        <ErrorDialog
          open
          error={failure}
          title="Couldn’t start this workout"
          actionLabel={START_LABEL}
          onRetry={() => void start()}
          onDismiss={() => setFailure(null)}
        />
      )}
      </Screen>
    </>
  )
}

/** What a section threads down to each prescription row. */
interface SuggestionProps {
  suggestions: PreparedTargets
  overrides: LoadOverrides
  onExplain: (key: string) => void
}

// ─────────────────────────────────────────────────────────────────────────────
// The overview
// ─────────────────────────────────────────────────────────────────────────────

const STACK_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column' }

export const MOVEMENTS_LABEL = 'Movements'

/**
 * The facts, in one card under its own heading, directly beneath the page's
 * title — the workout's own name. No generated overview sits above them
 * (REQ-010): the card states what the workout was composed under, not a
 * narrative about it.
 *
 * B05-03: the compact workout-facts row, a glyph beside each reading, in
 * place of the tall metric grid. It is still a description list, so every
 * value keeps its term. Inside the card the row is bare; the card is the only
 * frame here.
 */
function BriefingOverview({
  facts,
  adjustment,
  legacyDistance = null,
  movementCount,
  equipment,
}: {
  facts: readonly ReviewFact[]
  adjustment: string | null
  /**
   * V4 TASK-018: a repeat holding saved distance targets says it is repeated
   * exactly as saved, and how to make the explicit reps-or-time version.
   */
  legacyDistance?: string | null
  movementCount: number
  equipment: readonly string[]
}) {
  // A3 TASK-118 (TASK-004: C12, C14): each reading carries the kind its owner
  // declared (`FactKind`), and Round 7's `SummaryFacts` orders and glyphs it
  // by that kind — never by its word — as a saved record's Overview does.
  const readings: readonly SummaryFactReading[] = [
    ...facts.map((fact) => ({ kind: fact.kind, term: fact.label, value: fact.value })),
    { kind: 'movements', term: MOVEMENTS_LABEL, value: movementCount },
  ]
  return (
    <Card heading={OVERVIEW_LABEL}>
      <SummaryFacts aria-label={FACTS_LABEL} facts={readings} />

      <EquipmentSummary equipment={equipment} />

      {/* A clamp that moved the session says so in words and with a glyph. */}
      {adjustment !== null && (
        <p className="clr-text-data-xs" style={{ display: 'flex', gap: 'var(--spacing-200)' }}>
          <Info size={16} />
          {adjustment}
        </p>
      )}

      {legacyDistance !== null && (
        <p className="clr-text-data-xs" role="note" data-legacy-distance="" style={{ display: 'flex', gap: 'var(--spacing-200)' }}>
          {/* The glyph keeps its size beside a note that wraps. */}
          <span aria-hidden="true" style={{ display: 'flex', flexShrink: 0 }}>
            <Info size={16} />
          </span>
          {legacyDistance}
        </p>
      )}
    </Card>
  )
}

/** The equipment readout's label, and the list it names. */
export const EQUIPMENT_LABEL = 'Required equipment'
/** An all-bodyweight workout, said rather than shown as an empty list. */
export const NO_EQUIPMENT_LABEL = 'None — bodyweight only'

// ─────────────────────────────────────────────────────────────────────────────
// A section
// ─────────────────────────────────────────────────────────────────────────────

/**
 * R37: static section headers and always-visible work, using the same compact
 * group header as live blocks. Optional tempo detail keeps its own disclosure.
 */
function ReviewSectionCard({ section, action = null, ...suggestion }: { section: ReviewSectionView; action?: ReactNode } & SuggestionProps) {
  const presentation = useWorkoutExperiencePresentation()
  return <div className="clr-stack" data-review-section="">
    {section.blocks.map((block, index) => {
      const badged = block.grouped || block.identity.detail !== null || block.identity.repScheme !== null
      return <Card key={block.key}><div className="clr-movement-group">
        <MovementGroupHeader title={section.title} badge={badged ? <StructureBadge identity={block.identity} formatOnly={presentation?.timedWorkflows !== undefined} /> : null} />
        {presentation?.timedWorkflows && <p className="clr-text-data-xs clr-timed-meta">{[block.identity.detail, block.identity.repScheme].filter(Boolean).join(' · ')}</p>}
        <ReviewBlockRows block={block} {...suggestion} />
        {index === section.blocks.length - 1 && section.cadence.length > 0 && <CadenceDetail cadence={section.cadence} />}
        {/* V4 TASK-016: the section's regeneration, inside its last card (nothing but the title sits on the atmosphere). */}
        {index === section.blocks.length - 1 && action}
      </div></Card>
    })}
  </div>
}

/** The optional tempo detail's trigger, and the region it names. */
export const TEMPO_DETAIL_LABEL = 'Tempo'

/**
 * Every prescribed tempo in the section, behind one collapsed disclosure
 * (REQ-011, U33). A `Tempo 3-1-1-0` on each row repeated the same string down
 * the briefing; nothing is dropped by moving it here — each movement that
 * prescribes a cadence is listed with it, in the order it is performed — and a
 * timed prescription (`45 sec`, an EMOM's minutes) stays on its own line,
 * because that is the work rather than a detail of it.
 */
function CadenceDetail({ cadence }: { cadence: readonly ReviewCadence[] }) {
  return (
    <CollapsibleSection label={TEMPO_DETAIL_LABEL}>
      <ul style={{ ...STACK_STYLE, listStyle: 'none', margin: 0, padding: 0 }}>
        {cadence.map((entry) => (
          <li key={entry.key} className="clr-row" style={{ gap: 'var(--spacing-200)' }}>
            <span style={{ textTransform: 'uppercase' }}>{entry.name}</span>
            <span className="clr-text-data-xs">{entry.tempo}</span>
          </li>
        ))}
      </ul>
    </CollapsibleSection>
  )
}

/**
 * The card supplies the frame; the group is named by its badge and its
 * movements share the same peer-row presentation as live and saved views.
 */
/** A rule between two movements of a group. The last one has nothing below it. */
/**
 * The group's shared rest, in the interaction blue the timer it starts will
 * wear, and with the rest glyph so the colour is never the only cue.
 */
const ROUND_REST_STYLE: CSSProperties = {
  color: 'var(--text-card-header)',
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-100)',
}

/**
 * One block. A superset, circuit or timed structure is one group inside its card:
 * named by its badge (which carries the structure glyph and the round count or
 * clock once), and its movements numbered `01`, `02` in the order they are
 * performed. A superset or circuit is performed as rounds — each movement
 * once, back to back, then again — so its badge is followed by the one-round
 * sequence line and each row states what one round asks of it, never the
 * `4 × 8` that reads as all four sets before the next movement. Its shared rest
 * closes the group, after the round it follows.
 *
 * Necessary `block_notes` stay visible; the derivation removes only the known
 * redundant repeat sentence that the numbered sequence already states.
 * A standard block is a movement done set by set, so it gets no
 * frame and no `STANDARD` badge — that badge on every row was metadata that
 * said nothing — unless its rep scheme is one the user needs told.
 */
function ReviewBlockRows({
  block,
  suggestions,
  overrides,
  onExplain,
}: { block: ReviewBlockView } & SuggestionProps) {
  const inRounds = block.roundSequence !== null
  const row = (exercise: ReviewExerciseView, ordinal: string | null) => (
    <ReviewExerciseRow
      key={exercise.key}
      ordinal={ordinal}
      inRounds={inRounds || ['EMOM', 'AMRAP', 'FOR TIME'].includes(block.identity.label)}
      exercise={exercise}
      suggestion={suggestions.get(exercise.key) ?? null}
      override={overrides.get(exercise.key) ?? null}
      onExplain={() => onExplain(exercise.key)}
    />
  )

  if (!block.grouped) {
    return (
      <div className="clr-movement-group">
        {block.roundRest !== null && <span className="clr-text-data-xs">{block.roundRest}</span>}
        {block.notes !== null && <p style={{ margin: 0 }}>{block.notes}</p>}
        {block.exercises.map((exercise) => row(exercise, null))}
      </div>
    )
  }

  const name = [
    block.identity.label.toLowerCase(),
    block.rounds === null ? null : `${block.rounds} ${block.rounds === 1 ? 'round' : 'rounds'}`,
  ]
    .filter(Boolean)
    .join(', ')


  return (
    <div className="clr-movement-group">
      {inRounds ? (
        <p className="clr-text-data-xs clr-text-data-xs--upper">{block.roundSequence} — no rest between movements</p>
      ) : (
        block.roundRest !== null && <span className="clr-text-data-xs">{block.roundRest}</span>
      )}
      {block.notes !== null && <p style={{ margin: 0 }}>{block.notes}</p>}
      <MovementList label={name}>
        {block.exercises.map((exercise, index) => (
          <li key={exercise.key}>
            {row(exercise, sequenceOrdinal(index))}
          </li>
        ))}
      </MovementList>
      {/*
        A3 TASK-105 (TASK-012, C35; JOURNEY-012; TASK-AC-F3CDA21AC50B): a
        ladder's rounds, read-only, under its unchanged accepted movement rows
        (R65) — Round 7's own round grid (`LadderPrescription.Rounds`, the one
        the live ladder draws) over `ladderRounds`, the same `state/ladder.ts`
        readings, so the athlete reads every round before starting in the
        words the workout performs.
      */}
      {block.ladderRounds !== null && <LadderPrescription.Rounds rounds={block.ladderRounds} />}
      {inRounds && block.roundRest !== null && (
        <p className="clr-text-data-xs" style={ROUND_REST_STYLE}>
          <Rest size={16} />
          {block.roundRest}
        </p>
      )}
    </div>
  )
}


// ─────────────────────────────────────────────────────────────────────────────
// Discarding
// ─────────────────────────────────────────────────────────────────────────────

export interface RegenerateConfirmDialogProps {
  open: boolean
  onConfirm: () => void
  /** The safe exit: cancel, Esc and the backdrop all land here. */
  onCancel: () => void
}

/**
 * The question regenerating asks, in the words pattern 4 of the export's
 * `patterns.md` asks for: the title names the consequence, the body says
 * exactly what is lost, and the confirm repeats the verb.
 *
 * `critical` because it is irreversible — generation is not deterministic, so
 * the workout on screen cannot be got back — and the body says so rather than
 * leaving the frame to imply it. What it does *not* claim is that anything is
 * deleted: nothing was written, and a confirm that said "delete" would be
 * describing a different operation.
 */
export function RegenerateConfirmDialog({
  open,
  onConfirm,
  onCancel,
}: RegenerateConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      critical
      title="Discard this workout?"
      confirmLabel="Discard and regenerate"
      cancelLabel="Keep it"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      This workout has not been saved, so nothing is lost from your history. It
      is gone from here, though: generating again composes a new one, and this
      one cannot be brought back.
    </ConfirmDialog>
  )
}
