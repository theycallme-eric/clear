/**
 * Workout v4 TASK-011 (REQ-012; AC-V4-012-01 … 07) — the advisory load policy.
 *
 * One code-owned, pure, versioned decision per comparable movement context:
 * `increase`, `hold`, `decrease`, `recognized_higher_actual` or `none`, each
 * with its load in its unit and per-hand meaning and the identity of the
 * evidence it rests on. The decision is TASK-002's `advisoryDecisionSchema`;
 * TASK-012 stores it in the prepared training context and generation, Review
 * and any training-record view read that stored decision rather than deriving
 * a baseline of their own. The evidence is TASK-008's confirmed observations
 * (`advisoryAttempts` adapts `ObservationEvidence`); nothing here fetches,
 * writes, reads a clock or reads the `load_anchors` estimate's arithmetic.
 *
 * The owner-accepted starting defaults (BRIEF §4.2, §4.7; CLOSURE_REVIEW),
 * app defaults rather than physiological cutoffs (`ADVISORY_POLICY`):
 *
 *   · **Scope.** Ordinary comparable fixed/range single-load resistance work
 *     only: the same movement, equipment, programming role (the section it was
 *     prescribed in), format (standard or superset), weight unit and rep band.
 *     Power, assisted load, top/back-off and pyramid schemes, conditioning
 *     formats and sections, conditioning load ranges, warm-ups, deloads and
 *     Recovery sessions never enter the numeric algorithm.
 *   · **The demonstrated reference.** Only a complete, fully measured,
 *     successful attempt at one load is ever a reference or a held load. The
 *     reference is the heaviest such load, except that a qualifying decrease
 *     resets it below the load that was failed, and after a gap (more than 14
 *     days between comparable attempts) the first successful return attempt
 *     reassesses it. An unsuccessful, unmeasured, mixed or unperformed load —
 *     a failed heavier choice, a prescription, a suggestion — never becomes
 *     the reference or the suggested load, and one lighter session without a
 *     gap never lowers it. With no successful attempt there is no number.
 *   · **Untried increase.** The next available equipment step above the
 *     reference, only after three complete upper-target attempts at that load
 *     on separate dates, all within eight weeks and the newest within 14 days
 *     of the evaluation date, with no comparable miss or supplied too-hard
 *     result since the oldest of them. The rep band is kept; reps above its
 *     top never widen it, and no rep target is changed here.
 *   · **Demonstrated higher actual.** A successful attempt above the
 *     reference (or, with no reference yet, above its own accepted target) is
 *     recognized at once, without the increase rule. A single heavier set
 *     never stands for unknown, absent or mixed sets.
 *   · **Contextual decrease.** Among the latest three complete attempts at the
 *     same prescribed load, at least two — the latest included — have a
 *     majority of intended working sets below the prescribed minimum, each of
 *     those marked too hard and performed at or below that load. The decrease
 *     goes below the lightest load those sets were failed at: to the heaviest
 *     supported successful actual below it, else the next lower available
 *     step. An isolated miss, high effort with the reps made, a miss without a
 *     too-hard mark or incomplete evidence never qualifies.
 *   · **Equipment steps.** Configured per equipment and unit
 *     (`ADVISORY_EQUIPMENT_STEPS`, overridable). Unknown equipment or unit
 *     means unknown availability: no next load is invented. There is no
 *     percentage step, no rounding to a rack and no fallback increment.
 *   · **Gaps.** No age-only decay. Prior performance keeps its date and its
 *     load; the increase rule's recency withholds an unsupported fresh
 *     increase; successful return actuals reassess the reference; an explicit
 *     Recovery request withholds an increase and invents no Recovery number.
 *   · **Separate meanings.** The demonstrated reference the decision rests on,
 *     the heaviest prior success, the last actual and the `load_anchors`
 *     estimate (carried through, never read by the decision) are four fields.
 *   · **Guidance.** Every decision is editable guidance. No mood, note,
 *     numeric RPE or questionnaire is read, and missing Effort is unknown.
 *
 * Contract: this header, `docs/journal/workout-v4-20261203/TASK-011.md`.
 */
import type { Enums } from '../data/database.types'
import {
  advisoryDecisionSchema,
  type AdvisoryDecision,
  type AdvisoryDecisionKind,
  type LoadAmount,
  type LoadAnchorInput,
} from './schemas'
import { evidenceDigest } from './v4-contracts'
import { ADVISORY_POLICY_VERSION, isCurrentAdvisoryDecision } from './v4-prepared-versions'
import type {
  BlockEvidence,
  EvidenceExclusion,
  FormatFamily,
  ObservationEvidence,
  PrescribedTarget,
  PrescriptionEvidence,
  SessionEvidence,
  SetObservation,
} from './v4-observation-evidence'

type WeightUnit = Enums<'weight_unit'>
type SectionType = Enums<'section_type'>
type SetEffort = Enums<'set_effort'>
type MovementPattern = Enums<'movement_pattern'>

// ─────────────────────────────────────────────────────────────────────────────
// The policy and its version
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The rule version every decision records. A change to any rule, default or
 * configured step below is a new version, so a stored decision from another
 * version is known to need a refresh (`isCurrentAdvisoryDecision`). Declared
 * in `v4-prepared-versions.ts` (Deno-importable, so generation's lookup reads
 * a stored record against this exact version) and re-exported here unchanged.
 */
