/**
 * Workout v4 TASK-013 (REQ-013; AC-V4-013-01 … 04) — the bounded generation
 * read of TASK-012's prepared training context, and the compact structured
 * input it gives composition.
 *
 *   · **One lookup.** Generate (and the `generate-section` swap and section
 *     paths) asks `training_contexts` once, as the caller, for the user's
 *     compact summary and the movement records of this request's candidates —
 *     their exercise ids, usable equipment and the sections they are offered
 *     in (`preparedContextQuery`). It reads stored records only: no workout
 *     history, no evidence, no engine run, no refresh, no wait for one, and no
 *     model or profile-analysis call. The read is bounded in rows, time and
 *     the bytes its result may add to the request (`PREPARED_CONTEXT_BOUND`).
 *   · **One reading of a stored record.** `preparedMovementGuidance` is the
 *     fallback every consumer uses (TASK-012 wrote it; it lives here so the
 *     Edge Functions can import it). A ready, current decision is used; an
 *     increase only through the day TASK-011's engine said it holds
 *     (`increase_valid_through`), and never for an explicit Recovery request; a
 *     failed refresh, another policy version or a lapsed increase holds the
 *     still-valid demonstrated reference; pending, invalidated, unreadable or
 *     number-less records give ordinary defaults. Nothing here ever makes an
 *     increase.
 *   · **Only what is relevant, compactly** (`compactTrainingContextFor`): the
 *     summary's recent dated sessions and periods, and the guidance of the
 *     movements this request can actually prescribe, in TASK-002's
 *     `compactTrainingContextSchema`. The request states it directly
 *     (`prompt.ts`, `PREPARED CONTEXT`); the model is never pointed at a file,
 *     report or database. Loads stay code's: the request names a movement's
 *     section, rep band and the direction of its load decision, never a number.
 *
 * Pure and Deno-importable (explicit `.ts` specifiers). Contract: this header,
 * `docs/journal/workout-v4-20261203/TASK-013.md`.
 */
import type { SectionCandidates, SectionType } from '../data/candidates.ts'
import { Constants } from '../data/database.types.ts'
import {
  COMPACT_TRAINING_CONTEXT_VERSION,
  SESSION_SUMMARY_CONTEXT_KEY,
  compactTrainingContextSchema,
  type AdvisoryDecision,
  type CompactTrainingContext,
  type LoadAmount,
  type MovementContextPayload,
  type SessionSummaryPayload,
  type TrainingContextRow,
} from './schemas.ts'
import { trainingContextReading } from './v4-contracts.ts'
import {
  ADVISORY_POLICY_VERSION,
  SESSION_SUMMARY_POLICY_VERSION,
  isCurrentAdvisoryDecision,
} from './v4-prepared-versions.ts'

// ─────────────────────────────────────────────────────────────────────────────
// The declared bound
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The declared, versioned bound on what the lookup reads and what its result
 * may add to the assembled request. Bump `version` when any number changes.
 *
 *   · `maxBytes` — the whole `PREPARED CONTEXT` block, summary and movement
 *     guidance together. The serializer never exceeds it, and
 *     `src/data/v4-generation-context-size.test.ts` holds the fixture prompt
 *     carrying a block of exactly this size to the existing strict
 *     assembled-prompt bound.
 *   · `lookupRows` — rows one lookup may read: the summary and the movement
 *     records of the request's candidates.
 *   · `lookupTimeoutMs` — past it the lookup is an error and composition
 *     proceeds on the ordinary baseline; Generate never waits longer for it.
 *   · `recentDays`, `maxSessions`, `maxPeriods` — the summary's part: the
 *     newest dated sessions and seven-day periods within the last two periods
 *     before the request's day. Older summary facts are not recent and are not
 *     sent; a summary with nothing recent is the baseline.
 *   · `maxMovements` — movement guidance rows, in section order.
 */
