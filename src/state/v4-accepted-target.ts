/**
 * Workout v4 TASK-014 (REQ-014; AC-V4-014-01 … 05) — the prepared decision in
 * the movement target row, and the accepted target it becomes.
 *
 *   · **One reading.** Review's suggestion is TASK-012's stored movement
 *     record read through the one fallback every consumer uses
 *     (`preparedMovementGuidance`, `v4-generation-context.ts`) — the record
 *     generation's bounded lookup reads too, under the same versions. A
 *     composed prescription finds its record by TASK-011's own context key
 *     (`advisoryContextKey`: movement, equipment, section, format, unit, rep
 *     band), so a suggestion is only ever the one decided for that comparable
 *     context. Nothing here reads anchors or logged sets, and nothing computes
 *     a baseline of its own: the anchor-only path (OVR-01c's
 *     `reviewLoadSuggestions`) is gone.
 *   · **Supported or nothing.** A ready, current decision suggests its load;
 *     the fallback's held reference suggests the demonstrated load. Ordinary
 *     defaults — no record, pending, invalidated, unreadable, `none` — put no
 *     number in the row. So does anything outside the engine's scope (a
 *     conditioning format, a non-fixed rep scheme, a sequence, a timed set, a
 *     load range) and a profile unit not yet read: a unit is never guessed.
 *   · **What is shown is what is accepted** (`acceptTargets`). Review renders
 *     the briefing from the acceptance this produces and Start persists that
 *     same acceptance: the target is the prescription's own `absolute`
 *     `load_value`, and TASK-002's `load_recommendation` records the decision
 *     shown and what was accepted — the suggestion exactly, or the athlete's
 *     explicit override (`source: 'override'`). Persisted with no override.
 *   · **Stable.** Workout, reload, resume and History read the accepted
 *     target from the saved row (`acceptedTargetText`), never from the
 *     prepared context: a later refresh, a new suggestion or a logged actual
 *     never rewrites it. A logged set keeps its own single actual
 *     (`exercise_set_logs.weight`); the accepted load is only the first set's
 *     editable starting value (`acceptedTargetPrefill`), never an observation.
 *
 * Pure and React-free. Contract: this header,
 * `docs/journal/workout-v4-20261203/TASK-014.md`.
 */
import type { Enums } from '../data/database.types'
import { exerciseName } from './prescription'
import { programOfSession } from './program'
import { prescriptionSiteKey, type LoadOverrides } from './load-suggestions'
import {
  LOAD_RECOMMENDATION_VERSION,
  type AdvisoryDecision,
  type LoadAmount,
  type LoadRecommendation,
  type Prescription,
  type SessionAcceptance,
  type TrainingContextRow,
  type WorkoutBlock,
  type WorkoutSection,
} from './schemas'
import { advisoryContextKey, contextExclusions, type ComparableContext, type RepBand } from './v4-advisory-policy'
import { acceptedTargetOf, type AcceptedTargetSource } from './v4-contracts'
import { preparedMovementGuidance } from './v4-generation-context'
import { PREPARED_GUIDANCE_VERSION } from './v4-prepared-versions'

type WeightUnit = Enums<'weight_unit'>

// ─────────────────────────────────────────────────────────────────────────────
// The comparable context of a composed prescription
// ─────────────────────────────────────────────────────────────────────────────

/** The rep band a composed reps target names: fixed or a range; anything else has none. */
function bandOf(prescription: Prescription): RepBand | null {
  if (prescription.modality !== 'reps') return null
  if (prescription.target_kind === 'fixed') return { kind: 'fixed', reps: prescription.target_value }
  if (prescription.target_kind === 'range') return { kind: 'range', min: prescription.target_min, max: prescription.target_max }
  return null
}

/**
 * The comparable context a composed prescription would be decided in — the
 * same identity TASK-011's engine gives the attempts it reads — or null when
 * the prescription is outside the engine's scope: no rep band, a non-fixed rep
 * scheme (top/back-off), a conditioning load range, or a context the engine
 * excludes (preparation, recovery, conditioning, Power, assisted load).
 */