export { ADVISORY_POLICY_VERSION, isCurrentAdvisoryDecision }

/** The owner-accepted starting defaults (BRIEF §4.2, §4.7). */
export const ADVISORY_POLICY = {
  version: ADVISORY_POLICY_VERSION,
  increase: {
    /** Complete comparable upper-target attempts at one load, on separate dates. */
    upperTargetDates: 3,
    /** Every one of them within eight weeks of the evaluation date. */
    windowDays: 56,
    /** The newest of them within 14 days of the evaluation date. */
    newestWithinDays: 14,
  },
  decrease: {
    /** The latest complete comparable attempts at one prescribed load that are read. */
    latestAttempts: 3,
    /** How many of those, the latest included, must qualify. */
    qualifyingAttempts: 2,
  },
} as const


// ─────────────────────────────────────────────────────────────────────────────
// The comparable context
// ─────────────────────────────────────────────────────────────────────────────

/** A fixed rep target or a rep range. Pyramids and ladders have no band. */
export type RepBand =
  | { readonly kind: 'fixed'; readonly reps: number }
  | { readonly kind: 'range'; readonly min: number; readonly max: number }

/** Everything two attempts must share to be compared. */
export interface ComparableContext {
  readonly exerciseId: string
  readonly equipment: string
  /** The programming role: the section the movement was prescribed in (TASK-008). */
  readonly role: SectionType
  /** How the block was performed (TASK-008's format family). */
  readonly format: FormatFamily
  /** The unit its loads were logged in. Loads are never converted between units. */
  readonly unit: WeightUnit
  readonly band: RepBand
}

function bandText(band: RepBand): string {
  return band.kind === 'fixed' ? `fixed:${band.reps}` : `range:${band.min}-${band.max}`
}

function bandMinimum(band: RepBand): number {
  return band.kind === 'fixed' ? band.reps : band.min
}

function bandTop(band: RepBand): number {
  return band.kind === 'fixed' ? band.reps : band.max
}

function bandValid(band: RepBand): boolean {
  const whole = (value: number) => Number.isSafeInteger(value) && value >= 1
  return band.kind === 'fixed' ? whole(band.reps) : whole(band.min) && whole(band.max) && band.min <= band.max
}

/**
 * The context's stable key: the prepared context's `context_key` and the
 * decision's `evidence.context_key`. Two attempts compare only under one key.
 */
export function advisoryContextKey(context: ComparableContext): string {
  return [
    'movement',
    context.exerciseId,
    context.equipment,
    context.role,
    context.format,
    context.unit,
    bandText(context.band),
  ].join('|')
}

/** Why work is outside the numeric algorithm. TASK-008's names, and four of its own. */
export type AdvisoryExclusion =
  | EvidenceExclusion
  /** A Power movement by its catalog pattern, wherever it was prescribed. */
  | 'power_pattern'
  /** Assistance inverts the load: more weight is an easier set. */
  | 'assisted_load'
  /** A non-fixed rep scheme: top/back-off, pyramid or ladder sets. */
  | 'top_back_off'
  /** The prescription carries a conditioning load range. */
  | 'conditioning_range'
  /** A load document this build cannot read. */
  | 'unreadable_load'
  /** No fixed or range rep target to compare against. */
  | 'unreadable_target'
  /** The working sets were logged in more than one unit. */
  | 'mixed_units'

/** Implements whose load assists rather than resists. */
export const ASSISTED_LOAD_EQUIPMENT: readonly string[] = ['assisted_pullup_dip']

const ORDINARY_FORMATS: ReadonlySet<FormatFamily> = new Set<FormatFamily>(['standard', 'superset'])

/** The reasons a context, by its own properties, is outside the numeric algorithm. */
export function contextExclusions(context: ComparableContext): readonly AdvisoryExclusion[] {
  const exclusions: AdvisoryExclusion[] = []
  if (context.role === 'warmup') exclusions.push('preparation_section')
  if (context.role === 'mobility' || context.role === 'cooldown') exclusions.push('recovery_section')
  if (!ORDINARY_FORMATS.has(context.format)) exclusions.push('conditioning_format')
  if (context.role === 'conditioning') exclusions.push('conditioning_section')
  if (context.role === 'skill_power') exclusions.push('power_role')
  if (ASSISTED_LOAD_EQUIPMENT.includes(context.equipment)) exclusions.push('assisted_load')
  if (!bandValid(context.band)) exclusions.push('unreadable_target')
  return exclusions
}

// ─────────────────────────────────────────────────────────────────────────────
// Configured equipment steps
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The loads an implement can actually be set to, in one unit, with what one
 * number means: `perHand` true for one hand's implement, false for a total,
 * null when unstated.
 *
 *   · `increment` — every whole multiple of `increment` (plates on a bar, a
 *     pin-loaded stack, a full dumbbell rack).
 *   · `loads` — exactly the listed loads (fixed kettlebells, a partial rack).
 */
export type EquipmentSteps =
  | { readonly kind: 'increment'; readonly increment: number; readonly perHand: boolean | null }
  | { readonly kind: 'loads'; readonly loads: readonly number[]; readonly perHand: boolean | null }

/** Steps by catalog equipment id and unit. Absent means availability is unknown. */
export type EquipmentStepConfig = Readonly<
  Record<string, Readonly<Partial<Record<WeightUnit, EquipmentSteps>>>>
>