export const PREPARED_CONTEXT_BOUND = {
  version: 'v4-prepared-context-bound.1',
  maxBytes: 600,
  lookupRows: 40,
  lookupTimeoutMs: 3_000,
  recentDays: 14,
  maxSessions: 3,
  maxPeriods: 2,
  maxMovements: 3,
} as const

/**
 * The sections whose movements TASK-011's engine can decide a load for: every
 * section but preparation (warm-up), recovery (mobility, cooldown),
 * conditioning and Power (`contextExclusions`; held to it by test). A
 * candidate in any other section can have no movement record, so the lookup
 * does not ask for one.
 */
export const NUMERIC_GUIDANCE_SECTIONS: readonly SectionType[] = [
  'primary_lift',
  'accessory',
  'carries',
  'core',
  'stability_balance',
]

const SECTION_ORDER: readonly SectionType[] = Constants.public.Enums.section_type

// ─────────────────────────────────────────────────────────────────────────────
// The context key
// ─────────────────────────────────────────────────────────────────────────────

/** A movement record's `context_key` (TASK-011's `advisoryContextKey`), read back. */
export interface ContextKeyParts {
  readonly exerciseId: string
  readonly equipment: string
  /** The section the movement was prescribed in: its programming role. */
  readonly section: SectionType
  readonly format: string
  readonly unit: string
  /** The rep band the decision is for: `5` or `8-12`. */
  readonly reps: string
}