export function targetContext(
  section: Pick<WorkoutSection, 'section_type'>,
  block: Pick<WorkoutBlock, 'structure_type' | 'rep_scheme'>,
  prescription: Prescription,
  unit: WeightUnit,
): ComparableContext | null {
  const band = bandOf(prescription)
  if (band === null || block.rep_scheme !== 'fixed') return null
  if (prescription.load_range !== null && prescription.load_range !== undefined) return null
  const context: ComparableContext = {
    exerciseId: prescription.exercise_id,
    equipment: prescription.equipment,
    role: section.section_type,
    // TASK-008's format family: a ladder only for a ladder rep scheme, which a
    // fixed scheme never is — so the family is the block's own structure.
    format: block.structure_type,
    unit,
    band,
  }
  return contextExclusions(context).length === 0 ? context : null
}

// ─────────────────────────────────────────────────────────────────────────────
// The suggestion
// ─────────────────────────────────────────────────────────────────────────────

/** One prescription's supported starting load, and the decision it rests on. */
export interface PreparedTarget {
  /** The site key `review.ts` gives the same prescription (`prescriptionSiteKey`). */
  readonly key: string
  readonly exerciseId: string
  readonly equipment: string
  /** The movement, as the briefing names it. */
  readonly name: string
  /** The stored record's `context_key`: TASK-011's `advisoryContextKey`. */
  readonly contextKey: string
  /** The load the row shows and the suggestion accepts, with its unit and per-hand meaning. */
  readonly suggested: LoadAmount
  /**
   * The versioned decision accepted with it (`load_recommendation.decision`):
   * the stored decision, or — for the fallback's held reference — a `hold` of
   * the demonstrated load under `PREPARED_GUIDANCE_VERSION`, identified by the
   * record it was read from.
   */
  readonly decision: AdvisoryDecision
  /** Which reading supplied it: a current decision, or the held reference. */
  readonly basis: 'decision' | 'reference'
}

/** Every supported target of one composition, by site key. */
export type PreparedTargets = ReadonlyMap<string, PreparedTarget>

export const NO_TARGETS: PreparedTargets = new Map()

/** Everything a composition's targets are read from. No row is fetched here. */
export interface TargetSources {
  /** The composed workout and the facts it was composed under. */
  readonly acceptance: SessionAcceptance
  /** The athlete's stored prepared movement records (TASK-012), as RLS shows them. */
  readonly contexts: readonly TrainingContextRow[]
  /**
   * The profile's unit: the unit the athlete logs in, and so the unit of the
   * contexts that can apply. Null while unread — then no number is shown.
   */
  readonly weightUnit: WeightUnit | null
}

/**
 * The supported target of each prescription in the composition. Read on the
 * composition's own training day and under its own Recovery request, as
 * generation reads the same records. A prescription with no supported
 * guidance has no entry: its row shows no number.
 */
export function preparedTargets({ acceptance, contexts, weightUnit }: TargetSources): PreparedTargets {
  if (weightUnit === null || contexts.length === 0) return NO_TARGETS
  const byKey = new Map(
    contexts
      .filter((row) => row.kind === 'movement')
      .map((row) => [row.context_key, row] as const),
  )
  const recovery = programOfSession(acceptance).recovery
  const targets = new Map<string, PreparedTarget>()

  acceptance.workout.sections.forEach((section, sectionIndex) => {
    section.blocks.forEach((block, blockIndex) => {
      block.exercises.forEach((exercise, exerciseIndex) => {
        const context = targetContext(section, block, exercise, weightUnit)
        if (context === null) return
        const contextKey = advisoryContextKey(context)
        const row = byKey.get(contextKey)
        if (row === undefined || row.exercise_id !== exercise.exercise_id || row.equipment_used !== exercise.equipment) return

        const guidance = preparedMovementGuidance(row, acceptance.date, { recovery })
        if (guidance.kind === 'defaults') return
        const suggested = guidance.kind === 'decision' ? guidance.decision.suggested : guidance.load
        // A load in another unit than the context's is not this context's number.
        if (suggested === null || suggested.unit !== weightUnit) return
        const decision: AdvisoryDecision =
          guidance.kind === 'decision'
            ? guidance.decision
            : {
                rule_version: PREPARED_GUIDANCE_VERSION,
                kind: 'hold',
                suggested,
                evidence: { context_key: row.context_key, source_revision: row.source_revision, digest: row.evidence_digest },
              }

        const key = prescriptionSiteKey(sectionIndex, blockIndex, exerciseIndex)
        targets.set(key, {
          key,
          exerciseId: exercise.exercise_id,
          equipment: exercise.equipment,
          name: exerciseName(exercise.exercise_id),
          contextKey,
          suggested,
          decision,
          basis: guidance.kind,
        })
      })
    })
  })

  return targets
}