function increments(lb: number, kg: number, perHand: boolean): Partial<Record<WeightUnit, EquipmentSteps>> {
  return {
    lb: { kind: 'increment', increment: lb, perHand },
    kg: { kind: 'increment', increment: kg, perHand },
  }
}

/**
 * The default configured steps: OVR-01 §"Data needed"'s `equipment_increments`
 * (barbell 5 lb / 2.5 kg; dumbbell 5 lb / 2 kg per hand; the kettlebells that
 * exist; machines 10 lb / 5 kg), restated under this policy's version so a
 * change to either is a deliberate one. The assisted machine is out of scope,
 * and nothing else has a step: there is no fallback increment.
 */
export const ADVISORY_EQUIPMENT_STEPS: EquipmentStepConfig = {
  barbell: increments(5, 2.5, false),
  dumbbells: increments(5, 2, true),
  kettlebells: {
    lb: { kind: 'loads', loads: [18, 26, 35, 44, 53, 62, 70], perHand: true },
    kg: { kind: 'loads', loads: [8, 12, 16, 20, 24, 28, 32], perHand: true },
  },
  cable_machine: increments(10, 5, false),
  leg_press: increments(10, 5, false),
  leg_curl_extension: increments(10, 5, false),
  hack_squat: increments(10, 5, false),
}

/** One implement's steps in one unit, or null when they are unknown or unusable. */
export function equipmentStepsFor(
  config: EquipmentStepConfig,
  equipment: string,
  unit: WeightUnit,
): EquipmentSteps | null {
  const steps = Object.hasOwn(config, equipment) ? config[equipment]?.[unit] : undefined
  if (steps === undefined) return null
  if (steps.kind === 'increment') {
    return Number.isFinite(steps.increment) && steps.increment > 0 ? steps : null
  }
  const usable = steps.loads.length > 0 && steps.loads.every((load) => Number.isFinite(load) && load > 0)
  return usable ? steps : null
}

/** Below this, two loads are the same load (floating-point noise, not a plate). */
const SAME_LOAD = 1e-6

function sameLoad(left: number, right: number): boolean {
  return Math.abs(left - right) < SAME_LOAD
}

/** Rid a computed step of floating-point noise. */
function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/** The lightest available load strictly above `load`, or null when none is known. */
export function nextStepAbove(steps: EquipmentSteps, load: number): number | null {
  if (steps.kind === 'increment') {
    return tidy((Math.floor(load / steps.increment + SAME_LOAD) + 1) * steps.increment)
  }
  const above = [...steps.loads].sort((left, right) => left - right).find((step) => step > load + SAME_LOAD)
  return above ?? null
}

/** The heaviest available load strictly below `load`, or null when none is known. */
export function nextStepBelow(steps: EquipmentSteps, load: number): number | null {
  if (steps.kind === 'increment') {
    const count = Math.ceil(load / steps.increment - SAME_LOAD) - 1
    return count >= 1 ? tidy(count * steps.increment) : null
  }
  const below = [...steps.loads].sort((left, right) => right - left).find((step) => step < load - SAME_LOAD)
  return below ?? null
}

// ─────────────────────────────────────────────────────────────────────────────
// Attempts: the input
// ─────────────────────────────────────────────────────────────────────────────

/** A load as recorded: one value in one unit. */
export interface RecordedLoad {
  readonly value: number
  readonly unit: WeightUnit
}

/**
 * One working set at its final confirmed revision. Reps, load and Effort are
 * all the policy reads: no RPE, mood or note has a field to arrive in.
 */
export interface AttemptSet {
  readonly id: string
  /** Migration 28's `mutation_revision`, for the evidence identity. */
  readonly revision: number
  readonly setNumber: number
  /** Null is not recorded; 0 is a measurement. */
  readonly reps: number | null
  /** The actual load; null when no weight was recorded. Never the prescribed one. */
  readonly load: RecordedLoad | null
  /** Null is unknown — never easy and never hard. */
  readonly effort: SetEffort | null
}

/** One performance of one prescription in one completed session. */
export interface AdvisoryAttempt {
  readonly sessionId: string
  readonly prescriptionId: string
  /** The training day, `YYYY-MM-DD`. */
  readonly date: string
  /** Orders two attempts on one day. */
  readonly completedAt: string
  readonly context: ComparableContext
  /** The prescribed working sets; null when the prescription states none. */
  readonly intendedSets: number | null
  /** The accepted absolute target, when the prescription stated one. */
  readonly prescribedLoad: RecordedLoad | null
  /** Working sets only (no warm-up sets). Sets past `intendedSets` are not read. */
  readonly sets: readonly AttemptSet[]
}

/** The `load_anchors` row's estimate, as a caller holds it. */
export type CapacityEstimateSource = Pick<
  LoadAnchorInput,
  'anchor_value' | 'unit' | 'confidence' | 'session_count' | 'last_session_date'
>

export interface AdvisoryInput {
  readonly context: ComparableContext
  /** Attempts of any context; only this context's are read. */
  readonly attempts: readonly AdvisoryAttempt[]
  /** The evaluation date, `YYYY-MM-DD`. Evidence dated after it is not read. */
  readonly asOf: string
  /** An explicit Recovery request: an increase is withheld. */
  readonly recovery?: boolean
  /** The configured steps; `ADVISORY_EQUIPMENT_STEPS` when omitted. */
  readonly steps?: EquipmentStepConfig
  /** The existing `load_anchors` estimate, carried as its own meaning and never read. */
  readonly capacityEstimate?: CapacityEstimateSource | null
}

