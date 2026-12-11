/**
 * Workout v4 TASK-015 (REQ-015; AC-V4-015-01 … 05) — the optional
 * conditioning load range: when one may be emitted, how it is validated, and
 * how the ordinary target row reads it.
 *
 *   · **Switched off.** A range is only ever the reviewed same-context
 *     source's (TASK-036's `LOAD-RANGE-RULE`, owner Eric), and that rule is
 *     still open. Owner decision 4 (2026-12-02): ranges ship switched off
 *     until it is set, so `LOAD_RANGE_RULE` is null and every path — full
 *     generation, section regeneration and both swaps — emits no range.
 *   · **One gate** (`conditioningRangeFor`) decides whether a range may stand
 *     for one conditioning prescription: the rule is set; the movement is
 *     loaded conditioning work on equipment the athlete has, with configured
 *     steps; a ready, readable prepared record for the same movement,
 *     equipment and format rests on confirmed history and carries a range
 *     derived under the rule's source version; the range's unit is the
 *     athlete's and its per-hand meaning the implement's. Then the record's
 *     own range is the answer, unchanged: no endpoint, formula, maximum or
 *     percentage is computed here, and nothing else is a source.
 *   · **Output validation** (`outputRangeViolations`): a composed reply never
 *     supplies a range of its own. Any range a reply carries goes through the
 *     existing bounded correction, then the typed failure (`validate.ts`);
 *     the schema already refuses non-finite, non-positive or unordered bounds
 *     and a range beside a scalar load.
 *   · **Readers.** A range reads as `20–25 lb per hand` in the ordinary
 *     target row (`prescribedRangeText`) — never a midpoint, never a bound as
 *     a performed weight, and nothing at all for a range this build cannot
 *     read. Actuals stay the logged row's one optional `weight`.
 *
 * Pure and React-free; Deno-importable (explicit `.ts` specifiers), so the
 * Edge validator and the app read the same rule. Contract:
 * `docs/specs/V4_ADDITIVE_CONTRACTS.md` §3, `docs/journal/workout-v4-20261203/TASK-015.md`.
 */
import type { Enums } from '../data/database.types.ts'
import type { GenerationOutput, LoadRange, TrainingContextRow } from './schemas.ts'
import { readLoadRange, trainingContextReading } from './v4-contracts.ts'

type LoadGuidance = Enums<'load_guidance'>
type SectionType = Enums<'section_type'>
type StructureType = Enums<'structure_type'>
type WeightUnit = Enums<'weight_unit'>

// ─────────────────────────────────────────────────────────────────────────────
// The rule, and the one gate
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The reviewed range rule, once the owner sets it: the source version a
 * stored range must have been derived under (`load_range.source_version`).
 * The rule names its source; this module never derives a bound itself.
 */
export interface LoadRangeRule {
  readonly sourceVersion: string
}

/**
 * `LOAD-RANGE-RULE` — TASK-036's open definition dependency
 * (`LOAD_DEFINITION_DEPENDENCIES`, owner Eric). Null: no reviewed range source
 * is delivered, so no numeric range is emitted anywhere (owner decision 4,
 * 2026-12-02: ranges ship switched off until it is set).
 */
export const LOAD_RANGE_RULE: LoadRangeRule | null = null

/** What an implement's numbers mean: TASK-011's configured steps (`EquipmentSteps`). */
export interface ImplementSteps {
  /** True per hand/implement, false a total, null unstated. */
  readonly perHand: boolean | null
}

/** One conditioning prescription a range would guide, and what could support it. */
export interface RangeRequest {
  readonly sectionType: SectionType
  /** The block's format: a range belongs to the context it was observed in. */
  readonly structureType: StructureType
  readonly exerciseId: string
  readonly equipment: string
  readonly loadType: LoadGuidance
  /** The athlete has this implement here (the candidate's usable equipment names it). */
  readonly equipmentAvailable: boolean
  /** The implement's configured steps in the athlete's unit; null when it has none. */
  readonly steps: ImplementSteps | null
  /** The unit the athlete logs in; null while unknown — a unit is never guessed. */
  readonly unit: WeightUnit | null
  /** The stored prepared record for this movement and equipment, if one was read. */
  readonly record: TrainingContextRow | null
}

export type RangeOmission =
  /** `LOAD-RANGE-RULE` is not set: the shipped state. */
  | 'rule_unset'
  /** Not a conditioning prescription: resistance work keeps its single target. */
  | 'not_conditioning'
  /** The body is the load: no implement weight to guide. */
  | 'bodyweight'
  /** An explicit weight or percentage is prescribed; a range beside it would be ambiguous. */
  | 'stated_load'
  /** The implement is not available here, or has no configured steps to choose a load on. */
  | 'equipment_unavailable'
  /** The athlete's unit is unknown. */
  | 'unit_unknown'
  /** No ready, readable prepared record for this movement, equipment and format. */
  | 'no_source'
  /** The record rests on no confirmed observation: ungrounded history. */
  | 'ungrounded'
  /** The record carries no range, or one derived under another source version. */
  | 'unsupported'
  /** The range's unit or per-hand meaning is not this context's. */
  | 'inconsistent'

export type RangeDecision =
  | { readonly kind: 'range'; readonly range: LoadRange }
  | { readonly kind: 'omitted'; readonly reason: RangeOmission }

const omitted = (reason: RangeOmission): RangeDecision => ({ kind: 'omitted', reason })