/** `movement|<exercise>|<equipment>|<section>|<format>|<unit>|fixed:<n>|range:<a>-<b>`, or null. */
export function parseContextKey(key: string): ContextKeyParts | null {
  const parts = key.split('|')
  if (parts.length !== 7 || parts[0] !== 'movement') return null
  const [, exerciseId, equipment, section, format, unit, band] = parts
  if (!SECTION_ORDER.includes(section as SectionType)) return null
  if (exerciseId === '' || equipment === '' || format === '' || unit === '') return null
  const fixed = /^fixed:([1-9]\d*)$/.exec(band)
  const range = /^range:([1-9]\d*)-([1-9]\d*)$/.exec(band)
  const reps = fixed !== null ? fixed[1] : range !== null ? `${range[1]}-${range[2]}` : null
  if (reps === null) return null
  return { exerciseId, equipment, section: section as SectionType, format, unit, reps }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reading one stored movement record: the one fallback every consumer uses
// ─────────────────────────────────────────────────────────────────────────────

type StoredReference = NonNullable<MovementContextPayload['reference']>

/**
 * What a consumer may show or apply for one movement context.
 *
 *   · `decision` — a ready record under the current policy, its decision still
 *     applicable: an increase only through the day the engine said it holds
 *     and never for an explicit Recovery request; `none` is never a decision.
 *   · `reference` — hold the still-valid demonstrated load: an increase that
 *     has lapsed (or whose validity the record does not carry), an increase
 *     withheld for Recovery, a decision from another policy version, or a
 *     refresh that failed (new evidence was not folded in; the demonstrated
 *     load stands).
 *   · `defaults` — ordinary program defaults: no record, an unreadable one, no
 *     number, or a record that is pending or invalidated — the evidence it
 *     rested on changed (a correction or clear among it), so its number is
 *     suppressed until the next save refreshes it.
 */
export type PreparedGuidance =
  | { readonly kind: 'decision'; readonly decision: AdvisoryDecision; readonly reference: StoredReference | null }
  | {
      readonly kind: 'reference'
      readonly load: LoadAmount
      readonly reference: StoredReference
      readonly reason: 'increase_expired' | 'increase_unverified' | 'recovery' | 'older_policy' | 'refresh_failed'
    }
  | {
      readonly kind: 'defaults'
      readonly reason: 'no_record' | 'unreadable' | 'pending' | 'invalidated' | 'no_number' | 'no_reference'
    }

export interface GuidanceOptions {
  /**
   * An explicit Recovery request: a supported increase becomes the hold at the
   * demonstrated reference, as TASK-011's engine gives with `recovery: true`.
   */
  readonly recovery?: boolean
}

/**
 * The guidance one stored movement record supports on `today` (the request's
 * training day). Never an increase from a record that is not ready, current and
 * unexpired; never a number from a pending or invalidated one.
 */
export function preparedMovementGuidance(
  row: TrainingContextRow | null | undefined,
  today: string,
  options: GuidanceOptions = {},
): PreparedGuidance {
  if (row === null || row === undefined) return { kind: 'defaults', reason: 'no_record' }
  if (row.status === 'pending') return { kind: 'defaults', reason: 'pending' }
  if (row.status === 'invalidated') return { kind: 'defaults', reason: 'invalidated' }

  const reading = trainingContextReading(row)
  if (reading.payload.status !== 'ready' || reading.payload.value.kind !== 'movement') {
    return { kind: 'defaults', reason: 'unreadable' }
  }
  const { payload } = reading.payload.value
  const reference = payload.reference
  const hold = (reason: Extract<PreparedGuidance, { kind: 'reference' }>['reason']): PreparedGuidance =>
    reference === null ? { kind: 'defaults', reason: 'no_reference' } : { kind: 'reference', load: reference.load, reference, reason }

  if (row.status === 'failed') return hold('refresh_failed')
  const { decision } = payload
  if (decision === null || row.policy_version !== ADVISORY_POLICY_VERSION || !isCurrentAdvisoryDecision(decision)) {
    return hold('older_policy')
  }
  if (decision.kind === 'none') return { kind: 'defaults', reason: 'no_number' }
  if (decision.kind === 'increase') {
    // TASK-011's own date, carried with the record: an increase is never
    // honoured a day after the engine says it lapses. A record written before
    // the date was carried cannot show that, so its increase is not honoured.
    const through = payload.increase_valid_through
    if (through === undefined || through === null) return hold('increase_unverified')
    if (today > through) return hold('increase_expired')
    if (options.recovery === true) return hold('recovery')
  }
  return { kind: 'decision', decision, reference }
}

// ─────────────────────────────────────────────────────────────────────────────
// The lookup's scope and query
// ─────────────────────────────────────────────────────────────────────────────

/** What one composition asks the prepared context for. */
export interface PreparedContextScope {
  /** The request's training day, `YYYY-MM-DD`. */
  readonly date: string
  /** An explicit Recovery request. */
  readonly recovery: boolean
  /** The candidate pools this composition chooses from. */
  readonly sections: readonly SectionCandidates[]
}

const quoted = (values: readonly string[]) => `(${values.map((value) => `"${value.replaceAll('"', '""')}"`).join(',')})`

/**
 * The one PostgREST read (`training_contexts`): the caller's compact summary
 * and the movement records of the request's candidates — their exercise ids
 * and usable equipment, in the sections the engine can decide for — newest
 * first, summary first, at most `lookupRows` rows. Run with the caller's
 * token, so RLS remains the authority; `user_id` keeps it to the caller and
 * on the table's index.
 */
export function preparedContextQuery(userId: string, scope: PreparedContextScope): URLSearchParams {
  const guided = scope.sections.filter((section) => NUMERIC_GUIDANCE_SECTIONS.includes(section.section))
  const ids = [...new Set(guided.flatMap((section) => section.candidates.map((candidate) => candidate.exerciseId)))].sort()
  const equipment = [
    ...new Set(guided.flatMap((section) => section.candidates.flatMap((candidate) => candidate.usableEquipment))),
  ].sort()
  const summary = `context_key.eq.${SESSION_SUMMARY_CONTEXT_KEY}`
  const movements =
    ids.length > 0 && equipment.length > 0
      ? `,and(kind.eq.movement,exercise_id.in.${quoted(ids)},equipment_used.in.${quoted(equipment)})`
      : ''
  return new URLSearchParams({
    user_id: `eq.${userId}`,
    or: `(${summary}${movements})`,
    select: '*',
    // `session_summary` sorts after `movement` in the enum: descending puts the
    // summary first, so the row bound can never cut it.
    order: 'kind.desc,updated_at.desc,context_key.asc',
    limit: String(PREPARED_CONTEXT_BOUND.lookupRows),
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// The compact structured input
// ─────────────────────────────────────────────────────────────────────────────

type CompactMovement = CompactTrainingContext['movements'][number]

/** Whole days added to a `YYYY-MM-DD` date. */
function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10)
}

const relevanceKey = (exerciseId: string, equipment: string, section: SectionType) => `${exerciseId}|${equipment}|${section}`

/** Every (movement, equipment, section) this composition can prescribe. */
function relevantMovements(sections: readonly SectionCandidates[]): Set<string> {
  const relevant = new Set<string>()
  for (const section of sections) {
    for (const candidate of section.candidates) {
      for (const equipment of candidate.usableEquipment) relevant.add(relevanceKey(candidate.exerciseId, equipment, section.section))
    }
  }
  return relevant
}

/**
 * The summary's recent part: the newest dated sessions and seven-day periods
 * within `recentDays` of the request's day, each capped. Null when nothing is
 * recent — a summary that old is not a fact about now, and the ordinary
 * baseline applies.
 */
export function recentSummary(summary: SessionSummaryPayload, today: string): SessionSummaryPayload | null {
  const from = addDays(today, -(PREPARED_CONTEXT_BOUND.recentDays - 1))
  const sessions = summary.sessions
    .filter((session) => session.date >= from)
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, PREPARED_CONTEXT_BOUND.maxSessions)
  const periods = summary.periods
    .filter((period) => period.end >= from)
    .sort((left, right) => right.end.localeCompare(left.end))
    .slice(0, PREPARED_CONTEXT_BOUND.maxPeriods)
  if (sessions.length === 0 && periods.length === 0) return null
  return { ...summary, sessions, periods }
}

/** The stored summary, when it is ready, current and readable. */
function usableSummary(row: TrainingContextRow): SessionSummaryPayload | null {
  if (row.kind !== 'session_summary' || row.context_key !== SESSION_SUMMARY_CONTEXT_KEY) return null
  if (row.status !== 'ready' || row.policy_version !== SESSION_SUMMARY_POLICY_VERSION) return null
  const reading = trainingContextReading(row)
  return reading.payload.status === 'ready' && reading.payload.value.kind === 'session_summary' ? reading.payload.value.payload : null
}

/**
 * The compact structured context one composition is given, from the rows the
 * lookup read: the recent summary and, for each movement this request can
 * prescribe, the guidance its record supports today. Entries with nothing to
 * apply (ordinary defaults) are left out; a movement with several records
 * (another format, unit or band) keeps the one with the newest evidence. Null
 * when nothing is left: the ordinary baseline.
 */
export function compactTrainingContextFor(
  rows: readonly TrainingContextRow[],
  scope: PreparedContextScope,
): CompactTrainingContext | null {
  const stored = rows.map(usableSummary).find((summary) => summary !== null) ?? null
  const summary = stored === null ? null : recentSummary(stored, scope.date)

  const relevant = relevantMovements(scope.sections)
  const chosen = new Map<string, { readonly entry: CompactMovement; readonly section: SectionType; readonly lastDate: string }>()
  for (const row of rows) {
    if (row.kind !== 'movement' || row.exercise_id === null || row.equipment_used === null) continue
    const key = parseContextKey(row.context_key)
    if (key === null || key.exerciseId !== row.exercise_id || key.equipment !== row.equipment_used) continue
    const relevance = relevanceKey(row.exercise_id, row.equipment_used, key.section)
    if (!relevant.has(relevance)) continue

    const guidance = preparedMovementGuidance(row, scope.date, { recovery: scope.recovery })
    if (guidance.kind === 'defaults') continue
    const reading = trainingContextReading(row)
    if (reading.payload.status !== 'ready' || reading.payload.value.kind !== 'movement') continue
    const { payload } = reading.payload.value

    const entry: CompactMovement = {
      exercise_id: row.exercise_id,
      equipment: row.equipment_used,
      status: row.status,
      role: payload.role,
      reference: guidance.reference,
      // A held reference carries no decision: only a ready, current,
      // unexpired decision is passed on as one.
      decision: guidance.kind === 'decision' ? guidance.decision : null,
      conditioning_range: payload.conditioning_range,
      context_key: row.context_key,
    }
    const lastDate = payload.evidence.last_date ?? ''
    const held = chosen.get(relevance)
    if (
      held === undefined ||
      lastDate > held.lastDate ||
      (lastDate === held.lastDate && row.context_key < (held.entry.context_key ?? ''))
    ) {
      chosen.set(relevance, { entry, section: key.section, lastDate })
    }
  }

  const movements = [...chosen.values()]
    .sort(
      (left, right) =>
        SECTION_ORDER.indexOf(left.section) - SECTION_ORDER.indexOf(right.section) ||
        left.entry.exercise_id.localeCompare(right.entry.exercise_id) ||
        left.entry.equipment.localeCompare(right.entry.equipment),
    )
    .slice(0, PREPARED_CONTEXT_BOUND.maxMovements)
    .map(({ entry }) => entry)

  if (summary === null && movements.length === 0) return null
  return compactTrainingContextSchema.parse({ version: COMPACT_TRAINING_CONTEXT_VERSION, summary, movements })
}

// ─────────────────────────────────────────────────────────────────────────────
// What the request states for each movement
// ─────────────────────────────────────────────────────────────────────────────

/** The direction of a movement's load decision, as the request names it. */
export type LoadDecisionWord = 'increase' | 'hold' | 'decrease'

/** One movement guidance row of the request. */
export interface MovementGuidanceLine {
  readonly exerciseId: string
  readonly equipment: string
  readonly section: SectionType
  readonly reps: string
  readonly decision: LoadDecisionWord
}

/**
 * The movement guidance a request states: for each entry whose context key
 * names its section and rep band, and whose movement is a candidate in that
 * section with that equipment, the direction of its load decision — never a
 * load. A held reference (or any record that is not ready) is `hold`; only a
 * ready decision can say `increase`. Capped at `maxMovements`, in the order
 * given.
 */
export function movementGuidanceLines(
  context: CompactTrainingContext | null | undefined,
  sections: readonly SectionCandidates[],
): MovementGuidanceLine[] {
  if (context === null || context === undefined) return []
  const parsed = compactTrainingContextSchema.safeParse(context)
  if (!parsed.success) return []

  const relevant = relevantMovements(sections)
  const lines: MovementGuidanceLine[] = []
  const seen = new Set<string>()
  for (const movement of parsed.data.movements) {
    const key = movement.context_key === undefined ? null : parseContextKey(movement.context_key)
    if (key === null || key.exerciseId !== movement.exercise_id || key.equipment !== movement.equipment) continue
    const relevance = relevanceKey(movement.exercise_id, movement.equipment, key.section)
    if (!relevant.has(relevance) || seen.has(relevance)) continue
    const decision = loadDecisionWord(movement)
    if (decision === null) continue
    seen.add(relevance)
    lines.push({ exerciseId: movement.exercise_id, equipment: movement.equipment, section: key.section, reps: key.reps, decision })
    if (lines.length === PREPARED_CONTEXT_BOUND.maxMovements) break
  }
  return lines
}

function loadDecisionWord(movement: CompactMovement): LoadDecisionWord | null {
  if (movement.status !== 'ready' || movement.decision === null) return movement.reference === null ? null : 'hold'
  switch (movement.decision.kind) {
    case 'increase':
      return 'increase'
    case 'decrease':
      return 'decrease'
    case 'hold':
    case 'recognized_higher_actual':
      // Both suggest the demonstrated reference: hold it.
      return 'hold'
    case 'none':
      return null
  }
}