// ─────────────────────────────────────────────────────────────────────────────
// Acceptance: the target the athlete accepts, with its provenance
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The composition with every supported target accepted — what Review shows
 * and what Start persists. A prescription with a target becomes `absolute` at
 * the accepted load, and its `load_recommendation` records the decision shown
 * and what was accepted: the suggestion exactly, or the athlete's explicit
 * override for this session (in the suggestion's unit, with its per-hand
 * meaning). A prescription without one is returned as composed. A target read
 * for another movement (the slot has been swapped since) is not applied.
 *
 * Idempotent: the same targets and overrides give the same acceptance, and
 * applying them again changes nothing.
 */
export function acceptTargets(
  acceptance: SessionAcceptance,
  targets: PreparedTargets,
  overrides: LoadOverrides,
): SessionAcceptance {
  if (targets.size === 0) return acceptance
  let changed = false

  const sections = acceptance.workout.sections.map((section, sectionIndex) => ({
    ...section,
    blocks: section.blocks.map((block, blockIndex) => ({
      ...block,
      exercises: block.exercises.map((exercise, exerciseIndex) => {
        const key = prescriptionSiteKey(sectionIndex, blockIndex, exerciseIndex)
        const target = targets.get(key)
        if (target === undefined || target.exerciseId !== exercise.exercise_id || target.equipment !== exercise.equipment) {
          return exercise
        }
        const override = overrides.get(key)
        const accepted: NonNullable<LoadRecommendation['accepted']> =
          override !== undefined && override.unit === target.suggested.unit
            ?{ source: 'override', load: { value: override.weight, unit: override.unit, per_hand: target.suggested.per_hand } }
            : { source: 'suggestion', load: target.suggested }
        changed = true
        const recommendation: LoadRecommendation = { version: LOAD_RECOMMENDATION_VERSION, decision: target.decision, accepted }
        return { ...exercise, load_type: 'absolute' as const, load_value: accepted.load.value, load_recommendation: recommendation }
      }),
    })),
  }))

  return changed ? { ...acceptance, workout: { ...acceptance.workout, sections } } : acceptance
}

// ─────────────────────────────────────────────────────────────────────────────
// The accepted target, read back from a saved or accepted prescription
// ─────────────────────────────────────────────────────────────────────────────

/** `25 lb per hand`, `95 lb`. The unit is always stated; per hand only when the load says so. */
export function targetLoadText(load: LoadAmount): string {
  return `${load.value} ${load.unit}${load.per_hand === true ? ' per hand' : ''}`
}

/**
 * The accepted target a prescription records with its provenance, or null —
 * a legacy prescription (no provenance), a decision that put no number in the
 * row, or a document this build cannot read. Read from the row alone.
 */
export function acceptedTargetLoad(source: AcceptedTargetSource): LoadAmount | null {
  const reading = acceptedTargetOf(source)
  if (reading.kind !== 'recommendation' || reading.target === null) return null
  const load = reading.recommendation.accepted?.load ?? null
  return load !== null && load.value === reading.target ? load : null
}

/**
 * The accepted target as the target row states it — the same words on Review,
 * `/workout` and `/history/:id` — or null where the prescription records none
 * (the caller then reads the prescription's own load, as it always has).
 */
export function acceptedTargetText(source: AcceptedTargetSource): string | null {
  const load = acceptedTargetLoad(source)
  return load === null ? null : targetLoadText(load)
}

/**
 * The optional actual weight the first set's entry starts from: the accepted
 * target, editable and recorded only if the athlete logs the set. Blank (null)
 * with no accepted guidance. Never a performed weight.
 */
export function acceptedTargetPrefill(source: AcceptedTargetSource): { readonly weight: number; readonly unit: WeightUnit } | null {
  const load = acceptedTargetLoad(source)
  return load === null ? null : { weight: load.value, unit: load.unit }
}