// ─────────────────────────────────────────────────────────────────────────────
// The outcome
// ─────────────────────────────────────────────────────────────────────────────

/** Which rule decided, by name. */
export type AdvisoryReason =
  | 'out_of_scope'
  | 'no_evidence'
  /** No complete attempt at one load: nothing was demonstrated. */
  | 'incomplete_evidence'
  /** Complete attempts, none successful: no demonstrated load to suggest. */
  | 'no_successful_load'
  | 'increase_supported'
  /** The increase rule held, but no available step above is known: hold. */
  | 'increase_without_available_step'
  /** The increase rule held, but Recovery was requested: hold. */
  | 'increase_withheld_for_recovery'
  | 'recognized_higher_actual'
  | 'decrease_to_lower_successful_actual'
  | 'decrease_to_lower_step'
  /** The decrease rule held, but no lower load is known: no number. */
  | 'decrease_without_available_step'
  /** No comparable attempt in the last 14 days: the prior load is held, undecayed. */
  | 'hold_after_gap'
  /** The demonstrated reference, held. */
  | 'hold_reference'

/** A load that was performed, on the date it was performed. */
export interface DemonstratedLoad {
  readonly load: LoadAmount
  readonly date: string
  readonly sessionId: string
  /** The fewest reps made across the intended working sets. */
  readonly reps: number
  /** Every intended set reached the band's minimum. */
  readonly successful: boolean
  /** Every intended set reached the band's top. */
  readonly upperTarget: boolean
}

/** The newest attempt as it was performed, unknowns kept. */
export interface LastActual {
  readonly date: string
  readonly sessionId: string
  /** Every intended set holds reps and a load. */
  readonly complete: boolean
  /** The one working load, when every intended set was measured at it; null for mixed or unknown. */
  readonly load: LoadAmount | null
  /** Each intended set's own recorded load; null where none was recorded or the set is absent. */
  readonly setLoads: readonly (RecordedLoad | null)[]
}

/** The `load_anchors` estimate, unchanged: a numeric capacity estimate, not a working load. */
export interface CapacityEstimate {
  readonly meaning: 'estimated_one_rep_max'
  readonly source: 'load_anchors'
  readonly value: number
  readonly unit: WeightUnit
  readonly confidence: LoadAnchorInput['confidence']
  readonly sessionCount: number
  readonly lastSessionDate: string
}

/** `canonicalEvidence` / `evidenceDigest`'s input (TASK-002). */
export interface EvidenceObservation {
  readonly id: string
  readonly mutation_revision: number
}

export interface AdvisoryOutcome {
  readonly policyVersion: typeof ADVISORY_POLICY_VERSION
  readonly contextKey: string
  readonly context: ComparableContext
  readonly asOf: string
  readonly kind: AdvisoryDecisionKind
  /** The load suggested; null exactly when `kind` is `none`. */
  readonly suggested: LoadAmount | null
  readonly reason: AdvisoryReason
  /** Why the context is out of scope; empty when it is in scope. */
  readonly exclusions: readonly AdvisoryExclusion[]
  /** The rep band, exactly as prescribed. */
  readonly band: RepBand
  /** A suggestion is guidance the athlete may change; nothing here permits or refuses. */
  readonly guidance: 'editable'
  /**
   * The demonstrated successful load the decision rests on and a hold suggests.
   * Never an unsuccessful, unmeasured, mixed or unperformed load.
   */
  readonly reference: DemonstratedLoad | null
  /** The heaviest fully measured successful load, dated, never decayed. */
  readonly priorSuccessful: DemonstratedLoad | null
  readonly lastActual: LastActual | null
  readonly capacityEstimate: CapacityEstimate | null
  /** No comparable attempt within the last 14 days. */
  readonly gap: boolean
  /** The last date an `increase` holds without newer evidence; null for other kinds. */
  readonly increaseValidThrough: string | null
  /** Comparable attempts read. */
  readonly attemptsRead: number
  /** The intended working sets read, for the evidence identity. */
  readonly observations: readonly EvidenceObservation[]
}

// ─────────────────────────────────────────────────────────────────────────────
// Reading one attempt
// ─────────────────────────────────────────────────────────────────────────────

interface AttemptRead {
  readonly attempt: AdvisoryAttempt
  /** Per intended set number: its one working set, or null when absent or duplicated. */
  readonly intended: readonly (AttemptSet | null)[]
  /** The working sets the policy reads: intended set numbers only. */
  readonly read: readonly AttemptSet[]
  readonly complete: boolean
  readonly singleLoad: number | null
  readonly successful: boolean
  readonly upperTarget: boolean
  /** A measured intended set below the band's minimum. */
  readonly miss: boolean
  /** A supplied too-hard Effort on an intended set. */
  readonly tooHard: boolean
  /** The prescribed absolute load in the context's unit. */
  readonly prescribed: number | null
  /** The load the decrease rule groups by: the prescribed load, else the performed one. */
  readonly groupLoad: number | null
  readonly failing: boolean
  /** The lightest load a below-minimum, too-hard intended set was performed at. */
  readonly lowestFailedLoad: number | null
}

