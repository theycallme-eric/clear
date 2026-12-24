import * as hyrox from './gallery-hyrox'
/**
 * DS-07 — the app-composed half of the gallery, part by part and state by
 * state.
 *
 * This file is the register REQ-029's last criterion rests on: *adding a
 * component to DS-04 or DS-05 without adding it to the gallery fails review*.
 * `gallery-registry.test.tsx` reads every component `src/ui/` exports and
 * requires each one to appear here, or to be recorded there as belonging to
 * another requirement with the reason written down. The gate is a test, not a
 * habit — an app-owned component nobody framed makes the suite red.
 *
 * Each entry lists the states a reviewer has to be able to see. A specimen is a
 * component rather than an element so a state that only exists through
 * interaction — a chosen option, an open modal, a queued toast — can own the
 * state that produces it.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { EquipmentSummary } from '../ui/equipment-summary'
import { MovementGroupHeader, MovementIdentity, MovementList } from '../ui/movement-presentation'
import { PreparationGuide } from '../ui/preparation-guide'
import { CountdownBar, StructureBadge } from '../ui/workout-chrome'
import { TrainingProgressReport } from '../ui/training-progress-report'
import { WorkoutExperiencePresentationProvider } from '../ui/workout-experience-presentation'
import type { GallerySamplePresentation } from './gallery-refinement-runtime'
import { EMPTY_DRAFT } from '../state/onboarding'


import {
  ArrowLeft,
  Button,
  Checkbox,
  Chip,
  Clock,
  Crosshair,
  Gauge,
  IconButton,
  Input,
  Target,
} from '../design-system/index'
import {
  applyAppearance,
  DEFAULT_SKIN,
  type AppearanceChoice,
} from '../state/appearance'
import type { ConditioningScore, ScoreComparison } from '../state/conditioning'
import type { DeloadSuggestion } from '../state/deload'
import type { PreparedTarget } from '../state/v4-accepted-target'
import { createError, ErrorCode, type AppError } from '../state/errors'
import {
  BESTS_LABEL_COMPETITIVE,
  BESTS_LABEL_DELOAD,
  COMPARISON_LABEL_COMPETITIVE,
  COMPARISON_LABEL_DELOAD,
  DELOAD_NOTE,
  FIRST_ATTEMPT_NOTE,
  NO_RUNS_NOTE,
  type FavoriteProgression,
} from '../state/favorite-progression'
import type { FavoriteEntry } from '../state/favorites'
import type { HistoryEntry } from '../state/history'
import type { WeekDay } from '../state/home'
import { MOOD_SCALE } from '../state/mood'
import type { BlockDetailView, SectionDetailView } from '../state/session-detail'
import type { LadderRung } from '../state/ladder'
import { toastQueue } from '../state/toasts'
import {
  viewEmpty,
  viewError,
  viewLoading,
  viewReady,
  type ViewState,
} from '../state/view-state'
import { ActionGlow } from '../ui/action-glow'
import { AppDialog } from '../ui/app-dialog'
import { AppearancePicker } from '../ui/appearance-picker'
import { AtmosphereLayer } from '../ui/atmosphere'
import { ConfirmDialog, ErrorDialog } from '../ui/blocking-dialog'
import { Card, CardActions } from '../ui/card'
import { CheckboxGroup } from '../ui/checkbox-group'
import { CollapsibleSection } from '../ui/collapsible-section'
import {
  ActionGroup,
  ActionRow,
  ListFrame,
  ListMessage,
  ListRow,
  MetricFrame,
  MetricGrid,
  PhoneFooter,
  SummaryFact,
  SummaryFacts,
  TabBand,
} from '../ui/composition'
import { ConditioningScoreLine } from '../ui/conditioning-score'
import { DeloadBanner } from '../ui/deload-banner'
import {
  LoadSuggestionButton,
  LoadSuggestionDialog,
  LoadSuggestionsStatus,
} from '../ui/load-suggestion'
import { FavoriteList, FavoriteListItem } from '../ui/favorite-list'
import { FeelingRow } from '../ui/feeling-row'
import { SetEffortChoice, SetEffortReading, type SetEffort } from '../ui/set-effort'
import { FavoriteProgressionCard } from '../ui/favorite-progression'
import { Heading, HeadingSection } from '../ui/Heading'
import { HistoryList, WorkoutListItem } from '../ui/history-list'
import { LadderRungs } from '../ui/ladder-rungs'
import { MoodReading } from '../ui/mood'
import { MovementCountdown } from '../ui/movement-countdown'
import { WorkoutMenu } from '../ui/workout-chrome'
import { Select } from '../ui/select'
import {
  LoggedSetTable,
  SessionProvenance,
  SessionSectionCard,
  StructureResultBadge,
} from '../ui/session-detail'
import { ToastHost } from '../ui/toast-host'
import { ErrorView, LoadingView, ViewStateSwitch } from '../ui/view-state'
import { WeekStrip } from '../ui/week-strip'
import { PhosphorEchoFrame, PhosphorEchoGlyph, PhosphorEchoText } from '../ui/phosphor-echo'
import { CrtField } from '../ui/crt-field/crt-field'
import {
  setVisualEffects,
  useVisualEffects,
  VisualEffectsProvider,
} from '../state/visual-effects'
import type { AtmosphereLevel } from '../app/atmosphere'
import { ATMOSPHERE_LABELS, ATMOSPHERE_LEVELS } from './gallery-atmosphere'
import { LiveMovementIdentity, ReviewMovementInRounds, ReviewMovementStandalone } from './gallery-comparisons'
import { GalleryUrgency, LiveFlow } from './gallery-refinement-flow'
import { GalleryFullSectionHeader, GallerySectionHeader } from './gallery-refinement-scenes'
import { CountdownDisplay } from '../ui/timer-display'
import { GalleryQuantity, GalleryTimedLog, GalleryTimedFlow, GalleryLadderCompletion, GalleryLoggingOverlay, GalleryLadderPrescription, GalleryCountdownUrgency } from './gallery-timed-fixtures'


/** One reviewable state of one part. */
export interface GallerySpecimen {
  /** The state, named the way the component's own props name it. */
  state: string
  /** What the reviewer is looking for, when the frame does not say it. */
  note?: string
  Render: () => ReactNode
}

/** One app-composed part and its registered review states. */
export interface GalleryEntry {
  /** Exported component name — what the coverage gate matches on. */
  component: string
  /** Human-readable heading when a registered comparison needs a plain name. */
  title?: string
  /** The DAG node that owns it. */
  requirement: string
  /** Module path, so a reviewer can go and read it. */
  module: string
  /** One line on what the part is for. */
  summary: string
  specimens: readonly GallerySpecimen[]
}

// A fixed sample id: the gallery shows where a requestId lands, and a value
// that changed on every render would be a moving part in a review surface.
const SAMPLE_REQUEST_ID = 'req_sample_a1b2c3'

const SAMPLE_ERROR: AppError = createError(ErrorCode.GENERATION_FAILED)
const SAMPLE_ERROR_WITH_ID: AppError = createError(ErrorCode.NETWORK_TIMEOUT, {
  requestId: SAMPLE_REQUEST_ID,
})

// ─────────────────────────────────────────────────────────────────────────────
// DS-04a — Card
// ─────────────────────────────────────────────────────────────────────────────

function CardBody() {
  return (
    <HeadingSection>
      <Heading>Lower body · strength</Heading>
      <p>Five sections, 42 minutes, one piece of equipment you have.</p>
    </HeadingSection>
  )
}

function CardDefault() {
  return (
    <Card>
      <CardBody />
    </Card>
  )
}

function CardWithActions() {
  return (
    <Card>
      <CardBody />
      <div className="clr-row clr-dev-gallery__row">
        <Chip selected>Gym</Chip>
        <Chip>Home</Chip>
        <Button variant="primary">Start</Button>
      </div>
    </Card>
  )
}

function CardEmpty() {
  return <Card />
}

function CardActionsForwardOnly() {
  return (
    <CardActions>
      <Button>Continue</Button>
    </CardActions>
  )
}

function CardActionsBackAndForward() {
  return (
    <CardActions>
      <Button variant="secondary">Back</Button>
      <Button>Continue</Button>
    </CardActions>
  )
}

function ActionGroupPaired() {
  return (
    <ActionGroup>
      <Button variant="primary">Save rest day</Button>
      <Button variant="quiet">Cancel</Button>
    </ActionGroup>
  )
}

function ActionGroupLongLabels() {
  return (
    <ActionGroup>
      <Button variant="secondary">Use this suggestion for today</Button>
      <Button variant="quiet">Dismiss until tomorrow</Button>
    </ActionGroup>
  )
}

function ActionRowSingle() {
  return (
    <ActionRow>
      <Button variant="primary">Continue</Button>
    </ActionRow>
  )
}

function ActionRowPaired() {
  return (
    <ActionRow>
      <Button variant="secondary">Back</Button>
      <Button variant="primary">Continue</Button>
    </ActionRow>
  )
}

function ListFramePopulated() {
  return (
    <ListFrame>
      <ListRow>Monday · Full body</ListRow>
      <ListRow>Wednesday · Lower body</ListRow>
    </ListFrame>
  )
}

function ListFrameEmpty() {
  return <ListFrame>No sessions logged.</ListFrame>
}

function ListMessageTitleOnly() {
  return <ListMessage title="No sessions logged" />
}

function ListMessageWithGuidance() {
  return (
    <ListMessage
      title="No sessions logged"
      message="Generated workouts appear here after they are saved."
    />
  )
}

function ListRowPlain() {
  return <ListRow>Monday · Full body</ListRow>
}

function ListRowAction() {
  return (
    <ListRow>
      <Button variant="quiet">Open Monday session</Button>
    </ListRow>
  )
}

function TabBandShort() {
  return <TabBand>Recent · Favorites</TabBand>
}

function TabBandWithRail() {
  return (
    <TabBand>
      <div className="clr-rail">Recent · Favorites · Progress</div>
    </TabBand>
  )
}

function MetricGridFacts() {
  return (
    <MetricGrid>
      <MetricFrame>
        <span className="label">Goal</span>
        <strong>Strength</strong>
      </MetricFrame>
      <MetricFrame>
        <span className="label">Duration</span>
        <strong>45 min</strong>
      </MetricFrame>
    </MetricGrid>
  )
}

function MetricGridOddCount() {
  return (
    <MetricGrid>
      <MetricFrame>
        <span className="label">Duration</span>
        <strong>32 min</strong>
      </MetricFrame>
      <MetricFrame>
        <span className="label">Streak</span>
        <strong>4 days</strong>
      </MetricFrame>
      <MetricFrame>
        <span className="label">Movements</span>
        <strong>7</strong>
      </MetricFrame>
    </MetricGrid>
  )
}

function summaryFactsExample(widest: boolean) {
  return (
    <SummaryFacts aria-label="Workout facts">
      <SummaryFact glyph={<Clock size={16} />} term="Duration" termHidden>
        {widest ? '120 min' : '45 min'}
      </SummaryFact>
      <SummaryFact glyph={<Target size={16} />} term="Anchor" termHidden>
        {widest ? 'Full body' : 'Power'}
      </SummaryFact>
      <SummaryFact glyph={<Gauge size={16} />} term="Intensity">
        {widest ? '10 of 10' : '7 of 10'}
      </SummaryFact>
      {widest && (
        <>
          <SummaryFact glyph={<Crosshair size={16} />} term="Goal">
            Active recovery
          </SummaryFact>
          <SummaryFact term="Movements">9</SummaryFact>
        </>
      )}
    </SummaryFacts>
  )
}

function MetricFrameLoading() {
  return (
    <MetricGrid>
      <MetricFrame>
        <span className="label">Streak</span>
        <strong>Reading your streak…</strong>
      </MetricFrame>
    </MetricGrid>
  )
}

function PhoneFooterSingle() {
  return (
    <PhoneFooter>
      <Button variant="primary">Generate workout</Button>
    </PhoneFooter>
  )
}

function PhoneFooterPaired() {
  return (
    <PhoneFooter>
      <ActionRow>
        <Button variant="secondary">Back</Button>
        <Button variant="primary">Save</Button>
      </ActionRow>
    </PhoneFooter>
  )
}

function CheckboxGroupUnselected() {
  return (
    <CheckboxGroup legend="Equipment">
      <Checkbox label="Dumbbells" checked={false} onChange={noop} />
      <Checkbox label="Kettlebells" checked={false} onChange={noop} />
    </CheckboxGroup>
  )
}

function CheckboxGroupSelected() {
  return (
    <CheckboxGroup legend="Equipment">
      <Checkbox label="Dumbbells" checked onChange={noop} />
      <Checkbox label="Kettlebells" checked={false} onChange={noop} />
    </CheckboxGroup>
  )
}

