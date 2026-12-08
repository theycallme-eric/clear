/**
 * HIST-01's detail, as the app-owned parts it needs (ATOMIC.md §11: a layer-4
 * part composes from the export rather than arriving in it).
 *
 * Four parts, each one a reading of something the reconstruction already
 * decided — none of them derives anything. `src/state/session-detail.ts` turns
 * the payload into words and these turn the words into markup, which is what
 * keeps "what a `0` means" out of a component.
 *
 *   · `SessionProvenance` — which of the three questions produced this, and when
 *     it resolves. One quiet line, and load-bearing: the same session reads
 *     three ways.
 *   · `StructureResultBadge` — the block's structure beside what its result
 *     measured. A block nobody scored says so instead of showing zeroes.
 *   · `LoggedSetTable` — weight, reps and Effort per set, as a real table,
 *     because that is what it is: rows of sets and columns of measurements.
 *   · `SessionSectionCard` — one section of the workout, disclosed.
 *
 * Nothing here is interactive except the disclosure. This is a record of
 * something that already happened, so there is no control that would change it.
 */
import type { CSSProperties, ReactNode } from 'react'

import { CircleCheck, CircleX, Log, Pause } from '../design-system/index'
import type {
  BlockDetailView,
  DetailProvenance,
  ExerciseDetailView,
  LoggedSetView,
  MovementActualView,
  SectionDetailView,
} from '../state/session-detail'
import { Card } from './card'
import { useInsideCard } from './card-context'
import { CollapsibleSection } from './collapsible-section'
import { MovementIdentity, MovementList } from './movement-presentation'
import { SetEffortReading } from './set-effort'
import { StructureBadge } from './workout-chrome'

// ─────────────────────────────────────────────────────────────────────────────
// Shared type
// ─────────────────────────────────────────────────────────────────────────────

const VALUE_STYLE: CSSProperties = {
  fontFamily: 'var(--font-data)',
  fontSize: 'var(--label-sm-size)',
  letterSpacing: 'var(--tracking-data)',
  color: 'var(--text-card-body)',
}

const GLYPH_ROW_STYLE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'var(--spacing-100)',
  fontFamily: 'var(--font-data)',
  fontSize: 'var(--label-xs-size)',
  letterSpacing: 'var(--tracking-data)',
  textTransform: 'uppercase',
}

const STACK_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-200)',
}

// ─────────────────────────────────────────────────────────────────────────────
// Provenance
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionProvenanceProps {
  provenance: DetailProvenance
}

/**
 * Where this reading came from. `As performed · read at 24 Sep 2026, 09:00`,
 * and when the payload resolves at no instant at all — an intended-at-start
 * answer for a session nobody started — the line says that rather than dropping
 * to the label alone, because the missing instant is the reason the rows below
 * are thin.
 */