function readAttempt(attempt: AdvisoryAttempt, context: ComparableContext): AttemptRead {
  const stated = attempt.intendedSets
  /** The prescribed set count, or 0 when the prescription states none. */
  const count = stated !== null && Number.isSafeInteger(stated) && stated >= 1 ? stated : 0
  const counted = count > 0
  const minimum = bandMinimum(context.band)
  const top = bandTop(context.band)

  const read = counted
    ? attempt.sets.filter((set) => set.setNumber >= 1 && set.setNumber <= count)
    : [...attempt.sets]
  const intended: (AttemptSet | null)[] = counted
    ? Array.from({ length: count }, (_, index) => {
        const rows = read.filter((set) => set.setNumber === index + 1)
        return rows.length === 1 ? rows[0] : null
      })
    : []

  const measured = intended.filter(
    (set): set is AttemptSet & { readonly reps: number; readonly load: RecordedLoad } =>
      set !== null && set.reps !== null && set.load !== null && set.load.unit === context.unit && set.load.value > 0,
  )
  const complete = counted && measured.length === count
  const first = measured[0]
  const singleLoad =
    complete && first !== undefined && measured.every((set) => sameLoad(set.load.value, first.load.value))
      ? first.load.value
      : null
  const successful = singleLoad !== null && measured.every((set) => set.reps >= minimum)
  const upperTarget = successful && measured.every((set) => set.reps >= top)

  const prescribed =
    attempt.prescribedLoad !== null && attempt.prescribedLoad.unit === context.unit && attempt.prescribedLoad.value > 0
      ? attempt.prescribedLoad.value
      : null
  const groupLoad = prescribed ?? singleLoad
  const failingSets =
    complete && groupLoad !== null
      ? measured.filter((set) => set.reps < minimum && set.effort === 'too_hard' && set.load.value <= groupLoad + SAME_LOAD)
      : []

  return {
    attempt,
    intended,
    read,
    complete,
    singleLoad,
    successful,
    upperTarget,
    miss: read.some((set) => set.reps !== null && set.reps < minimum),
    tooHard: read.some((set) => set.effort === 'too_hard'),
    prescribed,
    groupLoad,
    failing: complete && failingSets.length * 2 > count,
    lowestFailedLoad: failingSets.length === 0 ? null : Math.min(...failingSets.map((set) => set.load.value)),
  }
}