// REQ-011's regression frame: a non-interactive chamfered card wrapping an
// input that holds focus. The ring belongs to the input; the card's border
// stays single. preventScroll keeps the gallery where the reviewer left it.
function CardWrappingFocusedInput() {
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    frame.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [])

  return (
    <div ref={frame}>
      <Card data-specimen="card-focused-input">
        <Input label="Session name" defaultValue="Lower body · strength" />
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// REQ-006 — unit-field fit through the public Input `unit` (src/styles/fields.css)
// ─────────────────────────────────────────────────────────────────────────────

// The public Input card's narrow unit field, with its props: a 160px basis
// (written in tokens), the `kg` cap and the invalid state's warning glyph.
const SPECIMEN_UNIT_BASIS = 'calc(var(--spacing-1400) + var(--spacing-700))'

function UnitFieldRow({ children }: { children: ReactNode }) {
  return (
    <div className="clr-row" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
      {children}
    </div>
  )
}

function UnitFieldPublicSpecimen() {
  return (
    <UnitFieldRow>
      <Input
        label="Load"
        defaultValue="9O"
        unit="kg"
        errorText="Enter a number, like 90"
        style={{ flex: `0 1 ${SPECIMEN_UNIT_BASIS}` }}
      />
    </UnitFieldRow>
  )
}

function UnitFieldMinutes() {
  return <Input label="Time available" type="number" defaultValue="45" unit="minutes" />
}

function UnitFieldMinutesInvalid() {
  return (
    <Input
      label="Time available"
      type="number"
      defaultValue="0"
      unit="minutes"
      errorText="Enter at least 1 minute"
    />
  )
}

function UnitFieldMinutesNarrow() {
  return (
    <UnitFieldRow>
      <Input
        label="Time available"
        type="number"
        defaultValue="45"
        unit="minutes"
        style={{ flex: `0 1 ${SPECIMEN_UNIT_BASIS}` }}
      />
    </UnitFieldRow>
  )
}

function UnitFieldRepsDisabled() {
  return <Input label="Reps" type="number" defaultValue="12" unit="reps" disabled />
}

// ─────────────────────────────────────────────────────────────────────────────
// HIST-01 — history rows and chronology
// ─────────────────────────────────────────────────────────────────────────────

const SAMPLE_HISTORY_SESSION: HistoryEntry = {
  kind: 'session',
  key: 'session:gallery-completed',
  id: 'gallery-completed',
  day: '2026-09-22',
  title: 'Lower-body strength',
  focus: 'lower_body',
  status: 'completed',
  durationMins: 42,
  requestedMins: 45,
  intensity: 7,
  mood: 4,
}

const SAMPLE_HISTORY_PARTIAL: HistoryEntry = {
  kind: 'session',
  key: 'session:gallery-partial',
  id: 'gallery-partial',
  day: '2026-09-18',
  title: 'Upper-body volume',
  focus: 'upper_body',
  status: 'partial',
  durationMins: 18,
  requestedMins: 40,
  intensity: 6,
  mood: null,
}

const SAMPLE_HISTORY_REST: HistoryEntry = {
  kind: 'rest',
  key: 'rest:2026-09-19',
  from: '2026-09-19',
  to: '2026-09-21',
  days: 3,
}

function WorkoutListItemCompleted() {
  return <WorkoutListItem entry={SAMPLE_HISTORY_SESSION} />
}

function WorkoutListItemRest() {
  return <WorkoutListItem entry={SAMPLE_HISTORY_REST} />
}

function HistoryListMixed() {
  return (
    <HistoryList
      entries={[SAMPLE_HISTORY_SESSION, SAMPLE_HISTORY_REST, SAMPLE_HISTORY_PARTIAL]}
      label="Workout history"
    />
  )
}

function HistoryListEmpty() {
  return <HistoryList entries={[]} label="Workout history" />
}

// ─────────────────────────────────────────────────────────────────────────────
// FAV-01 — favorites rows
// ─────────────────────────────────────────────────────────────────────────────

const SAMPLE_FAVORITE: FavoriteEntry = {
  key: 'favorite:gallery-restorable',
  id: 'gallery-restorable',
  title: 'Lower-body strength',
  focus: 'lower_body',
  meta: 'Lower body · 45 min · Intensity 7/10',
  timesCompleted: 4,
  lastCompleted: 'Tue 22 Sep 2026',
  restorable: true,
}

const SAMPLE_FAVORITE_NEW: FavoriteEntry = {
  ...SAMPLE_FAVORITE,
  key: 'favorite:gallery-unperformed',
  id: 'gallery-unperformed',
  title: 'Power ladder',
  focus: 'power',
  meta: 'Power · 20 min · Intensity 9/10',
  timesCompleted: 0,
  lastCompleted: null,
}

/** The acceptance criterion about an older contract, as the card states it. */
const SAMPLE_FAVORITE_OUTDATED: FavoriteEntry = {
  ...SAMPLE_FAVORITE,
  key: 'favorite:gallery-outdated',
  id: 'gallery-outdated',
  title: 'Full-body circuit',
  focus: 'full_body',
  meta: 'Full body · 30 min · Intensity 5/10',
  restorable: false,
}

const noop = () => {}

function FavoriteListItemRestorable() {
  return <FavoriteListItem entry={SAMPLE_FAVORITE} onStart={noop} onRemove={noop} />
}

function FavoriteListItemNeverCompleted() {
  return <FavoriteListItem entry={SAMPLE_FAVORITE_NEW} onStart={noop} onRemove={noop} />
}

function FavoriteListItemOutdated() {
  return (
    <FavoriteListItem entry={SAMPLE_FAVORITE_OUTDATED} onStart={noop} onRemove={noop} />
  )
}

function FavoriteListItemRemoving() {
  return (
    <FavoriteListItem entry={SAMPLE_FAVORITE} onStart={noop} onRemove={noop} removing />
  )
}

function FavoriteListPopulated() {
  return (
    <FavoriteList
      entries={[SAMPLE_FAVORITE, SAMPLE_FAVORITE_NEW, SAMPLE_FAVORITE_OUTDATED]}
      label="Favorites"
      onStart={noop}
      onRemove={noop}
    />
  )
}

function FavoriteListEmpty() {
  return <FavoriteList entries={[]} label="Favorites" onStart={noop} onRemove={noop} />
}

/**
 * FAV-02's repeat surface, stated as the view model rather than derived from
 * fixtures: the gallery frames what the card renders, and the derivation has its
 * own unit tests.
 */
const SAMPLE_PROGRESSION: FavoriteProgression = {
  runCount: 3,
  framing: 'competitive',
  lastRunOn: 'Tue 15 Sep 2026',
  lastRunHeadline: 'For time 06:23 · AMRAP 8 rounds + 4 reps',
  bests: [
    {
      key: 'time:1.0',
      kind: 'time',
      label: 'Conditioning · FOR TIME',
      display: '06:23',
      value: 383,
      setOn: 'Tue 15 Sep 2026',
      sessionId: 'run-3',
      workoutTitle: 'Engine builder',
      runCount: 3,
      fromLastRun: true,
    },
    {
      key: 'rounds:2.0',
      kind: 'rounds',
      label: 'Finisher · AMRAP',
      display: '9 rounds',
      value: 9,
      setOn: 'Tue 8 Sep 2026',
      sessionId: 'run-2',
      workoutTitle: 'Engine builder',
      runCount: 3,
      fromLastRun: false,
    },
  ],
  lastWeights: [
    {
      key: 'weight:back-squat:barbell',
      label: 'back squat',
      display: '102.5 kg',
      setOn: 'Tue 15 Sep 2026',
    },
  ],
  history: [
    {
      key: 'run-3',
      on: 'Tue 15 Sep 2026',
      headline: 'For time 06:23 · AMRAP 8 rounds',
      holdsBest: true,
    },
    {
      key: 'run-2',
      on: 'Tue 8 Sep 2026',
      headline: 'For time 06:35 · AMRAP 9 rounds',
      holdsBest: true,
    },
    {
      key: 'run-1',
      on: 'Tue 1 Sep 2026',
      headline: 'For time 06:40 · AMRAP 7 rounds',
      holdsBest: false,
    },
  ],
  deltas: [
    {
      key: 'time:1.0',
      kind: 'time',
      label: 'Conditioning · FOR TIME',
      current: '06:23',
      previous: '06:35',
      direction: 'better',
      change: '12s faster',
      against: 'vs Tue 8 Sep 2026',
    },
    {
      key: 'rounds:2.0',
      kind: 'rounds',
      label: 'Finisher · AMRAP',
      current: '8 rounds + 4 reps',
      previous: '9 rounds',
      direction: 'worse',
      change: '1 round fewer',
      against: 'vs Tue 8 Sep 2026',
    },
    {
      key: 'weight:back-squat:barbell',
      kind: 'weight',
      label: 'back squat',
      current: '102.5 kg',
      previous: '100 kg',
      direction: 'better',
      change: '2.5 kg heavier',
      against: 'vs Tue 8 Sep 2026',
    },
  ],
  bestsLabel: BESTS_LABEL_COMPETITIVE,
  comparisonLabel: COMPARISON_LABEL_COMPETITIVE,
  note: null,
}

const SAMPLE_PROGRESSION_DELOAD: FavoriteProgression = {
  ...SAMPLE_PROGRESSION,
  framing: 'deload',
  deltas: SAMPLE_PROGRESSION.deltas.map((delta) => ({ ...delta, direction: 'unjudged' })),
  bestsLabel: BESTS_LABEL_DELOAD,
  comparisonLabel: COMPARISON_LABEL_DELOAD,
  note: DELOAD_NOTE,
}

const SAMPLE_PROGRESSION_FIRST: FavoriteProgression = {
  ...SAMPLE_PROGRESSION,
  runCount: 1,
  lastRunOn: 'Tue 1 Sep 2026',
  lastRunHeadline: 'For time 06:40',
  bests: [
    {
      ...SAMPLE_PROGRESSION.bests[0],
      display: '06:40',
      value: 400,
      setOn: 'Tue 1 Sep 2026',
      sessionId: 'run-1',
      runCount: 1,
    },
  ],
  history: [{ ...SAMPLE_PROGRESSION.history[2], holdsBest: true }],
  deltas: [],
  comparisonLabel: null,
  note: FIRST_ATTEMPT_NOTE,
}

const SAMPLE_PROGRESSION_NONE: FavoriteProgression = {
  runCount: 0,
  framing: 'competitive',
  lastRunOn: null,
  lastRunHeadline: null,
  bests: [],
  lastWeights: [],
  history: [],
  deltas: [],
  bestsLabel: BESTS_LABEL_COMPETITIVE,
  comparisonLabel: null,
  note: NO_RUNS_NOTE,
}

function FavoriteProgressionCardThreeRuns() {
  return <FavoriteProgressionCard progression={SAMPLE_PROGRESSION} timesCompleted={3} />
}

function FavoriteProgressionCardFirstRun() {
  return (
    <FavoriteProgressionCard progression={SAMPLE_PROGRESSION_FIRST} timesCompleted={1} />
  )
}

function FavoriteProgressionCardDeload() {
  return (
    <FavoriteProgressionCard progression={SAMPLE_PROGRESSION_DELOAD} timesCompleted={3} />
  )
}

function FavoriteProgressionCardNeverCompleted() {
  return (
    <FavoriteProgressionCard progression={SAMPLE_PROGRESSION_NONE} timesCompleted={0} />
  )
}

const SAMPLE_WEEK: readonly WeekDay[] = [
  { day: '2026-09-21', reason: null, initial: 'M', weekday: 'Monday', state: 'workout', isToday: false },
  { day: '2026-09-22', reason: 'rest', initial: 'T', weekday: 'Tuesday', state: 'rest', isToday: false },
  { day: '2026-09-23', reason: null, initial: 'W', weekday: 'Wednesday', state: 'workout', isToday: false },
  { day: '2026-09-24', reason: 'vacation', initial: 'T', weekday: 'Thursday', state: 'rest', isToday: false },
  { day: '2026-09-25', reason: null, initial: 'F', weekday: 'Friday', state: 'workout', isToday: true },
  { day: '2026-09-26', reason: null, initial: 'S', weekday: 'Saturday', state: 'upcoming', isToday: false },
  { day: '2026-09-27', reason: null, initial: 'S', weekday: 'Sunday', state: 'upcoming', isToday: false },
]

function WeekStripMixed() {
  return <WeekStrip days={SAMPLE_WEEK} label="This week" />
}

function WeekStripRestWeek() {
  return (
    <WeekStrip
      days={SAMPLE_WEEK.map((day) => ({
        ...day,
        state: day.state === 'upcoming' ? 'upcoming' : 'rest',
      }))}
      label="Rest week"
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// HIST-01 — session detail readings
// ─────────────────────────────────────────────────────────────────────────────

const SAMPLE_DETAIL_BLOCK: BlockDetailView = {
  id: 'gallery-detail-block',
  identity: {
    label: 'CIRCUIT',
    format: 'CIRCUIT',
    detail: '4 ROUNDS',
    repScheme: null,
    glyph: 'Circuit',
  },
  scored: true,
  outcome: [
    { label: 'Rounds', value: '4 of 4' },
    { label: 'Elapsed', value: '08:12' },
  ],
  perceivedEffort: '8 of 10',
  // The build's timed read model (TASK-031); this sample records neither.
  effort: null,
  movementActuals: [],
  notes: 'Moved cleanly through the final round.',
  exercises: [
    {
      id: 'gallery-detail-exercise',
      name: 'Back squat',
      prescription: '3 × 8',
      equipment: 'Barbell',
      status: 'completed',
      statusLabel: 'Done',
      lineage: 'prescribed',
      lineageLabel: null,
      sets: [
        {
          key: 'gallery-detail-set',
          setNumber: 1,
          isWarmup: false,
          reps: '8 reps',
          weight: '60 kg',
          rpe: 'RPE 8',
          effort: null,
          duration: null,
          distance: null,
        },
      ],
    },
  ],
}

const SAMPLE_DETAIL_SECTION: SectionDetailView = {
  id: 'gallery-detail-section',
  title: 'Primary work',
  type: 'primary_lift',
  blocks: [SAMPLE_DETAIL_BLOCK],
}

function SessionProvenancePerformed() {
  return (
    <SessionProvenance
      provenance={{ kind: 'performed', label: 'As performed', asOf: '24 Sep 2026, 09:00' }}
    />
  )
}

function SessionProvenanceUnresolved() {
  return (
    <SessionProvenance
      provenance={{ kind: 'intended_at_start', label: 'As intended at start', asOf: null }}
    />
  )
}

function StructureResultBadgeScored() {
  return <StructureResultBadge block={SAMPLE_DETAIL_BLOCK} />
}

function StructureResultBadgeUnscored() {
  return (
    <StructureResultBadge
      block={{
        ...SAMPLE_DETAIL_BLOCK,
        scored: false,
        outcome: [],
        perceivedEffort: null,
        notes: null,
      }}
    />
  )
}

function LoggedSetTableRecorded() {
  return (
    <LoggedSetTable
      sets={SAMPLE_DETAIL_BLOCK.exercises[0].sets}
      label="Sets logged for back squat"
    />
  )
}

function LoggedSetTableEmpty() {
  return <LoggedSetTable sets={[]} label="Sets logged for back squat" />
}

function SessionSectionCardExpanded() {
  return <SessionSectionCard section={SAMPLE_DETAIL_SECTION} />
}

function SessionSectionCardCollapsed() {
  return (
    <SessionSectionCard
      section={{ ...SAMPLE_DETAIL_SECTION, id: 'gallery-detail-section-collapsed', title: 'Primary work — collapsed example' }}
      defaultExpanded={false}
    />
  )
}

function MoodReadingRecorded() {
  return <MoodReading step={MOOD_SCALE[3]} />
}

function MoodReadingUnanswered() {
  return <MoodReading step={null} />
}

function FeelingRowUnanswered() {
  const [value, setValue] = useState<number | null>(null)
  return <FeelingRow value={value} onChange={setValue} />
}

function FeelingRowChosen() {
  const [value, setValue] = useState<number | null>(4)
  return <FeelingRow value={value} onChange={setValue} />
}

function SetEffortUnanswered() {
  const [value, setValue] = useState<SetEffort | null>(null)
  return <SetEffortChoice setNumber={2} value={value} onChange={setValue} />
}

function SetEffortChosen() {
  const [value, setValue] = useState<SetEffort | null>('too_hard')
  return <SetEffortChoice setNumber={2} value={value} onChange={setValue} />
}

function SetEffortReadingAnswered() {
  return <SetEffortReading value="about_right" />
}

function SetEffortReadingUnanswered() {
  return <SetEffortReading value={null} />
}

const SAMPLE_CONDITIONING_SCORE: ConditioningScore = {
  format: 'amrap',
  unit: 'reps_per_minute',
  value: 12.5,
  completedUnderCap: null,
  label: '12.5 reps/min',
}

const SAMPLE_SCORE_COMPARISON: ScoreComparison = {
  current: SAMPLE_CONDITIONING_SCORE,
  best: {
    ...SAMPLE_CONDITIONING_SCORE,
    value: 11.8,
    label: '11.8 reps/min',
  },
  bestDate: '2026-09-17',
  attempts: 3,
  direction: 'ahead',
  delta: 0.7,
  isBest: true,
  label: 'Previous best 11.8 reps/min',
}

function ConditioningScoreWithoutComparison() {
  return <ConditioningScoreLine score={SAMPLE_CONDITIONING_SCORE} />
}

function ConditioningScoreWithComparison() {
  return (
    <ConditioningScoreLine
      score={SAMPLE_CONDITIONING_SCORE}
      comparison={SAMPLE_SCORE_COMPARISON}
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// OVR-04 — DeloadBanner
// ─────────────────────────────────────────────────────────────────────────────

/** D1, the single-lift stall: the reason names the lift, the count and the RPE. */
const SAMPLE_DELOAD_SUGGESTION: DeloadSuggestion = {
  trigger: {
    id: 'D1',
    scope: 'movement',
    exerciseId: 'e0000001-0000-4000-8000-000000000000',
    reason: 'Your last 3 back squat sessions stalled at RPE 9+.',
  },
  triggers: [
    {
      id: 'D1',
      scope: 'movement',
      exerciseId: 'e0000001-0000-4000-8000-000000000000',
      reason: 'Your last 3 back squat sessions stalled at RPE 9+.',
    },
  ],
  scope: 'movement',
  exerciseId: 'e0000001-0000-4000-8000-000000000000',
  reason: 'Your last 3 back squat sessions stalled at RPE 9+.',
  key: 'D1:e0000001-0000-4000-8000-000000000000',
  dismissedSessionsAgo: null,
}

function DeloadBannerSuggested() {
  return (
    <DeloadBanner
      suggestion={SAMPLE_DELOAD_SUGGESTION}
      applied={false}
      onApply={() => {}}
      onDismiss={() => {}}
    />
  )
}

function DeloadBannerReturning() {
  return (
    <DeloadBanner
      suggestion={{ ...SAMPLE_DELOAD_SUGGESTION, dismissedSessionsAgo: 3 }}
      applied={false}
      onApply={() => {}}
      onDismiss={() => {}}
    />
  )
}

function DeloadBannerApplied() {
  return (
    <DeloadBanner
      suggestion={SAMPLE_DELOAD_SUGGESTION}
      applied
      onApply={() => {}}
      onDismiss={() => {}}
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// V4 TASK-014 — the suggested target's action (formerly OVR-01c's suggestion)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A supported prepared target: hold the demonstrated 25 lb per hand for a
 * three point row, 3 × 8–12 (gallery clear-workout-v4 UI-D04's example). The
 * number itself is the movement's target row; this is the action under it.
 */
const SAMPLE_TARGET: PreparedTarget = {
  key: 'section-2-block-0-exercise-0',
  exerciseId: 'three-point-row',
  equipment: 'dumbbells',
  name: 'three point row',
  contextKey: 'movement|three-point-row|dumbbells|accessory|standard|lb|range:8-12',
  suggested: { value: 25, unit: 'lb', per_hand: true },
  decision: {
    rule_version: 'v4-advisory-load.1',
    kind: 'hold',
    suggested: { value: 25, unit: 'lb', per_hand: true },
    evidence: {
      context_key: 'movement|three-point-row|dumbbells|accessory|standard|lb|range:8-12',
      source_revision: 3,
      digest: null,
    },
  },
  basis: 'decision',
}

function LoadSuggestionButtonSuggested() {
  return <LoadSuggestionButton target={SAMPLE_TARGET} override={null} onOpen={() => {}} />
}

function LoadSuggestionButtonOverridden() {
  return (
    <LoadSuggestionButton
      target={SAMPLE_TARGET}
      override={{ weight: 30, unit: 'lb' }}
      onOpen={() => {}}
    />
  )
}

function LoadSuggestionDialogSpecimen({
  label,
  override,
}: {
  label: string
  override: { weight: number; unit: 'lb' } | null
}) {
  return (
    <DialogTrigger label={label}>
      {(open, close) =>
        open && (
          <LoadSuggestionDialog
            open
            target={SAMPLE_TARGET}
            override={override}
            onClose={close}
            onOverride={() => {}}
            onClearOverride={() => {}}
          />
        )
      }
    </DialogTrigger>
  )
}

function LoadSuggestionDialogSuggested() {
  return <LoadSuggestionDialogSpecimen label="Your weight" override={null} />
}

function LoadSuggestionDialogOverridden() {
  return <LoadSuggestionDialogSpecimen label="Your weight, overridden" override={{ weight: 30, unit: 'lb' }} />
}

function LoadSuggestionsStatusLoading() {
  return <LoadSuggestionsStatus status="loading" />
}

function LoadSuggestionsStatusError() {
  return (
    <LoadSuggestionsStatus
      status="error"
      error={createError(ErrorCode.PERSISTENCE_READ_FAILED)}
      onRetry={() => {}}
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// DS-04b — Select
// ─────────────────────────────────────────────────────────────────────────────

const LOCATIONS = [
  { value: 'gym', label: 'Commercial gym' },
  { value: 'home', label: 'Home' },
  { value: 'hotel', label: 'Hotel gym' },
  { value: 'outdoor', label: 'Outdoors', disabled: true },
]

const UNCHOSEN = { value: '', label: 'Choose a location' }

function SelectDefault() {
  const [value, setValue] = useState('')

  return (
    <Select
      label="Location"
      options={[UNCHOSEN, ...LOCATIONS]}
      value={value}
      onChange={setValue}
    />
  )
}

function SelectChosen() {
  const [value, setValue] = useState('home')

  return (
    <Select
      label="Location"
      options={LOCATIONS}
      value={value}
      onChange={setValue}
    />
  )
}

function SelectWithHelper() {
  return (
    <Select
      label="Location"
      options={LOCATIONS}
      defaultValue="gym"
      helperText="Equipment comes from the location you pick."
    />
  )
}

function SelectRequired() {
  return (
    <Select label="Location" options={LOCATIONS} required defaultValue="gym" />
  )
}

function SelectInvalid() {
  return (
    <Select
      label="Location"
      options={[UNCHOSEN, ...LOCATIONS]}
      errorText="Pick a location before generating."
    />
  )
}

function SelectDisabled() {
  return (
    <Select label="Location" options={LOCATIONS} defaultValue="gym" disabled />
  )
}

function SelectGrouped() {
  return (
    <Select label="Structure" defaultValue="ladder">
      <optgroup label="Timed">
        <option value="amrap">AMRAP</option>
        <option value="emom">EMOM</option>
      </optgroup>
      <optgroup label="Load">
        <option value="ladder">Ladder</option>
        <option value="superset">Superset</option>
      </optgroup>
    </Select>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// DS-04c — CollapsibleSection
// ─────────────────────────────────────────────────────────────────────────────

function SectionContent() {
  return <p>Back squat · 4 × 6 at RPE 7 · 90s rest between sets.</p>
}

function CollapsedSection() {
  return (
    <CollapsibleSection label="Main lift — collapsed example">
      <SectionContent />
    </CollapsibleSection>
  )
}

function ExpandedSection() {
  return (
    <CollapsibleSection label="Main lift — expanded example" defaultExpanded>
      <SectionContent />
    </CollapsibleSection>
  )
}

function ControlledSection() {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="clr-stack clr-stack--tight">
      <Button onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Collapse from outside' : 'Expand from outside'}
      </Button>
      <CollapsibleSection
        label="Main lift — controlled example"
        expanded={expanded}
        onExpandedChange={setExpanded}
      >
        <SectionContent />
      </CollapsibleSection>
    </div>
  )
}

function NestedSection() {
  return (
    <CollapsibleSection label="Block A" defaultExpanded>
      <CollapsibleSection label="Superset 1" defaultExpanded>
        <SectionContent />
      </CollapsibleSection>
      <CollapsibleSection label="Superset 2">
        <SectionContent />
      </CollapsibleSection>
    </CollapsibleSection>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// DS-05 — Toast host
//
// The host is a singleton at the app root, so its specimens are triggers on the
// real queue rather than copies of it. Reviewing it means watching one toast at
// a time arrive at the bottom of this window, exactly where a screen's would.
// ─────────────────────────────────────────────────────────────────────────────

function ToastTrigger({ label, show }: { label: string; show: () => void }) {
  return <Button onClick={show}>{label}</Button>
}

function ToastInfo() {
  return (
    <ToastTrigger
      label="Show info toast"
      show={() => toastQueue.show({ variant: 'info', message: 'Draft saved.' })}
    />
  )
}

function ToastPositive() {
  return (
    <ToastTrigger
      label="Show positive toast"
      show={() =>
        toastQueue.show({ variant: 'positive', message: 'Session logged.' })
      }
    />
  )
}

function ToastNegative() {
  return (
    <ToastTrigger
      label="Show negative toast"
      show={() =>
        toastQueue.show({ variant: 'negative', message: SAMPLE_ERROR.message })
      }
    />
  )
}

function ToastWithAction() {
  return (
    <ToastTrigger
      label="Show toast with an action"
      show={() =>
        toastQueue.show({
          variant: 'positive',
          message: 'Favourite removed.',
          actionLabel: 'Undo',
          onAction: () => undefined,
        })
      }
    />
  )
}

function ToastWithRequestId() {
  return (
    <ToastTrigger
      label="Show failure with a request id"
      show={() =>
        toastQueue.show({
          variant: 'negative',
          message: SAMPLE_ERROR_WITH_ID.message,
          requestId: SAMPLE_REQUEST_ID,
          actionLabel: 'Retry',
          onAction: () => undefined,
        })
      }
    />
  )
}

function ToastQueued() {
  return (
    <ToastTrigger
      label="Queue three toasts"
      show={() => {
        toastQueue.show({ variant: 'info', message: 'First in line.' })
        toastQueue.show({ variant: 'positive', message: 'Second in line.' })
        toastQueue.show({ variant: 'negative', message: 'Third in line.' })
      }}
    />
  )
}

/**
 * The host itself, so the gallery frames the component and not only its
 * triggers. An empty queue renders nothing at all — the host's fourth state,
 * and one worth seeing stated rather than inferred from a blank frame.
 */
function ToastHostIdle() {
  return (
    <>
      <p>Renders nothing until a message arrives.</p>
      <ToastHost />
    </>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// DS-05 — Dialogs
// ─────────────────────────────────────────────────────────────────────────────

function DialogTrigger({
  label,
  children,
}: {
  label: string
  children: (open: boolean, close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button onClick={() => setOpen(true)}>{label}</Button>
      {children(open, () => setOpen(false))}
    </>
  )
}

function AppDialogPlain() {
  return (
    <DialogTrigger label="Open dialog">
      {(open, close) => (
        <AppDialog open={open} title="Swap exercise" onClose={close}>
          <p>
            Three alternatives train the same pattern with the equipment you
            have.
          </p>
        </AppDialog>
      )}
    </DialogTrigger>
  )
}

function AppDialogWithActions() {
  return (
    <DialogTrigger label="Open dialog with actions">
      {(open, close) => (
        <AppDialog
          open={open}
          title="Rest timer"
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button variant="primary" onClick={close}>
                Save
              </Button>
            </>
          }
        >
          <p>Ninety seconds between sets of the main lift.</p>
        </AppDialog>
      )}
    </DialogTrigger>
  )
}

function AppDialogCritical() {
  return (
    <DialogTrigger label="Open critical dialog">
      {(open, close) => (
        <AppDialog open={open} title="Abandon session" critical onClose={close}>
          <p>Every set logged so far is kept; the session is not.</p>
        </AppDialog>
      )}
    </DialogTrigger>
  )
}

function ConfirmDialogDefault() {
  return (
    <DialogTrigger label="Confirm an action">
      {(open, close) => (
        <ConfirmDialog
          open={open}
          title="Replace this workout"
          confirmLabel="Replace"
          onConfirm={close}
          onCancel={close}
        >
          <p>The generated session is discarded and rebuilt.</p>
        </ConfirmDialog>
      )}
    </DialogTrigger>
  )
}

function ConfirmDialogCritical() {
  return (
    <DialogTrigger label="Confirm something destructive">
      {(open, close) => (
        <ConfirmDialog
          open={open}
          title="Delete location"
          confirmLabel="Delete"
          critical
          onConfirm={close}
          onCancel={close}
        >
          <p>
            The location and its equipment list are removed. Past sessions keep
            their own record.
          </p>
        </ConfirmDialog>
      )}
    </DialogTrigger>
  )
}

function ErrorDialogWithRetry() {
  return (
    <DialogTrigger label="Show blocking failure">
      {(open, close) => (
        <ErrorDialog
          open={open}
          error={SAMPLE_ERROR_WITH_ID}
          onRetry={() => undefined}
          onDismiss={close}
        />
      )}
    </DialogTrigger>
  )
}

function ErrorDialogWithoutRetry() {
  return (
    <DialogTrigger label="Show failure with no retry">
      {(open, close) => (
        <ErrorDialog
          open={open}
          error={SAMPLE_ERROR}
          title="Session cannot be resumed"
          onDismiss={close}
        />
      )}
    </DialogTrigger>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// CORE-04 / DS-05 — the four-state contract's renderers
// ─────────────────────────────────────────────────────────────────────────────

function LoadingDefault() {
  return <LoadingView label="Generating session" />
}

function LoadingSlow() {
  // Threshold 0: the honest `slow` status, without a four-second wait for it.
  return <LoadingView label="Generating session" thresholdMs={0} />
}

function LoadingWithProgress() {
  return <LoadingView label="Reading history" value={3} max={7} />
}

function LoadingWithLines() {
  return (
    <LoadingView
      label="Generating session"
      lines={['Reading profile', 'Selecting structure', 'Balancing volume']}
    />
  )
}

function ErrorViewWithRetry() {
  return <ErrorView error={SAMPLE_ERROR} onRetry={() => undefined} />
}

function ErrorViewWithoutRetry() {
  return <ErrorView error={SAMPLE_ERROR} title="History didn't load" />
}

function ErrorViewWithRequestId() {
  return (
    <ErrorView
      error={SAMPLE_ERROR_WITH_ID}
      title="Generation failed"
      actionLabel="Try again"
      onRetry={() => undefined}
    />
  )
}

/** Content of its host card: the card keeps its own frame and bar. */
function ErrorViewInsideCard() {
  return (
    <Card heading="Recent workouts">
      <ErrorView
        error={SAMPLE_ERROR_WITH_ID}
        title="History didn't load"
        onRetry={() => undefined}
      />
    </Card>
  )
}

/** The swap dialog's failure: the dialog's own --brd is inherited above it. */
function ErrorViewInsideDialog() {
  return (
    <DialogTrigger label="Show failure in a dialog">
      {(open, close) => (
        <AppDialog open={open} title="Swap exercise" onClose={close}>
          <ErrorView
            error={SAMPLE_ERROR_WITH_ID}
            title="Alternatives didn't load"
            actionLabel="Try again"
            onRetry={() => undefined}
          />
        </AppDialog>
      )}
    </DialogTrigger>
  )
}

const SWITCH_STATES: readonly ViewState<readonly string[]>[] = [
  viewLoading(),
  viewEmpty(),
  viewError(SAMPLE_ERROR_WITH_ID),
  viewReady(['Back squat', 'Romanian deadlift']),
]

/** One status of the contract, through the real switch. */
function SwitchedView({ state }: { state: ViewState<readonly string[]> }) {
  return (
    <ViewStateSwitch
      state={state}
      loadingLabel="Reading history"
      empty={<p>No sessions logged yet.</p>}
      errorTitle="History didn't load"
      onRetry={() => undefined}
    >
      {(data) => (
        <ul>
          {data.map((item) => (
            <li key={item}>
              <p>{item}</p>
            </li>
          ))}
        </ul>
      )}
    </ViewStateSwitch>
  )
}

// All four side by side, from the closed union itself: the point of the specimen
// is that a view using the switch cannot render nothing, and a fifth status
// added to the union would appear here without anyone framing it.
const SWITCH_SPECIMENS: readonly GallerySpecimen[] = SWITCH_STATES.map(
  (state) => ({
    state: `status="${state.status}"`,
    Render: () => <SwitchedView state={state} />,
  }),
)

// ─────────────────────────────────────────────────────────────────────────────
// DS-06 — the one atmosphere
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The atmosphere, framed. The layer component is the app's own, unmodified:
 * only the dev stylesheet re-anchors its viewport-fixed position inside the
 * frame, so it can be reviewed beside the other specimens.
 */
function AtmosphereSpecimen({ level }: { level: AtmosphereLevel }) {
  return (
    <div className="clr-dev-gallery__atmosphere" data-atmosphere={level}>
      <AtmosphereLayer />
      <div className="clr-dev-gallery__atmosphere-content">
        <p>{ATMOSPHERE_LABELS[level]}</p>
        <Button variant="primary">Start</Button>
      </div>
    </div>
  )
}

// Built from the shipped list, which 0.14.3 reduced to one atmosphere.
const ATMOSPHERE_SPECIMENS: readonly GallerySpecimen[] = ATMOSPHERE_LEVELS.map(
  (level) => ({
    state: `data-atmosphere="${level}"`,
    Render: () => <AtmosphereSpecimen level={level} />,
  }),
)

// ─────────────────────────────────────────────────────────────────────────────
// Effects TASK-003 — Phosphor Echo on real components
// ─────────────────────────────────────────────────────────────────────────────

const ECHO_STACK_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-600)',
}

const ECHO_HEADER_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 'var(--spacing-400)',
}

/**
 * The round-3 composition on the app's own owners: the screen heading, the
 * framed back action, the outer Card and the CTA. Effect on and off is the
 * device's Visual effects choice, so the toggle here is that real setting.
 */
function PhosphorEchoRealComponentsView() {
  const { effectsEnabled } = useVisualEffects()

  return (
    <div style={ECHO_STACK_STYLE}>
      <Checkbox
        label="Visual effects"
        checked={effectsEnabled}
        onChange={(checked) => setVisualEffects(checked)}
      />
      <div data-echo-sample="header" style={ECHO_HEADER_STYLE}>
        <Heading style={{ margin: 0 }}>
          <PhosphorEchoText>Generate</PhosphorEchoText>
        </Heading>
        <PhosphorEchoFrame>
          <IconButton label="Back" icon={<ArrowLeft />} />
        </PhosphorEchoFrame>
      </div>
      <div data-echo-sample="card">
        <PhosphorEchoFrame>
          <Card heading="Workout selections">
            <p style={{ margin: 0 }}>Goal: Balanced</p>
            <p style={{ margin: 0 }}>Focus: Full body</p>
          </Card>
        </PhosphorEchoFrame>
      </div>
      <div data-echo-sample="cta">
        <PhosphorEchoFrame>
          <Button variant="primary">Generate Workout</Button>
        </PhosphorEchoFrame>
      </div>
    </div>
  )
}

/** One filled square, the same CSS size or not, in its own viewBox. */
const ECHO_GLYPHS = [
  { label: '24 in 0 0 24 24', size: 24, viewBox: '0 0 24 24', d: 'M0 0H24V24H0Z' },
  { label: '48 in 0 0 24 24', size: 48, viewBox: '0 0 24 24', d: 'M0 0H24V24H0Z' },
  { label: '48 in 0 0 240 240', size: 48, viewBox: '0 0 240 240', d: 'M0 0H240V240H0Z' },
] as const

/**
 * The same apparent softness and displacement whatever a target's size or
 * viewBox: the filter works in CSS px, never in a glyph's own units.
 */
function PhosphorEchoAcrossSizesView() {
  return (
    <div style={{ ...ECHO_HEADER_STYLE, justifyContent: 'flex-start', color: 'var(--interaction)' }}>
      {ECHO_GLYPHS.map(({ label, size, viewBox, d }) => (
        <span key={label} data-echo-sample={label}>
          <PhosphorEchoGlyph viewBox={viewBox} d={d}>
            <svg viewBox={viewBox} width={size} height={size} aria-hidden="true" focusable="false">
              <path d={d} fill="currentColor" fillOpacity={0.4} />
            </svg>
          </PhosphorEchoGlyph>
        </span>
      ))}
    </div>
  )
}

// The register is also mounted outside the app shell (its own test does), so
// each example resolves the same device policy the root does for itself.
function PhosphorEchoRealComponents() {
  return (
    <VisualEffectsProvider>
      <PhosphorEchoRealComponentsView />
    </VisualEffectsProvider>
  )
}

function PhosphorEchoAcrossSizes() {
  return (
    <VisualEffectsProvider>
      <PhosphorEchoAcrossSizesView />
    </VisualEffectsProvider>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Effects TASK-006 — the live atmosphere, Echo and CRT Glass field together
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The real layers in one frame: the live atmosphere, the Phosphor Echo on the
 * app's own owners and the CRT Glass field over both, as the root composes
 * them. The checkbox is the device's Visual effects setting: off removes the
 * field and the Echo, and leaves the atmosphere and the components as they are.
 */
function CrtFieldCompositionView({ still = false }: { still?: boolean }) {
  const { effectsEnabled, motionAllowed } = useVisualEffects()

  return (
    <div style={ECHO_STACK_STYLE}>
      <Checkbox
        label="Visual effects"
        checked={effectsEnabled}
        onChange={(checked) => setVisualEffects(checked)}
      />
      <div className="clr-dev-gallery__crt-frame" data-crt-sample={still ? 'still' : 'composition'}>
        <AtmosphereLayer />
        <div className="clr-dev-gallery__atmosphere-content">
          <div style={{ ...ECHO_HEADER_STYLE, alignSelf: 'stretch' }}>
            <Heading style={{ margin: 0 }}>
              <PhosphorEchoText>Generate</PhosphorEchoText>
            </Heading>
            <PhosphorEchoFrame>
              <IconButton label="Back" icon={<ArrowLeft />} />
            </PhosphorEchoFrame>
          </div>
          <PhosphorEchoFrame>
            <Card heading="Workout selections">
              <p style={{ margin: 0 }}>Goal: Balanced</p>
            </Card>
          </PhosphorEchoFrame>
          <PhosphorEchoFrame>
            <Button variant="primary">Generate Workout</Button>
          </PhosphorEchoFrame>
        </div>
        {effectsEnabled ? <CrtField motionAllowed={motionAllowed && !still} contained /> : null}
      </div>
    </div>
  )
}

function CrtFieldComposition() {
  return (
    <VisualEffectsProvider>
      <CrtFieldCompositionView />
    </VisualEffectsProvider>
  )
}

/** The same frame with the field's clocks paused, as reduced motion or a hidden tab hold them. */
function CrtFieldStill() {
  return (
    <VisualEffectsProvider>
      <CrtFieldCompositionView still />
    </VisualEffectsProvider>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// EXE-04a — the ladder's rungs, read-only and interactive
// ─────────────────────────────────────────────────────────────────────────────

/** `15-12-9-6-3`, as the rung list a block's `target_sequence` derives to. */
const SAMPLE_RUNGS: readonly LadderRung[] = [15, 12, 9, 6, 3].map(
  (target, index) => ({ number: index + 1, targets: [target] }),
)

/** Eleven rungs — more than a 375px screen holds, which is the rail's case. */
const LONG_LADDER: readonly LadderRung[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
].map((target, index) => ({ number: index + 1, targets: [target] }))

function MovementCountdownReady() {
  return <MovementCountdown seconds={30} movement="hollow body hold" />
}

function WorkoutMenuClosed() {
  return <WorkoutMenu onAbandon={() => undefined} />
}

function WorkoutMenuOpen() {
  return <WorkoutMenu onAbandon={() => undefined} defaultOpen />
}

function MovementCountdownInCard() {
  return (
    <Card>
      <MovementCountdown seconds={45} movement="side plank" />
    </Card>
  )
}

function LadderRungsReadOnly() {
  return <LadderRungs rungs={SAMPLE_RUNGS} unit="reps" label="Ladder" />
}

function LadderRungsClimbed() {
  return (
    <LadderRungs
      rungs={SAMPLE_RUNGS}
      unit="reps"
      label="Ladder"
      reached={SAMPLE_RUNGS.length}
    />
  )
}

function LadderRungsChoosable() {
  const [reached, setReached] = useState<number | null>(null)

  return (
    <LadderRungs
      rungs={SAMPLE_RUNGS}
      unit="reps"
      label="How far did you get?"
      reached={reached}
      onSelect={setReached}
    />
  )
}

function LadderRungsOverflowing() {
  const [reached, setReached] = useState<number | null>(9)

  return (
    <LadderRungs
      rungs={LONG_LADDER}
      unit="reps"
      label="How far did you get?"
      reached={reached}
      onSelect={setReached}
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SET-01 — AppearancePicker
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The picker is controlled, so a specimen supplies the choice — which is what
 * makes both of its states reviewable rather than only the reviewer's own.
 *
 * `persist: false` throughout, the stance the chrome's SkinSwitcher already
 * takes: looking at four skins in a row must not end up storing one as
 * somebody's preference. The skin still flips live, because that is the thing
 * to look at.
 */
function ReviewablePicker({ initial }: { initial: AppearanceChoice }) {
  const [choice, setChoice] = useState<AppearanceChoice>(initial)

  return (
    <AppearancePicker
      value={choice}
      onChange={(next) => {
        applyAppearance(next, { persist: false })
        setChoice(next)
      }}
    />
  )
}

function AppearancePickerDefault() {
  return <ReviewablePicker initial={DEFAULT_SKIN} />
}

function AppearancePickerChosenSkin() {
  return <ReviewablePicker initial="mono" />
}

// ─────────────────────────────────────────────────────────────────────────────
// The register
// ─────────────────────────────────────────────────────────────────────────────

const PROPOSED_EXPERIENCE: GallerySamplePresentation = {
  focusAction: 'text',
  guides: {warmup:{title:'Warm-up',minutes:4,movements:['Arm circles','Scapular push-ups']},cooldown:{title:'Cooldown',minutes:3,movements:['Chest stretch']}},
  suggestedLoads:{}, equipmentSetupDraft:EMPTY_DRAFT, showTrainingReport:true,
  report:[{movement:'Bicep curl',equipment:'Dumbbell',previous:'20 lb · 12 / 12 / 12',latest:'25 lb · 10 / 10 / 10',next:'25 lb · 3 × 8–12',evidence:'Synthetic comparison example'}],
}

function SharedMovementExample() {
  return <MovementIdentity name="Dumbbell thruster with a deliberately long movement name" ordinal="01" prescription="8 reps · 20–25 lb per hand" equipment="Dumbbell" counter="Set 1/3" />
}
function SharedMovementGroupExample() {
  return <MovementList label="Movements in one round"><li><MovementIdentity name="Dumbbell thruster" ordinal="01" prescription="8 reps" equipment="Dumbbell" /></li><li><MovementIdentity name="Mountain climber" ordinal="02" prescription="12 reps" equipment="Bodyweight" /></li></MovementList>
}
function SharedCountdownExample() {
  const [remaining,setRemaining] = useState(75)
  return <CountdownBar label="Rest after round 1" remainingSeconds={remaining} totalSeconds={90} onExtend={() => setRemaining(value => value+30)} onSkip={() => setRemaining(0)} />
}

export const GALLERY_ENTRIES: readonly GalleryEntry[] = [
  {
    component: 'PreparationSummary',
    requirement: 'REQ-005',
    module: 'src/ui/hyrox/PreparationSummary.tsx',
    summary: 'Race countdown with required session credit and an optional-only schedule.',
    specimens: [
      { state: 'Partial credit', Render: hyrox.PartialPreparation },
      { state: 'Optional only', Render: hyrox.OptionalPreparation },
    ],
  },
  {
    component: 'FolderTabCard',
    requirement: 'REQ-001',
    module: 'src/ui/folder-tabs.tsx',
    summary: 'Attached Plan, Workouts and Progress tabs, inset and full bleed, plus long labels.',
    specimens: [
      { state: 'Short labels', Render: hyrox.AttachedExamples },
      { state: 'Long labels and disabled tab', Render: hyrox.LongTabs },
    ],
  },
  {
    component: 'FolderTabs',
    requirement: 'REQ-001',
    module: 'src/ui/folder-tabs.tsx',
    summary: 'Keyboard navigation and disabled destinations.',
    specimens: [
      { state: 'Disabled destination', Render: hyrox.LongTabs },
      { state: 'Two to four destinations', Render: hyrox.AttachedExamples },
    ],
  },
  {
    component: 'PlanCalendar',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/PlanCalendar.tsx',
    summary: 'Open Day from the summary, month or week. Switch views with the centered date action.',
    specimens: [
      { state: 'Scheduled month', Render: hyrox.CalendarExample },
      { state: 'Week view', Render: hyrox.WeekExample },
    ],
  },
  {
    component: 'CivilDateField',
    requirement: 'REQ-004',
    module: 'src/ui/CivilDateField.tsx',
    summary: 'Pick a date inline. Performed dates stop at plan-local today. Schedule and race dates follow their own bounds.',
    specimens: [
      { state: 'Performed on', Render: hyrox.PerformedDate },
      { state: 'Future race', Render: hyrox.RaceDate },
    ],
  },
  {
    component: 'SegmentedChoice',
    requirement: 'REQ-003',
    module: 'src/ui/SegmentedChoice.tsx',
    summary: 'Two or three short choices in one frame. Selection moves the fill and reveals a check, immediately with reduced motion.',
    specimens: [
      { state: 'Activity', Render: hyrox.ActivityChoice },
      { state: 'Duration', Render: hyrox.DurationChoice },
      { state: 'Narrow trend activity', Render: hyrox.TrendChoice },
      { state: 'Weigh-in units', Render: hyrox.WeightChoice },
      { state: 'Locked duration', Render: hyrox.LockedDuration },
    ],
  },
  {
    component: 'MonthCalendar',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/MonthCalendar.tsx',
    summary: 'Seven-column month with assigned dates or an empty plan, type and completion marks.',
    specimens: [
      { state: 'Assigned dates', Render: hyrox.CalendarExample },
      { state: 'Empty plan', Render: hyrox.EmptyMonth },
    ],
  },
  {
    component: 'SessionRow',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/PlanCalendar.tsx',
    summary: 'Open a day from the weekly schedule.',
    specimens: [
      { state: 'Scheduled sessions', Render: hyrox.WeekExample },
      { state: 'Outside the plan', Render: hyrox.OutsideWeek },
    ],
  },
  {
    component: 'FlexiblePlan',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/FlexiblePlan.tsx',
    summary: 'Day with assigned prescriptions and editing.',
    specimens: [
      { state: 'Two sessions', Render: hyrox.DayExample },
      { state: 'Rest day', Render: hyrox.RestExample },
    ],
  },
  {
    component: 'DayPicker',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/DayPicker.tsx',
    summary: 'Choose a day from the date button.',
    specimens: [
      { state: 'Choose a date', Render: hyrox.PickerExample },
      { state: 'From a rest day', Render: hyrox.RestExample },
    ],
  },
  {
    component: 'DayEditDialog',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/DayEditDialog.tsx',
    summary: 'Stage day changes with Edit plan.',
    specimens: [
      { state: 'Edit assigned sessions', Render: hyrox.DayExample },
      { state: 'Add to a rest day', Render: hyrox.RestExample },
    ],
  },
  {
    component: 'RunPrescription',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/RunPrescription.tsx',
    summary: 'Authored distance and zone.',
    specimens: [
      { state: 'Distance and zone', Render: hyrox.RunExample },
      { state: 'Intervals and recovery', Render: hyrox.IntervalRun },
    ],
  },
  {
    component: 'WrittenWorkout',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/WrittenWorkout.tsx',
    summary: 'Strength movements and doses.',
    specimens: [
      { state: 'Standard duration', Render: hyrox.StrengthExample },
      { state: 'Short duration', Render: hyrox.ShortStrength },
    ],
  },
  {
    component: 'WorkoutLibrary',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/WorkoutLibrary.tsx',
    summary: 'Choose a focus, variation and duration.',
    specimens: [
      { state: 'Start with focus', Render: hyrox.LibraryExample },
      { state: 'Selected recipe', Render: hyrox.SelectedLibrary },
    ],
  },
  {
    component: 'RangeField',
    requirement: 'REQ-028',
    module: 'src/ui/hyrox/TrendControls.tsx',
    summary: 'Choose a rolling range or apply inclusive civil dates.',
    specimens: [
      { state: '60 days', Render: hyrox.PresetWindow },
      { state: 'Custom dates', Render: hyrox.CustomWindow },
    ],
  },
  {
    component: 'BodyWeight',
    requirement: 'REQ-032 / REQ-034',
    module: 'src/ui/hyrox/BodyWeight.tsx',
    summary: 'Log or edit one weight per day in lb or kg and compare measurements in pounds across the selected dates.',
    specimens: [
      { state: 'Mixed units and a gap', Render: hyrox.MixedWeights },
      { state: 'No readings', Render: hyrox.EmptyWeights },
    ],
  },
  {
    component: 'ExerciseLoads',
    requirement: 'REQ-031',
    module: 'src/ui/hyrox/ExerciseLoads.tsx',
    summary: 'Inspect compatible exercise loads with original units and separate name-only history.',
    specimens: [
      { state: 'Mixed units and name-only history', Render: () => <hyrox.StrengthSessions loads /> },
      { state: 'No exercise loads', Render: hyrox.EmptyStrength },
    ],
  },
  {
    component: 'StrengthTrends',
    requirement: 'REQ-030',
    module: 'src/ui/hyrox/StrengthTrends.tsx',
    summary: 'Compare strength session time and average heart rate alongside whole-workout effort.',
    specimens: [
      { state: 'Strength sessions without loads', Render: hyrox.StrengthSessions },
      { state: 'No strength sessions', Render: hyrox.EmptyStrength },
    ],
  },
  {
    component: 'RunTrends',
    requirement: 'REQ-029',
    module: 'src/ui/hyrox/RunTrends.tsx',
    summary: 'Compare run measurements by purpose across performed dates.',
    specimens: [
      { state: 'Measured and derived pace', Render: hyrox.MixedRuns },
      { state: 'No runs', Render: hyrox.NoRuns },
    ],
  },
  {
    component: 'TrendPlot',
    requirement: 'REQ-028',
    module: 'src/ui/hyrox/TrendPlot.tsx',
    summary: 'Inspect dated measurements by touch or keyboard.',
    specimens: [
      { state: 'Cadence with a gap', Render: hyrox.DatedTrend },
      { state: 'Body weight baseline', Render: hyrox.SingleTrend },
    ],
  },
  {
    component: 'WeeklyPlan',
    requirement: 'REQ-027',
    module: 'src/ui/hyrox/WeeklyPlan.tsx',
    summary: 'Required sessions by scheduled week, split by run and workout.',
    specimens: [
      { state: 'Partial Both day', Render: hyrox.WeeklyExample },
      { state: 'Optional sessions only', Render: hyrox.OptionalWeek },
    ],
  },
  {
    component: 'TrainingProgress',
    requirement: 'REQ-001',
    module: 'src/ui/hyrox/TrainingProgress.tsx',
    summary: 'Comparable observations by performed date.',
    specimens: [
      { state: 'Logged run', Render: hyrox.ProgressExample },
      { state: 'No activities', Render: hyrox.EmptyProgress },
    ],
  },
  { component: 'QuantitySelector', requirement: 'R5 / R79, R83', module: 'src/ui/quantity-selector.tsx', summary: 'Proposed single framed quantity input. Blank differs from an explicit zero; shared by timed-work results. Roomier proportions and framed actions are selected; compact remains a retained specimen.', specimens: [
    { state: 'unanswered, roomier', Render: () => <GalleryQuantity /> },
    { state: 'recorded zero', Render: () => <GalleryQuantity initial={0} /> },
    { state: 'compact retained reference', Render: () => <GalleryQuantity initial={5} wide={false} /> },
  ] },
  { component: 'TimedResultLog', requirement: 'R4 / R43, R54–R69', module: 'src/ui/timed-result-log.tsx', summary: 'Proposed shared end log: format-specific result plus optional categorical effort, actual weights and notes. This safe specimen saves in memory; runtime adoption/persistence follows reviewed requirements.', specimens: [
    { state: 'simple hierarchy, existing effort faces', Render: () => <GalleryTimedLog /> },
    { state: 'grouped hierarchy alternative', Render: () => <GalleryTimedLog hierarchy="grouped" /> },
  ] },
  { component: 'LadderCompletion', requirement: 'R5 / R77, R88', module: 'src/ui/ladder-rungs.tsx', summary: 'End-log ordered completion tiles. Round position and rep target are distinct; selected prefix uses frame weight and an explicit completion count. Uses public Chip frames and wraps responsively, preserving the legacy live/radio rail separately.', specimens: [
    { state: 'round first, eight wrapping tiles', Render: () => <GalleryLadderCompletion /> },
    { state: 'rep target first alternative', Render: () => <GalleryLadderCompletion emphasis="reps" /> },
  ] },
  { component: 'LoggingOverlay', requirement: 'R6 / R91, R100', module: 'src/ui/logging-overlay.tsx', summary: 'Shared proposed focused log surface: public native Dialog focus, backdrop and close behavior, with dialog versus rising-sheet appearance. Existing log forms retain their fields, drafts, rest clocks and writers.', specimens: [
    { state: 'balanced dialog backdrop', Render: () => <GalleryLoggingOverlay variant="dialog" /> },
    { state: 'long ladder log, contained inner scroll', Render: () => <GalleryLoggingOverlay variant="dialog" long /> },
    { state: 'darker dialog backdrop', Render: () => <GalleryLoggingOverlay variant="dialog" backdrop="dark" /> },
    { state: 'softer dialog backdrop', Render: () => <GalleryLoggingOverlay variant="dialog" backdrop="soft" /> },
    { state: 'rising sheet appearance', Render: () => <GalleryLoggingOverlay variant="sheet" /> },
  ] },
  { component: 'CountdownUrgency', requirement: 'R7 / R126', module: 'src/ui/countdown-urgency.tsx', summary: 'Recovered October 26 warning: color at 10, soft edge vignette at 5, independent 1.5s smooth opacity pulse, static .5 under reduced motion; elapsed-only clocks remain neutral.', specimens: [{ state: 'manual deadline milestones and elapsed-only clock', Render: GalleryCountdownUrgency }, { state: 'live Round 7 timed flow at 10 and 5 seconds, cap and elapsed', Render: GalleryUrgency }] },
  { component: 'CountdownDisplay', requirement: 'R7 / R126', module: 'src/ui/timer-display.tsx', summary: 'Round 7 countdown: the shared timer display with the low colour from 10 seconds and the urgent pulse and edge from 5.', specimens: [{ state: 'running, 42 seconds left', Render: () => <CountdownDisplay seconds={42} /> }, { state: 'running, final 4 seconds', Render: () => <CountdownDisplay seconds={4} /> }, { state: 'paused at 4 seconds', Render: () => <CountdownDisplay seconds={4} running={false} /> }] },
  { component: 'LadderPrescription', requirement: 'R6 / R94–R95', module: 'src/ui/ladder-rungs.tsx', summary: 'Compact prescription and ordered live progress, including each movement target and fixed companions. Same owner is used in the workout comparison.', specimens: [
    { state: '12 rounds, loaded ladder and bodyweight companion', Render: () => <GalleryLadderPrescription /> },
    { state: 'live ordered check-off, 12 rounds', Render: () => <GalleryLadderPrescription live /> },
  ] },
  { component: 'TimedWorkoutFlow', requirement: 'R4 / R38–R69', module: 'src/ui/timed-workout-flow.tsx', summary: 'Isolated timed-work proposal consuming shared clock arithmetic and existing format contracts. App BlockSlot uses the same owner when the comparison presentation is enabled; prior renderer behavior remains separately reviewable.', specimens: [
    { state: 'AMRAP Start, Pause/Resume, Finish and local results', Render: () => <GalleryTimedFlow presentation={PROPOSED_EXPERIENCE} /> },
    { state: 'Round 7 For Time card before Start', Render: () => <LiveFlow kind="for_time" /> },
    { state: 'Round 7 live ladder before Start', Render: () => <LiveFlow kind="ladder" /> },
  ] },
  { component: 'MovementGroupHeader', requirement: 'R30 / R37', module: 'src/ui/movement-presentation.tsx', summary: 'One static group-header owner used by actual Review and live BlockPanel: title left, compact structure badge right, no Review disclosure.', specimens: [
    { state: 'superset and rounds', Render: () => <Card><MovementGroupHeader title="Accessory" badge={<StructureBadge identity={{label:'SUPERSET', format:'SUPERSET', detail:'3 ROUNDS',repScheme:null,glyph:'Superset'}} />} /></Card> },
    { state: 'long section without structure badge', Render: () => <Card><MovementGroupHeader title="Primary strength work with a longer section name" /></Card> },
  ]},
  { component: 'EquipmentSummary', requirement: 'R27 / R34', module: 'src/ui/equipment-summary.tsx', summary: 'Read-only equipment group composed from existing tokens and a shared equipment glyph; no new per-equipment icon vocabulary. R3 visual first pass.', specimens: [
    { state: 'multiple equipment names', Render: () => <Card><EquipmentSummary equipment={['Barbell','Dumbbell','Resistance bands']} /></Card> },
    { state: 'bodyweight only', Render: () => <Card><EquipmentSummary equipment={[]} /></Card> },
  ]},

  {component:'MovementIdentity',requirement:'B05-04 / R28',module:'src/ui/movement-presentation.tsx',summary:'One shared name, prescription, equipment and trailing-action hierarchy. Review, live blocks and saved rows use this implementation; counters/actions retain their own meaning.',specimens:[{state:'long name and counter',Render:SharedMovementExample},{state:'Review with real Swap interaction',Render:ReviewMovementStandalone}]},
  {component:'MovementList',requirement:'B05-04 / R28',module:'src/ui/movement-presentation.tsx',summary:'Ordered peer rows with horizontal separators only between movements; no inner rail or final divider.',specimens:[{state:'one round, two movements',Render:SharedMovementGroupExample},{state:'one movement, no separator',Render:() => <MovementList label="Remaining movement"><li><MovementIdentity name="Mountain climber" prescription="12 reps" equipment="Bodyweight" /></li></MovementList>}]},
  {component:'PreparationGuide',requirement:'V4 proposal / R01',module:'src/ui/preparation-guide.tsx',summary:'Proposed actual guide component; synthetic movement names and independent optional clock. Data contract remains a design proposal.',specimens:[{state:'optional independent timer',Render:() => <PreparationGuide guide={PROPOSED_EXPERIENCE.guides.warmup} withTimer />},{state:'cooldown without timer',Render:() => <PreparationGuide guide={PROPOSED_EXPERIENCE.guides.cooldown} />}]},
  {component:'CountdownBar',requirement:'V4 proposal / R15',module:'src/ui/workout-chrome.tsx',summary:'Shared countdown presentation; real rest/preparation owners keep separate clocks. This example supplies controlled readings and working actions.',specimens:[{state:'controlled rest readout',Render:SharedCountdownExample},{state:'rest elapsed',Render:() => <CountdownBar label="Rest complete" remainingSeconds={0} totalSeconds={90} />}]},
  {component:'TrainingProgressReport',requirement:'V4 proposal / F18',module:'src/ui/training-progress-report.tsx',summary:'Proposed report using synthetic presentation inputs. No adaptation calculation or account data is claimed.',specimens:[{state:'synthetic recorded versus next',Render:() => <WorkoutExperiencePresentationProvider value={PROPOSED_EXPERIENCE}><TrainingProgressReport /></WorkoutExperiencePresentationProvider>},{state:'two synthetic movement records',Render:() => <WorkoutExperiencePresentationProvider value={{...PROPOSED_EXPERIENCE,report:[...PROPOSED_EXPERIENCE.report,{movement:'Dumbbell thruster with a longer name',equipment:'Dumbbell',previous:'20 lb · 8 / 8',latest:'20 lb · 10 / 10',next:'20 lb · 2 × 8–12',evidence:'Synthetic layout example'}]}}><TrainingProgressReport /></WorkoutExperiencePresentationProvider>}]},
  {
    component: 'WorkoutEntryComparison',
    title: 'History and Favorites',
    requirement: 'LIB-002',
    module: 'src/dev/gallery-registry.tsx',
    summary: 'The same workout as two current summaries. History shows the dated result; Favorites offers restart and removal. Compare how the title, metadata and spacing relate while their actions stay specific to each screen.',
    specimens: [
      { state: 'History · completed session', Render: WorkoutListItemCompleted },
      { state: 'Favorites · saved workout', Render: FavoriteListItemRestorable },
    ],
  },
  {
    component: 'ReviewExerciseRow',
    requirement: 'REV-01',
    module: 'src/ui/review-exercise-row.tsx',
    summary: 'The actual Review movement row, extracted unchanged from the screen. Safe in-memory swap controller opens the real empty-state dialog; no account or catalog requests.',
    specimens: [
      { state: 'standalone prescription', Render: ReviewMovementStandalone },
      { state: 'round member', note: 'One-round target; group rest belongs to the surrounding group, not this row.', Render: ReviewMovementInRounds },
    ],
  },
  {
    component: 'MovementIdentityComparison',
    title: 'Movement across workout screens',
    requirement: 'LIB-002',
    module: 'src/dev/gallery-registry.tsx',
    summary: 'Back squat before, during and after a workout, using the current Review row, live movement presentation and saved detail. Compare the movement name, prescription and supporting text; live counters and recorded results keep their own meaning.',
    specimens: [
      { state: 'Review · before starting', Render: ReviewMovementStandalone },
      { state: 'Workout · movement identity', note: 'Actual presentation only; session logging controls and state remain a documented fixture gap.', Render: LiveMovementIdentity },
      { state: 'Saved detail · recorded sets', note: 'The section owns its real disclosure and table. The saved circuit outcome is historical context, not a current target.', Render: () => <SessionSectionCard section={{ ...SAMPLE_DETAIL_SECTION, title: 'Saved detail · primary work' }} /> },
    ],
  },
  {
    component: 'WorkoutListItem',
    requirement: 'HIST-01',
    module: 'src/ui/history-list.tsx',
    summary:
      'One chronological row. Workout status is written and carries a glyph; rest uses a quieter frame and the word Rest, so colour is never the only cue.',
    specimens: [
      { state: 'completed session', Render: WorkoutListItemCompleted },
      { state: 'rest run', Render: WorkoutListItemRest },
    ],
  },
  {
    component: 'HistoryList',
    requirement: 'HIST-01',
    module: 'src/ui/history-list.tsx',
    summary:
      'The newest-first chronology as a named list, including derived rest runs between sessions.',
    specimens: [
      { state: 'mixed chronology', Render: HistoryListMixed },
      {
        state: 'empty entries',
        note: 'The screen owns empty-state copy; the list itself remains an empty named list.',
        Render: HistoryListEmpty,
      },
    ],
  },
  {
    component: 'FavoriteListItem',
    requirement: 'FAV-01',
    module: 'src/ui/favorite-list.tsx',
    summary:
      'One favorite: title with its star, anchor · duration · intensity, and the progression it is kept for. A snapshot this build cannot restore omits Start and says why in words.',
    specimens: [
      { state: 'completed four times', Render: FavoriteListItemRestorable },
      { state: 'never completed', Render: FavoriteListItemNeverCompleted },
      {
        state: 'saved under an older contract',
        note: 'Start is absent rather than disabled: there is nothing this build could do with the snapshot, and the sentence says so.',
        Render: FavoriteListItemOutdated,
      },
      { state: 'removal in flight', Render: FavoriteListItemRemoving },
    ],
  },
  {
    component: 'FavoriteList',
    requirement: 'FAV-01',
    module: 'src/ui/favorite-list.tsx',
    summary: 'The favorites a user keeps, newest first, as a named list.',
    specimens: [
      { state: 'three favorites', Render: FavoriteListPopulated },
      {
        state: 'empty entries',
        note: 'The screen owns empty-state copy; the list itself remains an empty named list.',
        Render: FavoriteListEmpty,
      },
    ],
  },
  {
    component: 'FavoriteProgressionCard',
    requirement: 'FAV-02',
    module: 'src/ui/favorite-progression.tsx',
    summary:
      'The thread between the runs of one favorite: bests, the last run against the one before it, what was lifted last time, and the completions — every figure carrying the day it was measured on.',
    specimens: [
      { state: 'three completions', Render: FavoriteProgressionCardThreeRuns },
      {
        state: 'one completion',
        note: 'Nothing to compare against yet, so there is no comparison — not an empty one.',
        Render: FavoriteProgressionCardFirstRun,
      },
      {
        state: 'deload in force',
        note: 'Per OVR-04: the history and the numbers stay, the verdict and the “beat your best” framing go.',
        Render: FavoriteProgressionCardDeload,
      },
      {
        state: 'never completed',
        Render: FavoriteProgressionCardNeverCompleted,
      },
    ],
  },
  {
    component: 'WeekStrip',
    requirement: 'HOME-01',
    module: 'src/ui/week-strip.tsx',
    summary:
      'Seven data-backed days with written accessible states; today is marked by structure rather than colour alone.',
    specimens: [
      { state: 'workout, rest, today, and upcoming', Render: WeekStripMixed },
      { state: 'rest week', Render: WeekStripRestWeek },
    ],
  },
  {
    component: 'SessionProvenance',
    requirement: 'HIST-01',
    module: 'src/ui/session-detail.tsx',
    summary:
      'Names which reconstruction is being read and the moment it resolves, including an explicit unresolved state.',
    specimens: [
      { state: 'performed, resolved', Render: SessionProvenancePerformed },
      { state: 'intended, unresolved', Render: SessionProvenanceUnresolved },
    ],
  },
  {
    component: 'StructureResultBadge',
    requirement: 'HIST-01',
    module: 'src/ui/session-detail.tsx',
    summary:
      'Pairs the workout structure with its logged outcome and perceived effort without treating absent scores as zero.',
    specimens: [
      { state: 'scored circuit', Render: StructureResultBadgeScored },
      { state: 'not scored', Render: StructureResultBadgeUnscored },
    ],
  },
  {
    component: 'LoggedSetTable',
    requirement: 'HIST-01',
    module: 'src/ui/session-detail.tsx',
    summary:
      'Reads weight, reps, and RPE as a named table while preserving the difference between zero and not logged.',
    specimens: [
      { state: 'one recorded set', Render: LoggedSetTableRecorded },
      { state: 'no recorded sets', Render: LoggedSetTableEmpty },
    ],
  },
  {
    component: 'SessionSectionCard',
    requirement: 'HIST-01',
    module: 'src/ui/session-detail.tsx',
    summary:
      'Frames one historical workout section with its blocks, outcomes, prescriptions, lineage, and logged sets.',
    specimens: [
      { state: 'expanded', Render: SessionSectionCardExpanded },
      { state: 'collapsed', Render: SessionSectionCardCollapsed },
    ],
  },
  {
    component: 'MoodReading',
    requirement: 'HIST-01',
    module: 'src/ui/mood.tsx',
    summary:
      'Reports a stored mood with glyph, word, and numeric scale; an unanswered debrief stays explicitly unanswered.',
    specimens: [
      { state: 'recorded', Render: MoodReadingRecorded },
      {
        state: 'unanswered',
        note: 'No neutral value is invented for an unanswered debrief.',
        Render: MoodReadingUnanswered,
      },
    ],
  },
  {
    component: 'FeelingRow',
    requirement: 'SUM-01',
    module: 'src/ui/feeling-row.tsx',
    summary:
      'Asks the optional 1–5 feeling as one non-wrapping row of five even numbers; each option’s accessible name carries the scale word.',
    specimens: [
      {
        state: 'unanswered',
        note: 'No answer is the opening state and a valid saved one.',
        Render: FeelingRowUnanswered,
      },
      {
        state: 'chosen',
        note: 'The selection carries a tick; Clear returns it to no answer.',
        Render: FeelingRowChosen,
      },
    ],
  },
  {
    component: 'SetEffortChoice',
    requirement: 'REQ-011',
    module: 'src/ui/set-effort.tsx',
    summary:
      'Asks one set’s optional effort as Frown / Meh / Smile — too hard, about right, too easy — with the words in each option’s accessible name only.',
    specimens: [
      {
        state: 'unanswered',
        note: 'No face is chosen: unanswered is null, never the middle face.',
        Render: SetEffortUnanswered,
      },
      {
        state: 'chosen',
        note: 'The selection carries a tick; the compact Clear returns it to unanswered.',
        Render: SetEffortChosen,
      },
    ],
  },
  {
    component: 'SetEffortReading',
    requirement: 'REQ-011',
    module: 'src/ui/set-effort.tsx',
    summary: 'Reads a saved set’s effort back beside its result as the face, named for a screen reader.',
    specimens: [
      {
        state: 'answered',
        note: 'The face the set was saved with.',
        Render: SetEffortReadingAnswered,
      },
      {
        state: 'unanswered',
        note: 'An unanswered or older set draws nothing; no face stands in for it.',
        Render: SetEffortReadingUnanswered,
      },
    ],
  },
  {
    component: 'ConditioningScoreLine',
    requirement: 'OVR-03',
    module: 'src/ui/conditioning-score.tsx',
    summary:
      'Names the normalized score for timed conditioning and shows a comparison only when an identical repeat provides one.',
    specimens: [
      {
        state: 'score without comparison',
        Render: ConditioningScoreWithoutComparison,
      },
      {
        state: 'identical-repeat comparison',
        Render: ConditioningScoreWithComparison,
      },
    ],
  },
  {
    component: 'DeloadBanner',
    requirement: 'OVR-04',
    module: 'src/ui/deload-banner.tsx',
    summary:
      'States the one trigger that fired and offers both answers. Never a dialog and never urgent: the suggestion is ignorable by design, and severity is carried by the glyph and the sentence rather than by hue.',
    specimens: [
      { state: 'suggested', Render: DeloadBannerSuggested },
      {
        state: 'raised again after a dismissal',
        note: 'The same trigger firing after the snooze returns with the count, per §4.',
        Render: DeloadBannerReturning,
      },
      {
        state: 'applied',
        note: 'After Apply the banner states what it did, and that the user may still disagree.',
        Render: DeloadBannerApplied,
      },
    ],
  },
  {
    component: 'LoadSuggestionButton',
    requirement: 'V4 REQ-014',
    module: 'src/ui/load-suggestion.tsx',
    summary:
      'The quiet action under a movement whose target row holds a supported suggested load: it says whose number the row holds — Suggested, or Your weight once overridden — and opens the override. No number, count or date of its own.',
    specimens: [
      { state: 'suggested', Render: LoadSuggestionButtonSuggested },
      {
        state: 'overridden for this session',
        Render: LoadSuggestionButtonOverridden,
      },
    ],
  },
  {
    component: 'LoadSuggestionDialog',
    requirement: 'V4 REQ-014',
    module: 'src/ui/load-suggestion.tsx',
    summary:
      'The athlete’s own weight for this session in place of the suggestion, in its unit and per-hand meaning. Optional: closing changes nothing.',
    specimens: [
      { state: 'suggested', Render: LoadSuggestionDialogSuggested },
      {
        state: 'overridden',
        note: 'Offers the way back to the suggestion.',
        Render: LoadSuggestionDialogOverridden,
      },
    ],
  },
  {
    component: 'LoadSuggestionsStatus',
    requirement: 'V4 REQ-014',
    module: 'src/ui/load-suggestion.tsx',
    summary:
      'The prepared-record read’s loading and error states, inline in the briefing so neither blocks nor discards it.',
    specimens: [
      { state: 'loading', Render: LoadSuggestionsStatusLoading },
      { state: 'error', Render: LoadSuggestionsStatusError },
    ],
  },
  {
    component: 'Card',
    requirement: 'DS-04a',
    module: 'src/ui/card.tsx',
    summary:
      'The public 0.14.3 Card: one mandatory fixed-width bar, a corner picked from its height and the 70% card ground. The card imposes no heading level on its content.',
    specimens: [
      { state: 'default', Render: CardDefault },
      {
        state: 'with a control row',
        note: 'Dense composition: the card never styles what it contains.',
        Render: CardWithActions,
      },
      {
        state: 'no children',
        note: 'The closed body still draws — a card is a frame, not its content.',
        Render: CardEmpty,
      },
      {
        state: 'wrapping a focused input',
        note: 'Focus belongs to the control: the input carries the ring, the card border stays single-width in every skin.',
        Render: CardWrappingFocusedInput,
      },
    ],
  },
  {
    component: 'Input',
    requirement: 'REQ-006',
    module: 'src/styles/fields.css',
    summary:
      'The public Input with a unit end cap. The cap is sized by its unit text and never shrinks, so the control gives up room instead (B05-02.9).',
    specimens: [
      {
        state: 'unit="kg" invalid, public specimen basis',
        note: 'The public Input card’s narrow Load field: the warning glyph and the kg cap both fit.',
        Render: UnitFieldPublicSpecimen,
      },
      { state: 'unit="minutes"', note: 'Generate’s Time available field.', Render: UnitFieldMinutes },
      { state: 'unit="minutes" invalid', Render: UnitFieldMinutesInvalid },
      {
        state: 'unit="minutes" at the specimen basis',
        note: 'The longest shipped unit in the narrowest field: the control narrows, the unit stays whole.',
        Render: UnitFieldMinutesNarrow,
      },
      { state: 'unit="reps" disabled', Render: UnitFieldRepsDisabled },
    ],
  },
  {
    component: 'CardActions',
    requirement: 'DS-04a',
    module: 'src/ui/card.tsx',
    summary:
      'The reusable action edge inside a card, keeping single- and multi-action placement consistent across flows.',
    specimens: [
      { state: 'forward action', Render: CardActionsForwardOnly },
      { state: 'back and forward actions', Render: CardActionsBackAndForward },
    ],
  },
  {
    component: 'ActionGroup',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary:
      'In-card actions sharing the card width: equal cells while the labels fit, a full-width row each when they do not (U07).',
    specimens: [
      { state: 'two short actions', Render: ActionGroupPaired },
      { state: 'long labels wrap to rows', Render: ActionGroupLongLabels },
    ],
  },
  {
    component: 'ActionGlow',
    requirement: 'REQ-005',
    module: 'src/ui/action-glow.tsx',
    summary:
      'The Generate button’s glow on another actionable control. It goes out when the control is disabled or loading.',
    specimens: [
      { state: 'resting', Render: () => <ActionGlow><Button variant="secondary">Mark Rest Day</Button></ActionGlow> },
      { state: 'loading', Render: () => <ActionGlow><Button variant="secondary" loading>Mark Rest Day</Button></ActionGlow> },
      { state: 'disabled', Render: () => <ActionGlow><Button variant="secondary" disabled>Mark Rest Day</Button></ActionGlow> },
    ],
  },
  {
    component: 'ActionRow',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary:
      'The 0.9.7 action pattern: full-width stack on phones and an equal-width row on wider screens, with the primary action ordered consistently.',
    specimens: [
      { state: 'single primary action', Render: ActionRowSingle },
      { state: 'back and primary actions', Render: ActionRowPaired },
    ],
  },
  {
    component: 'ListFrame',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary:
      'One closed frame for a related list, with rows separated inside rather than nested in individual cards.',
    specimens: [
      { state: 'populated list', Render: ListFramePopulated },
      { state: 'empty list message', Render: ListFrameEmpty },
    ],
  },
  {
    component: 'ListRow',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary: 'One row inside the system list frame, preserving the caller’s content semantics.',
    specimens: [
      { state: 'read-only row', Render: ListRowPlain },
      { state: 'action row', Render: ListRowAction },
    ],
  },
  {
    component: 'ListMessage',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary:
      'A factual empty collection rendered in the same one-row frame the populated list occupies.',
    specimens: [
      { state: 'title only', Render: ListMessageTitleOnly },
      { state: 'with guidance', Render: ListMessageWithGuidance },
    ],
  },
  {
    component: 'TabBand',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary: 'The full-width ruled band used to make a tab rail read as one screen-level region.',
    specimens: [
      { state: 'plain content', Render: TabBandShort },
      { state: 'containing a rail', Render: TabBandWithRail },
    ],
  },
  {
    component: 'PhoneFooter',
    requirement: 'DS-097-B',
    module: 'src/ui/composition.tsx',
    summary:
      'The pinned primary-action area: transparent atmosphere underneath, one full-width rule above.',
    specimens: [
      { state: 'single primary action', Render: PhoneFooterSingle },
      { state: 'paired actions', Render: PhoneFooterPaired },
    ],
  },
  {
    component: 'MetricGrid',
    requirement: 'DS-097-C',
    module: 'src/ui/composition.tsx',
    summary: 'The shared responsive grid for terse workout facts and completed-result readouts.',
    specimens: [
      { state: 'two framed facts', Render: MetricGridFacts },
      { state: 'odd fact count', Render: MetricGridOddCount },
    ],
  },
  {
    component: 'SummaryFacts',
    requirement: 'REQ-008',
    module: 'src/ui/composition.tsx',
    summary:
      'Compact workout facts: each glyph-led reading stays whole and wraps into additional visible rows. No carousel or hidden facts.',
    specimens: [
      { state: 'pictured facts', Render: () => summaryFactsExample(false) },
      { state: 'widest real facts', Render: () => summaryFactsExample(true) },
    ],
  },
  {
    component: 'SummaryFact',
    requirement: 'REQ-008',
    module: 'src/ui/composition.tsx',
    summary: 'One reading in SummaryFacts: optional system glyph, a term (visible or for readers only) and its value.',
    specimens: [
      { state: 'glyph, hidden term', Render: () => summaryFactsExample(false) },
      { state: 'visible term, no glyph', Render: () => summaryFactsExample(true) },
    ],
  },
  {
    component: 'MetricFrame',
    requirement: 'DS-097-C',
    module: 'src/ui/composition.tsx',
    summary: 'One compact labelled value in the system small closed frame.',
    specimens: [
      { state: 'resolved values', Render: MetricGridFacts },
      { state: 'loading value', Render: MetricFrameLoading },
    ],
  },
  {
    component: 'CheckboxGroup',
    requirement: 'DS-04b',
    module: 'src/ui/checkbox-group.tsx',
    summary:
      'A native fieldset and legend for related checkboxes without a second visual frame around controls.',
    specimens: [
      { state: 'unselected', Render: CheckboxGroupUnselected },
      { state: 'selected item', Render: CheckboxGroupSelected },
    ],
  },
  {
    component: 'Select',
    requirement: 'DS-04b',
    module: 'src/ui/select.tsx',
    summary:
      'The native control styled to CLEAR and wired through FormField for label, helper and error. The opened dropdown stays the platform’s.',
    specimens: [
      { state: 'unchosen', Render: SelectDefault },
      { state: 'chosen', Render: SelectChosen },
      { state: 'helperText', Render: SelectWithHelper },
      { state: 'required', Render: SelectRequired },
      {
        state: 'invalid',
        note: 'Urgency frame on both layers — border and surface move together.',
        Render: SelectInvalid,
      },
      { state: 'disabled', Render: SelectDisabled },
      {
        state: 'grouped options',
        note: 'Native optgroup children instead of the flat option list.',
        Render: SelectGrouped,
      },
    ],
  },
  {
    component: 'CollapsibleSection',
    requirement: 'DS-04c',
    module: 'src/ui/collapsible-section.tsx',
    summary:
      'App-owned disclosure. Collapsed content keeps its place in document order, so find-in-page and a linear read still reach it.',
    specimens: [
      { state: 'collapsed', Render: CollapsedSection },
      { state: 'defaultExpanded', Render: ExpandedSection },
      {
        state: 'controlled',
        note: 'The owner drives `expanded`; the trigger only reports intent.',
        Render: ControlledSection,
      },
      {
        state: 'nested',
        note: 'An inner trigger sits in the outer region, never inside its button.',
        Render: NestedSection,
      },
    ],
  },
  {
    component: 'ToastHost',
    requirement: 'DS-05',
    module: 'src/ui/toast-host.tsx',
    summary:
      'The one toast surface, mounted at the app root. These triggers use the real queue, so each toast arrives where a screen’s would, one at a time.',
    specimens: [
      { state: 'empty queue', Render: ToastHostIdle },
      { state: 'variant="info"', Render: ToastInfo },
      { state: 'variant="positive"', Render: ToastPositive },
      { state: 'variant="negative"', Render: ToastNegative },
      { state: 'with an action', Render: ToastWithAction },
      { state: 'with a requestId', Render: ToastWithRequestId },
      {
        state: 'queued',
        note: 'Three at once: the next waits for the current one to decay out.',
        Render: ToastQueued,
      },
    ],
  },
  {
    component: 'AppDialog',
    requirement: 'DS-05',
    module: 'src/ui/app-dialog.tsx',
    summary:
      'The shipped Dialog with the motion it lacks: the frame traces on, the contents materialize, the backdrop hard-cuts, and dismissal decays.',
    specimens: [
      { state: 'open', Render: AppDialogPlain },
      { state: 'with actions', Render: AppDialogWithActions },
      { state: 'critical', Render: AppDialogCritical },
    ],
  },
  {
    component: 'ConfirmDialog',
    requirement: 'DS-05',
    module: 'src/ui/blocking-dialog.tsx',
    summary:
      'A decision that blocks. Cancel comes first in DOM order, so the choice a stray Enter takes is the safe one.',
    specimens: [
      { state: 'default', Render: ConfirmDialogDefault },
      {
        state: 'critical',
        note: 'Destructive: critical frame, critical confirm, copy that says what is lost.',
        Render: ConfirmDialogCritical,
      },
    ],
  },
  {
    component: 'ErrorDialog',
    requirement: 'DS-05',
    module: 'src/ui/blocking-dialog.tsx',
    summary:
      'The blocking third of the AppError contract: user-safe message, requestId for correlation, and exactly one retry.',
    specimens: [
      { state: 'with onRetry', Render: ErrorDialogWithRetry },
      {
        state: 'without onRetry',
        note: 'A failure with no retry offers Close alone rather than a dead action.',
        Render: ErrorDialogWithoutRetry,
      },
    ],
  },
  {
    component: 'LoadingView',
    requirement: 'DS-05',
    module: 'src/ui/view-state.tsx',
    summary:
      'The loading state of the four-state contract. A ScanLoader, never a spinner; past its threshold it says it is slow.',
    specimens: [
      { state: 'status="ok"', Render: LoadingDefault },
      {
        state: 'status="slow"',
        note: 'Past the threshold the label becomes the honest one.',
        Render: LoadingSlow,
      },
      {
        state: 'determinate',
        note: 'value/max only when the progress is real.',
        Render: LoadingWithProgress,
      },
      { state: 'with boot lines', Render: LoadingWithLines },
    ],
  },
  {
    component: 'ErrorView',
    requirement: 'DS-05',
    module: 'src/ui/view-state.tsx',
    summary:
      'Whole-screen failure. Severity carries a glyph as well as colour, and the frame speaks urgency on both surface and border.',
    specimens: [
      { state: 'with onRetry', Render: ErrorViewWithRetry },
      { state: 'without onRetry', Render: ErrorViewWithoutRetry },
      { state: 'with a requestId', Render: ErrorViewWithRequestId },
      { state: 'inside a card', Render: ErrorViewInsideCard },
      { state: 'inside an AppDialog', Render: ErrorViewInsideDialog },
    ],
  },
  {
    component: 'ViewStateSwitch',
    requirement: 'CORE-04',
    module: 'src/ui/view-state.tsx',
    summary:
      'The one mapping from a ViewState onto a screen. The union is closed and the switch exhaustive, so no view using it can render nothing.',
    specimens: SWITCH_SPECIMENS,
  },
  {
    component: 'LadderRungs',
    requirement: 'EXE-04a',
    module: 'src/ui/ladder-rungs.tsx',
    summary:
      'The block’s rep pattern, stated once. Read-only it is data — quiet, square, nothing to tap; once the cap is hit the same rungs become a radio group, named by their target rather than their index, with the choice ticked and said in words.',
    specimens: [
      { state: 'read-only', Render: LadderRungsReadOnly },
      {
        state: 'read-only, finished',
        note: 'Every rung climbed. Still not a control — finishing changes the fill, not the affordance.',
        Render: LadderRungsClimbed,
      },
      {
        state: 'interactive',
        note: 'One tab stop, arrows between rungs. Tap a rung: it ticks, and the rungs below it fill.',
        Render: LadderRungsChoosable,
      },
      {
        state: 'interactive, 11 rungs',
        note: 'Wider than a phone: the rail contains the scroll and cues the edges rather than overflowing the page.',
        Render: LadderRungsOverflowing,
      },
    ],
  },
  {
    component: 'MovementCountdown',
    requirement: 'REQ-014',
    module: 'src/ui/movement-countdown.tsx',
    summary:
      'A timed prescription’s own countdown, on its movement’s card: Start, Pause and Reset over the session clock’s timer frame. The final five seconds take the low state and light the screen edge; running out records nothing.',
    specimens: [
      {
        state: 'ready',
        note: 'Press Start. The final five seconds turn the frame to the low role and draw the edge cue; under reduced motion both are still.',
        Render: MovementCountdownReady,
      },
      {
        state: 'ready, on a movement card',
        note: 'Where it actually sits. The frame is the card’s element frame: same timer role, no bar of its own, never a card in a card.',
        Render: MovementCountdownInCard,
      },
    ],
  },
  {
    component: 'WorkoutMenu',
    requirement: 'REQ-019',
    module: 'src/ui/workout-chrome.tsx',
    summary:
      'The active workout’s framed header menu: an icon-only framed trigger named “Actions” for assistive technology, disclosing one framed panel that holds Abandon. Abandon closes the panel and asks the shared abandon confirm.',
    specimens: [
      {
        state: 'closed',
        note: 'Press the menu glyph to open the panel; Esc or a press outside closes it. Abandon here does nothing but close it.',
        Render: WorkoutMenuClosed,
      },
      {
        state: 'open',
        note: 'The framed panel drops from the trigger’s right edge over the content below; it holds Abandon.',
        Render: WorkoutMenuOpen,
      },
    ],
  },
  {
    component: 'AppearancePicker',
    requirement: 'SET-01',
    module: 'src/ui/appearance-picker.tsx',
    summary:
      'Skin selection, derived from the export’s own SKINS list and persisted by its own skin.js. Explicit skins only: there is no System option and the OS contrast setting never picks one. Mono is named enhanced contrast, never accessible.',
    specimens: [
      {
        state: 'the product default',
        note: 'No stored choice, or a legacy System one: the default skin is selected, whatever the OS contrast setting.',
        Render: AppearancePickerDefault,
      },
      {
        state: 'a skin chosen',
        note: 'Selection carries a tick as well as a surface, so the chosen option is not colour alone.',
        Render: AppearancePickerChosenSkin,
      },
    ],
  },
  {
    component: 'AtmosphereLayer',
    requirement: 'DS-06',
    module: 'src/ui/atmosphere.tsx',
    summary:
      'The export’s ground, minus its retired scanlines. One mount serves every screen and there are no modes; when motion is not allowed the blobs hold still.',
    specimens: ATMOSPHERE_SPECIMENS,
  },
  {
    component: 'PhosphorEchoFrame',
    requirement: 'REQ-003',
    module: 'src/ui/phosphor-echo.tsx',
    summary:
      'Phosphor Echo: one shared rear image behind a real heading, framed back action, outer Card or CTA. The blurred silhouette shifts left and down in the target’s own role colour and shows only outside its footprint; Visual effects off removes it.',
    specimens: [
      {
        state: 'real components, Visual effects on and off',
        note: 'Interiors, top and right edges are unchanged with the effect on; only the exposed left and bottom edges gain the echo. The checkbox is the device’s Visual effects setting.',
        Render: PhosphorEchoRealComponents,
      },
      {
        state: 'across sizes and viewBoxes',
        note: 'The same softness and offset in CSS pixels for a small and a large glyph, and for a 24-unit and a 240-unit viewBox.',
        Render: PhosphorEchoAcrossSizes,
      },
    ],
  },
  {
    component: 'CrtField',
    requirement: 'REQ-006',
    module: 'src/ui/crt-field/crt-field.tsx',
    summary:
      'The live CRT Glass field: curved drifting scanlines, independently refreshed soft grain, perimeter softness and vignette over the real page. It is the only decorative scanline signal; its values live in src/ui/crt-field/config.ts.',
    specimens: [
      {
        state: 'live atmosphere, Echo and field, Visual effects on and off',
        note: 'The atmosphere keeps moving beneath the glass; the Echo stays one rear image, read through the field. Off removes the field and the Echo, and no old scanline returns.',
        Render: CrtFieldComposition,
      },
      {
        state: 'field clocks paused',
        note: 'Reduced motion or a hidden tab pause the line drift and grain refresh where they are; the texture stays, nothing restarts.',
        Render: CrtFieldStill,
      },
    ],
  },
  {component:'SectionHeader',requirement:'clear-visual-refinement-2026-11-03 / revision 6 / REQ-027',module:'src/ui/workout-chrome.tsx',summary:'Accepted compact section jump/navigation, opt-in only; actual route adoption remains pending.',specimens:[{state:'compact navigator',Render:()=> <GallerySectionHeader />},{state:'full header with progress bar',Render:()=> <GalleryFullSectionHeader />}]},
]