export function SessionProvenance({ provenance }: SessionProvenanceProps) {
  return (
    <p className="clr-text-data-xs">
      {provenance.label}
      {' · '}
      {provenance.asOf === null ? 'no resolved moment' : `read at ${provenance.asOf}`}
    </p>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// A block's result
// ─────────────────────────────────────────────────────────────────────────────

export interface StructureResultBadgeProps {
  block: BlockDetailView
}

/**
 * What a block is, and what its result said. The structure identity is the same
 * `StructureBadge` the workout shell uses, so a circuit reads the same in the
 * record as it did while it was being performed.
 *
 * An unscored block is stated in words. It is a real and ordinary case — a
 * session left unfinished has blocks nobody ever scored — and a row of dashes
 * or zeroes would read as a measurement of nothing.
 */
export function StructureResultBadge({ block }: StructureResultBadgeProps) {
  return (
    <div className="clr-row" style={{ flexWrap: 'wrap', gap: 'var(--spacing-200)' }}>
      <StructureBadge identity={block.identity} />
      {block.scored ? (
        <>
          {block.outcome.map((measurement) => (
            <Measurement
              key={measurement.label}
              label={measurement.label}
              value={measurement.value}
            />
          ))}
          {block.perceivedEffort !== null && (
            <Measurement label="Effort" value={block.perceivedEffort} />
          )}
          {/*
            TASK-047 (REQ-031, AC-R031-02), wired by A3 TASK-103: the block's
            categorical effort as recorded, read back through the existing
            effort owner's face — the category, never placed on the 1–10 scale
            above. Unanswered draws nothing.
          */}
          {block.effort !== null && (
            <Measurement label="Effort" value={<SetEffortReading value={block.effort} />} />
          )}
        </>
      ) : (
        <span className="clr-text-data-xs">Not scored</span>
      )}
    </div>
  )
}

const MEASUREMENT_STYLE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'baseline',
  gap: 'var(--spacing-100)',
}

/**
 * One reading: what was measured, then what it said. Standalone it is a small
 * element frame; inside a card it is a bare readout, as `MetricFrame` is, so
 * the card stays the only frame around a block's result.
 */
function Measurement({ label, value }: { label: string; value: ReactNode }) {
  const insideCard = useInsideCard()
  return (
    <span
      className={insideCard ? undefined : 'clr-chamfer clr-chamfer--sm'}
      style={
        insideCard
          ? MEASUREMENT_STYLE
          : { ...MEASUREMENT_STYLE, padding: 'var(--spacing-50) var(--spacing-200)' }
      }
    >
      <span className="clr-text-data-xs">{label}</span>
      <span style={VALUE_STYLE}>{value}</span>
    </span>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Logged sets
// ─────────────────────────────────────────────────────────────────────────────

export interface LoggedSetTableProps {
  sets: readonly LoggedSetView[]
  /** Names the table for assistive tech: "Sets logged for back squat". */
  label: string
}

/**
 * The sets, as a table. Weight, reps and effort are the three columns the
 * requirement names; time and distance appear only when a set was measured that
 * way, so a barbell session is not read through two empty columns.
 *
 * V4 TASK-018 (AC-V4-018-01): the effort column is titled Effort, as the app
 * names it everywhere else. Under it a set shows what it recorded: its
 * categorical Effort through the effort owner's face, or a legacy set's
 * numeric RPE exactly as stored (`RPE 8`) — never converted either way.
 *
 * An unlogged column is an en dash with a spoken equivalent, never a zero: a
 * set logged without an effort is a set whose effort nobody recorded, and `0`
 * would be an effort of zero.
 */
export function LoggedSetTable({ sets, label }: LoggedSetTableProps) {
  const showsDuration = sets.some((set) => set.duration !== null)
  const showsDistance = sets.some((set) => set.distance !== null)
  const showsWarmup = sets.some((set) => set.isWarmup)

  return (
    <table
      style={{
        borderCollapse: 'collapse',
        width: '100%',
        textAlign: 'left',
      }}
    >
      <caption className="clr-text-data-xs" style={{ textAlign: 'left', paddingBottom: 'var(--spacing-100)' }}>
        {label}
      </caption>
      <thead>
        <tr>
          <HeaderCell>Set</HeaderCell>
          <HeaderCell>Weight</HeaderCell>
          <HeaderCell>Reps</HeaderCell>
          {/* V4 TASK-018: the frontend title is Effort; a legacy set's 1–10
              number stays its own reading under it (`RPE 8`). */}
          <HeaderCell>Effort</HeaderCell>
          {showsDuration && <HeaderCell>Time</HeaderCell>}
          {showsDistance && <HeaderCell>Distance</HeaderCell>}
        </tr>
      </thead>
      <tbody>
        {sets.map((set) => (
          <tr key={set.key}>
            <th scope="row" className="clr-text-data-xs" style={{ ...cellStyle }}>
              {set.setNumber}
              {showsWarmup && set.isWarmup && ' · warm-up'}
            </th>
            <DataCell value={set.weight} />
            <DataCell value={set.reps} />
            <EffortCell set={set} />
            {showsDuration && <DataCell value={set.duration} />}
            {showsDistance && <DataCell value={set.distance} />}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const cellStyle: CSSProperties = {
  padding: 'var(--spacing-100) var(--spacing-200) var(--spacing-100) 0',
  borderBottom: 'var(--border-width) solid var(--border-card)',
  verticalAlign: 'baseline',
}

function HeaderCell({ children }: { children: ReactNode }) {
  return (
    <th scope="col" className="clr-text-data-xs clr-text-data-xs--upper" style={{ ...cellStyle }}>
      {children}
    </th>
  )
}

/**
 * V4 TASK-018: a set's effort as recorded — the category's face, a legacy
 * numeric RPE as its own number, both when both were recorded, or the honest
 * absence of either.
 */
function EffortCell({ set }: { set: LoggedSetView }) {
  if (set.effort === null) return <DataCell value={set.rpe} />
  return (
    <td style={{ ...cellStyle, ...VALUE_STYLE }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--spacing-100)' }}>
        <SetEffortReading value={set.effort} />
        {set.rpe}
      </span>
    </td>
  )
}

/** A logged value, or the honest absence of one. */
function DataCell({ value }: { value: string | null }) {
  return (
    <td style={{ ...cellStyle, ...VALUE_STYLE }}>
      {value ?? (
        <>
          <span aria-hidden="true">–</span>
          <span className="a11y-hidden">not logged</span>
        </>
      )}
    </td>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// A section
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionSectionCardProps {
  section: SectionDetailView
  /** Sections start open; a screen with a long record may say otherwise. */
  defaultExpanded?: boolean
}

/** A block after the first: set off by the card's internal rule, not a frame. */
const RULED_BLOCK_STYLE: CSSProperties = {
  ...STACK_STYLE,
  paddingTop: 'var(--spacing-200)',
  borderTop: 'var(--border-width) solid var(--border-region-rule)',
}

/**
 * One section of the workout: its blocks, each with its result and its
 * movements. Disclosed rather than always-open, because a full session is long
 * — and `CollapsibleSection` keeps collapsed content in the accessibility tree,
 * so nothing here is hidden from a screen reader or from find-in-page.
 *
 * The card is the section's one frame and the disclosure trigger is its
 * heading row. Blocks are groups inside it, separated by a rule.
 */
export function SessionSectionCard({
  section,
  defaultExpanded = true,
}: SessionSectionCardProps) {
  return (
    <Card>
      <CollapsibleSection label={section.title} defaultExpanded={defaultExpanded}>
        <div style={STACK_STYLE}>
          {section.blocks.map((block, index) => (
            <div
              key={block.id}
              data-detail-block=""
              style={index === 0 ? STACK_STYLE : RULED_BLOCK_STYLE}
            >
              <StructureResultBadge block={block} />
              {block.notes !== null && (
                <p style={{ ...VALUE_STYLE, margin: 0 }}>{block.notes}</p>
              )}
              <MovementList label={`Movements in ${block.identity.label}`}>
                {block.exercises.map(exercise => <li key={exercise.id}><LoggedExercise exercise={exercise}
                  actual={block.movementActuals.find((actual) => actual.exerciseId === exercise.id) ?? null} /></li>)}
              </MovementList>
            </div>
          ))}
        </div>
      </CollapsibleSection>
    </Card>
  )
}

/** The glyph each execution status carries. Colour is never the only cue. */
const STATUS_GLYPH: Record<ExerciseDetailView['status'], ReactNode> = {
  completed: <CircleCheck size={16} />,
  skipped: <CircleX size={16} />,
  not_started: <Pause size={16} />,
}

/**
 * One prescription and what was logged against it.
 *
 * The lineage label is what makes a swap readable rather than confusing: an
 * `as performed` answer contains both halves of one, and a reader looking at
 * two movements in a slot that prescribed one deserves to be told which is
 * which.
 */
function LoggedExercise({ exercise, actual = null }: { exercise: ExerciseDetailView; actual?: MovementActualView | null }) {
  return (
    <div style={STACK_STYLE}>
      {/* V4 TASK-014: the accepted target in the movement's own load slot, apart from the sets performed. */}
      <MovementIdentity name={exercise.name} prescription={exercise.prescription} load={exercise.target ?? undefined} equipment={exercise.equipment} />
      <div className="clr-row" style={{ flexWrap: 'wrap', gap: 'var(--spacing-200)' }}>
        <span style={GLYPH_ROW_STYLE}>
          {STATUS_GLYPH[exercise.status]}
          {exercise.statusLabel}
        </span>
        {exercise.lineageLabel !== null && (
          <span style={GLYPH_ROW_STYLE}>
            <Log size={16} />
            {exercise.lineageLabel}
          </span>
        )}
      </div>
      {/*
        TASK-047 (REQ-031, AC-R031-02), wired by A3 TASK-103: the movement's
        recorded timed actual — the round its partial belongs to, the amount
        and the stamped load — under the movement it was recorded for, as
        History's read model states it. Only a recorded row is drawn; nothing
        comes from the plan.
      */}
      {actual !== null && <MovementActual actual={actual} />}
      {exercise.sets.length === 0 ? (
        <p className="clr-text-data-xs">No sets logged</p>
      ) : (
        <LoggedSetTable sets={exercise.sets} label={`Sets logged for ${exercise.name}`} />
      )}
    </div>
  )
}

/**
 * TASK-047: one movement's recorded timed actual, as one reading —
 * `Round 3 · 7 reps · 20 kg`, `Rung 3 · 4 reps`, or a load alone. A part that
 * was not recorded is left out, never shown as zero.
 */
function MovementActual({ actual }: { actual: MovementActualView }) {
  const reading = [actual.roundLabel, actual.amount, actual.weight].filter((part): part is string => part !== null)
  return (
    <div className="clr-row" data-movement-actual={actual.exerciseId}>
      <Measurement label="Actual" value={reading.join(' · ')} />
    </div>
  )
}