/** Newest first: training day, then completion, then identity for a stable order. */
function newestFirst(left: AdvisoryAttempt, right: AdvisoryAttempt): number {
  return (
    right.date.localeCompare(left.date) ||
    right.completedAt.localeCompare(left.completedAt) ||
    left.sessionId.localeCompare(right.sessionId) ||
    left.prescriptionId.localeCompare(right.prescriptionId)
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Dates
// ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Whole days since the epoch for a real `YYYY-MM-DD`, or null. */
function dayOf(date: string): number | null {
  if (!ISO_DATE.test(date)) return null
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(ms)) return null
  const day = ms / DAY_MS
  return dateOf(day) === date ? day : null
}

function dateOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to`; 0 when either is not a real date. */
function daysBetween(from: string, to: string): number {
  const start = dayOf(from)
  const end = dayOf(to)
  return start === null || end === null ? 0 : end - start
}

// ─────────────────────────────────────────────────────────────────────────────
// The decision
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The policy over one comparable context's attempts. Pure and total: the same
 * input always gives the same outcome, and the input is never changed.
 */
export function evaluateAdvisoryPolicy(input: AdvisoryInput): AdvisoryOutcome {
  const { context, asOf } = input
  const asOfDay = dayOf(asOf)
  if (asOfDay === null) throw new RangeError(`asOf must be a YYYY-MM-DD date, got ${JSON.stringify(asOf)}`)

  const contextKey = advisoryContextKey(context)
  const steps = equipmentStepsFor(input.steps ?? ADVISORY_EQUIPMENT_STEPS, context.equipment, context.unit)
  const amount = (value: number): LoadAmount => ({
    value: tidy(value),
    unit: context.unit,
    per_hand: steps?.perHand ?? null,
  })
  const exclusions = contextExclusions(context)

  const common: Pick<
    AdvisoryOutcome,
    'policyVersion' | 'contextKey' | 'context' | 'asOf' | 'exclusions' | 'band' | 'guidance' | 'capacityEstimate'
  > = {
    policyVersion: ADVISORY_POLICY_VERSION,
    contextKey,
    context,
    asOf,
    exclusions,
    band: context.band,
    guidance: 'editable',
    capacityEstimate: capacityEstimateOf(input.capacityEstimate ?? null),
  }

  if (exclusions.length > 0) {
    return {
      ...common,
      kind: 'none',
      suggested: null,
      reason: 'out_of_scope',
      reference: null,
      priorSuccessful: null,
      lastActual: null,
      gap: false,
      increaseValidThrough: null,
      attemptsRead: 0,
      observations: [],
    }
  }

  const reads = input.attempts
    .filter((attempt) => {
      const day = dayOf(attempt.date)
      return (
        attempt.sets.length > 0 &&
        day !== null &&
        day <= asOfDay &&
        advisoryContextKey(attempt.context) === contextKey
      )
    })
    .sort(newestFirst)
    .map((attempt) => readAttempt(attempt, context))

  const newest = reads[0]
  const held = demonstratedReference(reads)
  const reference = held.reference === null ? null : demonstrated(held.reference, amount)
  const gap = newest !== undefined && asOfDay - (dayOf(newest.attempt.date) ?? asOfDay) > ADVISORY_POLICY.increase.newestWithinDays

  const result = (
    kind: AdvisoryDecisionKind,
    suggested: number | null,
    reason: AdvisoryReason,
    increaseValidThrough: string | null = null,
  ): AdvisoryOutcome => ({
    ...common,
    kind,
    suggested: suggested === null ? null : amount(suggested),
    reason,
    reference,
    priorSuccessful: heaviestSuccess(reads, amount),
    lastActual: newest === undefined ? null : lastActualOf(newest, amount),
    gap,
    increaseValidThrough,
    attemptsRead: reads.length,
    observations: reads.flatMap((read) => read.read.map((set) => ({ id: set.id, mutation_revision: set.revision }))),
  })

  if (newest === undefined) return result('none', null, 'no_evidence')

  // ── Contextual decrease ──
  const decrease = decreaseAt(reads)
  if (decrease !== null) {
    const lowerActual = heaviestSuccessBelow(reads, decrease.failedLoad)?.singleLoad ?? null
    if (lowerActual !== null) return result('decrease', lowerActual, 'decrease_to_lower_successful_actual')
    const lowerStep = steps === null ? null : nextStepBelow(steps, decrease.failedLoad)
    if (lowerStep !== null) return result('decrease', lowerStep, 'decrease_to_lower_step')
    return result('none', null, 'decrease_without_available_step')
  }

  const referenceLoad = held.reference?.singleLoad ?? null
  if (referenceLoad === null) {
    return result('none', null, reads.some((read) => read.complete) ? 'no_successful_load' : 'incomplete_evidence')
  }

  // ── Untried increase ──
  const validThrough = increaseGate(reads, referenceLoad, asOfDay)
  if (validThrough !== null) {
    if (input.recovery === true) return result('hold', referenceLoad, 'increase_withheld_for_recovery')
    const next = steps === null ? null : nextStepAbove(steps, referenceLoad)
    if (next === null) return result('hold', referenceLoad, 'increase_without_available_step')
    return result('increase', next, 'increase_supported', validThrough)
  }

  // ── Demonstrated higher actual: the newest complete attempt raised the reference ──
  if (held.raisedBy !== null && held.raisedBy === reads.find((read) => read.complete)) {
    return result('recognized_higher_actual', referenceLoad, 'recognized_higher_actual')
  }

  return result('hold', referenceLoad, gap ? 'hold_after_gap' : 'hold_reference')
}

interface HeldReference {
  /** The attempt that demonstrates the reference load, or null when none does. */
  readonly reference: AttemptRead | null
  /** The attempt whose success last raised the reference, while it still stands. */
  readonly raisedBy: AttemptRead | null
}

/**
 * The demonstrated reference, replayed oldest to newest so every consumer gets
 * the same answer from the same evidence. `reads` is newest first.
 *
 *   · Only a successful single-load attempt can set it.
 *   · A heavier success raises it at once; the same load refreshes its date; a
 *     lighter success leaves it where it is — unless it is the first success
 *     after a gap, which reassesses it.
 *   · A qualifying decrease resets it to the heaviest success below the load
 *     that was failed, or to nothing until a lighter load is demonstrated.
 */
function demonstratedReference(reads: readonly AttemptRead[]): HeldReference {
  let reference: AttemptRead | null = null
  let raisedBy: AttemptRead | null = null
  let reassess = false

  for (let index = reads.length - 1; index >= 0; index -= 1) {
    const read = reads[index]
    const previous = reads[index + 1]
    if (previous !== undefined && daysBetween(previous.attempt.date, read.attempt.date) > ADVISORY_POLICY.increase.newestWithinDays) {
      reassess = true
    }

    const load = read.singleLoad
    if (read.successful && load !== null) {
      const before = reference?.singleLoad ?? null
      if (before === null || reassess) {
        const raised = before === null ? read.prescribed !== null && load > read.prescribed + SAME_LOAD : load > before + SAME_LOAD
        reference = read
        raisedBy = raised ? read : null
        reassess = false
      } else if (load > before + SAME_LOAD) {
        reference = read
        raisedBy = read
      } else if (sameLoad(load, before)) {
        reference = read
        raisedBy = null
      }
    }

    const decrease = decreaseAt(reads.slice(index))
    if (decrease !== null) {
      reference = heaviestSuccessBelow(reads.slice(index), decrease.failedLoad)
      raisedBy = null
    }
  }

  return { reference, raisedBy }
}

/**
 * The contextual decrease over `reads` (newest first), as of its newest
 * attempt: the lightest load the qualifying failures were performed at, or
 * null when the rule does not hold.
 */
function decreaseAt(reads: readonly AttemptRead[]): { readonly failedLoad: number } | null {
  const latest = reads.find((read) => read.complete)
  if (latest === undefined || !latest.failing || latest.groupLoad === null) return null
  const prescribedLoad = latest.groupLoad
  const failing = reads
    .filter((read) => read.complete && read.groupLoad !== null && sameLoad(read.groupLoad, prescribedLoad))
    .slice(0, ADVISORY_POLICY.decrease.latestAttempts)
    .filter((read) => read.failing)
  if (failing.length < ADVISORY_POLICY.decrease.qualifyingAttempts) return null
  const failedLoads = failing.flatMap((read) => (read.lowestFailedLoad === null ? [] : [read.lowestFailedLoad]))
  return failedLoads.length === 0 ? null : { failedLoad: Math.min(...failedLoads) }
}

/**
 * The increase rule at the reference load: the date through which it holds,
 * or null. `reads` is newest first.
 */
function increaseGate(reads: readonly AttemptRead[], load: number, asOfDay: number): string | null {
  const { upperTargetDates, windowDays, newestWithinDays } = ADVISORY_POLICY.increase
  const dates: string[] = []
  for (const read of reads) {
    if (!read.upperTarget || read.singleLoad === null || !sameLoad(read.singleLoad, load)) continue
    const day = dayOf(read.attempt.date)
    if (day === null || asOfDay - day > windowDays) continue
    if (!dates.includes(read.attempt.date)) dates.push(read.attempt.date)
  }
  if (dates.length < upperTargetDates) return null

  const counted = dates.slice(0, upperTargetDates)
  const newestDay = dayOf(counted[0])
  const oldest = counted[counted.length - 1]
  if (newestDay === null || asOfDay - newestDay > newestWithinDays) return null

  const interrupted = reads.some((read) => read.attempt.date >= oldest && (read.miss || read.tooHard))
  return interrupted ? null : dateOf(newestDay + newestWithinDays)
}

/** The heaviest successful attempt strictly below `load`, the newest of equals. `reads` is newest first. */
function heaviestSuccessBelow(reads: readonly AttemptRead[], load: number): AttemptRead | null {
  let best: AttemptRead | null = null
  for (const read of reads) {
    if (!read.successful || read.singleLoad === null || read.singleLoad >= load - SAME_LOAD) continue
    if (best === null || (best.singleLoad !== null && read.singleLoad > best.singleLoad + SAME_LOAD)) best = read
  }
  return best
}

function demonstrated(read: AttemptRead, amount: (value: number) => LoadAmount): DemonstratedLoad | null {
  if (read.singleLoad === null) return null
  const reps = read.intended.map((set) => set?.reps ?? 0)
  return {
    load: amount(read.singleLoad),
    date: read.attempt.date,
    sessionId: read.attempt.sessionId,
    reps: Math.min(...reps),
    successful: read.successful,
    upperTarget: read.upperTarget,
  }
}

/** The heaviest successful attempt, the newest of equals. `reads` is newest first. */
function heaviestSuccess(
  reads: readonly AttemptRead[],
  amount: (value: number) => LoadAmount,
): DemonstratedLoad | null {
  let best: AttemptRead | null = null
  for (const read of reads) {
    if (!read.successful || read.singleLoad === null) continue
    if (best === null || (best.singleLoad !== null && read.singleLoad > best.singleLoad + SAME_LOAD)) best = read
  }
  return best === null ? null : demonstrated(best, amount)
}

function lastActualOf(read: AttemptRead, amount: (value: number) => LoadAmount): LastActual {
  const sets = read.intended.length > 0 ? read.intended : read.read
  return {
    date: read.attempt.date,
    sessionId: read.attempt.sessionId,
    complete: read.complete,
    load: read.singleLoad === null ? null : amount(read.singleLoad),
    setLoads: sets.map((set) => (set === null || set.load === null ? null : { value: set.load.value, unit: set.load.unit })),
  }
}

function capacityEstimateOf(source: CapacityEstimateSource | null): CapacityEstimate | null {
  if (source === null) return null
  return {
    meaning: 'estimated_one_rep_max',
    source: 'load_anchors',
    value: source.anchor_value,
    unit: source.unit,
    confidence: source.confidence,
    sessionCount: source.session_count,
    lastSessionDate: source.last_session_date,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The stored decision (TASK-002's `advisoryDecisionSchema`)
// ─────────────────────────────────────────────────────────────────────────────

export interface DecisionEvidence {
  /** SHA-256 of the outcome's observations (`evidenceDigest`). */
  readonly digest: string | null
  /** The prepared context record's monotonic `source_revision`, when there is one. */
  readonly sourceRevision?: number | null
}

/**
 * The outcome as TASK-002's versioned decision: rule version, kind, load and
 * evidence identity. Refuses (throws) a decision with no evidence identity.
 */
export function advisoryDecisionOf(outcome: AdvisoryOutcome, evidence: DecisionEvidence): AdvisoryDecision {
  return advisoryDecisionSchema.parse({
    rule_version: outcome.policyVersion,
    kind: outcome.kind,
    suggested: outcome.suggested,
    evidence: {
      context_key: outcome.contextKey,
      source_revision: evidence.sourceRevision ?? null,
      digest: evidence.digest,
    },
  })
}

export interface AdvisoryResult {
  readonly outcome: AdvisoryOutcome
  readonly decision: AdvisoryDecision
}

/** The policy and its decision, with the digest of the observations it read. */
export async function decideAdvisoryLoad(
  input: AdvisoryInput & { readonly sourceRevision?: number | null },
): Promise<AdvisoryResult> {
  const outcome = evaluateAdvisoryPolicy(input)
  const digest = await evidenceDigest(outcome.observations)
  return { outcome, decision: advisoryDecisionOf(outcome, { digest, sourceRevision: input.sourceRevision }) }
}

// ─────────────────────────────────────────────────────────────────────────────
// From TASK-008's confirmed observation evidence
// ─────────────────────────────────────────────────────────────────────────────

/** A performed prescription the numeric algorithm does not read, and why. */
export interface ExcludedPrescription {
  readonly sessionId: string
  readonly prescriptionId: string
  readonly exerciseId: string
  readonly equipment: string
  readonly exclusions: readonly AdvisoryExclusion[]
}

export interface AdvisoryEvidence {
  readonly attempts: readonly AdvisoryAttempt[]
  readonly excluded: readonly ExcludedPrescription[]
}

export interface AdvisoryEvidenceOptions {
  /** The catalog movement pattern, when the caller has the catalog: a Power movement is excluded wherever it sits. */
  readonly movementPatternOf?: (exerciseId: string) => MovementPattern | null | undefined
}

/**
 * Every performed prescription of TASK-008's evidence, as a comparable attempt
 * or as an exclusion with its reasons. A prescription with no working set was
 * not performed and is neither. Session feedback, notes, numeric RPE, block
 * results and timed movement results are not read.
 */
export function advisoryAttempts(
  evidence: ObservationEvidence,
  options: AdvisoryEvidenceOptions = {},
): AdvisoryEvidence {
  const attempts: AdvisoryAttempt[] = []
  const excluded: ExcludedPrescription[] = []

  for (const session of evidence.sessions) {
    for (const block of session.blocks) {
      for (const prescription of block.prescriptions) {
        const working = prescription.sets.filter((set) => !set.warmup)
        if (working.length === 0) continue
        const reading = attemptOf(session, block, prescription, working, options)
        if ('exclusions' in reading) excluded.push(reading)
        else attempts.push(reading)
      }
    }
  }

  return { attempts, excluded }
}

function attemptOf(
  session: SessionEvidence,
  block: BlockEvidence,
  prescription: PrescriptionEvidence,
  working: readonly SetObservation[],
  options: AdvisoryEvidenceOptions,
): AdvisoryAttempt | ExcludedPrescription {
  const exclusions = new Set<AdvisoryExclusion>()
  for (const set of working) for (const exclusion of set.evidence.exclusions) exclusions.add(exclusion)
  if (block.format.repScheme !== 'fixed') exclusions.add('top_back_off')
  if (ASSISTED_LOAD_EQUIPMENT.includes(prescription.equipment)) exclusions.add('assisted_load')
  if (options.movementPatternOf?.(prescription.exerciseId) === 'power') exclusions.add('power_pattern')
  if (prescription.load.kind === 'range') exclusions.add('conditioning_range')
  if (prescription.load.kind === 'unreadable') exclusions.add('unreadable_load')

  const band = bandOf(prescription.target)
  if (band === null && !exclusions.has('sequence_target')) exclusions.add('unreadable_target')
  const units = [...new Set(working.map((set) => set.weightUnit))]
  if (units.length !== 1) exclusions.add('mixed_units')

  const unit = units[0]
  if (band !== null && unit !== undefined) {
    const context: ComparableContext = {
      exerciseId: prescription.exerciseId,
      equipment: prescription.equipment,
      role: prescription.role,
      format: block.format.family,
      unit,
      band,
    }
    for (const exclusion of contextExclusions(context)) exclusions.add(exclusion)
    if (exclusions.size === 0) {
      return {
        sessionId: session.id,
        prescriptionId: prescription.id,
        date: session.date,
        completedAt: session.completedAt,
        context,
        intendedSets: prescription.target.sets,
        prescribedLoad: prescribedLoadOf(prescription, unit),
        sets: working.map((set) => ({
          id: set.id,
          revision: set.revision,
          setNumber: set.setNumber,
          reps: set.reps,
          load: set.load === null ? null : { value: set.load.value, unit: set.load.unit },
          effort: set.effort,
        })),
      }
    }
  }

  return {
    sessionId: session.id,
    prescriptionId: prescription.id,
    exerciseId: prescription.exerciseId,
    equipment: prescription.equipment,
    exclusions: [...exclusions],
  }
}

function bandOf(target: PrescribedTarget): RepBand | null {
  const band: RepBand | null =
    target.kind === 'fixed' && target.value !== null
      ? { kind: 'fixed', reps: target.value }
      : target.kind === 'range' && target.min !== null && target.max !== null
        ? { kind: 'range', min: target.min, max: target.max }
        : null
  return band !== null && bandValid(band) ? band : null
}

/**
 * The accepted absolute target. A recommendation states its own unit; a
 * legacy absolute target has none, and is read in the unit stamped on the sets
 * logged against it (the profile's unit when both were written).
 */
function prescribedLoadOf(prescription: PrescriptionEvidence, unit: WeightUnit): RecordedLoad | null {
  const { accepted } = prescription
  if (accepted.kind === 'recommendation') {
    const load = accepted.recommendation.accepted?.load ?? null
    return load === null ? null : { value: load.value, unit: load.unit }
  }
  if (accepted.kind === 'legacy' && accepted.target !== null && accepted.target > 0) {
    return { value: accepted.target, unit }
  }
  return null
}

/** Attempts grouped by comparable context, in key order. */
export function advisoryContexts(
  attempts: readonly AdvisoryAttempt[],
): readonly { readonly key: string; readonly context: ComparableContext; readonly attempts: readonly AdvisoryAttempt[] }[] {
  const groups = new Map<string, { key: string; context: ComparableContext; attempts: AdvisoryAttempt[] }>()
  for (const attempt of attempts) {
    const key = advisoryContextKey(attempt.context)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { key, context: attempt.context, attempts: [attempt] })
    else group.attempts.push(attempt)
  }
  return [...groups.values()].sort((left, right) => left.key.localeCompare(right.key))
}