/** A load the prescription states itself, in a weight or a percentage of one. */
const STATED_LOADS: ReadonlySet<LoadGuidance> = new Set(['absolute', 'percent_1rm'])

/**
 * Whether a conditioning range may stand for this prescription, and which.
 * Only the reviewed source's own stored range is ever returned, copied
 * exactly; every other case is a named omission and shows no number.
 */
export function conditioningRangeFor(
  request: RangeRequest,
  rule: LoadRangeRule | null = LOAD_RANGE_RULE,
): RangeDecision {
  if (rule === null) return omitted('rule_unset')
  if (request.sectionType !== 'conditioning') return omitted('not_conditioning')
  if (request.equipment === 'bodyweight' || request.loadType === 'bodyweight') return omitted('bodyweight')
  if (STATED_LOADS.has(request.loadType)) return omitted('stated_load')
  if (!request.equipmentAvailable || request.steps === null) return omitted('equipment_unavailable')
  if (request.unit === null) return omitted('unit_unknown')

  const record = request.record
  if (
    record === null ||
    record.kind !== 'movement' ||
    record.exercise_id !== request.exerciseId ||
    record.equipment_used !== request.equipment
  ) {
    return omitted('no_source')
  }
  const reading = trainingContextReading(record)
  if (!reading.usable || reading.payload.status !== 'ready' || reading.payload.value.kind !== 'movement') {
    return omitted('no_source')
  }
  const payload = reading.payload.value.payload
  if (payload.role !== 'conditioning' || payload.structure_type !== request.structureType) return omitted('no_source')
  if (payload.evidence.observation_count === 0 || payload.evidence.last_date === null) return omitted('ungrounded')

  const range = payload.conditioning_range
  if (range === null || range.source_version !== rule.sourceVersion) return omitted('unsupported')
  if (range.unit !== request.unit) return omitted('inconsistent')
  if (request.steps.perHand !== null && range.per_hand !== request.steps.perHand) return omitted('inconsistent')

  return { kind: 'range', range }
}

// ─────────────────────────────────────────────────────────────────────────────
// Output validation: full generation, section regeneration and both swaps
// ─────────────────────────────────────────────────────────────────────────────

export interface RangeViolation {
  /** `sections[3].blocks[0].exercises[0].load_range` — the field, never the payload. */
  readonly path: string
  readonly reason: RangeOmission | 'not_composed'
  readonly message: string
}

/**
 * Every range a composed reply carries. A reply is never the reviewed
 * source: the server reads no conditioning range source (TASK-013's bounded
 * lookup reads only the numeric-guidance sections, and no unit), so the gate
 * omits each one — `rule_unset` while `LOAD-RANGE-RULE` is open — and the
 * correction asks the model to leave the key out. Malformed bounds never
 * reach here: `generationOutputSchema` refuses them first, through the same
 * bounded correction. Nothing is rewritten.
 */
export function outputRangeViolations(
  workout: GenerationOutput,
  rule: LoadRangeRule | null = LOAD_RANGE_RULE,
): readonly RangeViolation[] {
  const violations: RangeViolation[] = []
  workout.sections.forEach((section, sectionIndex) => {
    section.blocks.forEach((block, blockIndex) => {
      block.exercises.forEach((exercise, exerciseIndex) => {
        if (exercise.load_range === null || exercise.load_range === undefined) return
        const decision = conditioningRangeFor({
          sectionType: section.section_type,
          structureType: block.structure_type,
          exerciseId: exercise.exercise_id,
          equipment: exercise.equipment,
          loadType: exercise.load_type,
          equipmentAvailable: true,
          steps: null,
          unit: null,
          record: null,
        }, rule)
        const reason = decision.kind === 'omitted' ? decision.reason : 'not_composed'
        violations.push({
          path: `sections[${sectionIndex}].blocks[${blockIndex}].exercises[${exerciseIndex}].load_range`,
          reason,
          message: reason === 'rule_unset'
            ? 'conditioning load ranges are switched off; omit load_range and keep one load guidance'
            : 'a load range comes only from the reviewed range source, never from the composition; omit load_range',
        })
      })
    })
  })
  return violations
}

// ─────────────────────────────────────────────────────────────────────────────
// Readers: the ordinary target row
// ─────────────────────────────────────────────────────────────────────────────

const amount = (value: number) => String(value)

/**
 * `20–25 lb per hand`, `40–50 kg`: both bounds, one unit, and the per-hand
 * meaning when the range states it — the rep-range dash the row already uses
 * for reps. Equal bounds read as the one load. Never a midpoint.
 */
export function loadRangeText(range: LoadRange): string {
  const span = range.lower === range.upper ? amount(range.lower) : `${amount(range.lower)}–${amount(range.upper)}`
  return `${span} ${range.unit}${range.per_hand ? ' per hand' : ''}`
}

/** The column a range is read from, on a composed prescription or a saved row. */
export interface LoadRangeSource {
  readonly load_range?: unknown
}

/**
 * The range a prescription carries, as its target row states it, or null:
 * no range (the row then reads its own single load guidance, as it always
 * has) or a range this build cannot read (no number is shown for it). Read
 * from the prescription or saved row alone — never recalculated.
 */
export function prescribedRangeText(source: LoadRangeSource): string | null {
  const reading = readLoadRange(source.load_range)
  return reading.status === 'ready' ? loadRangeText(reading.value) : null
}
