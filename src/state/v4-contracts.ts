/**
 * TASK-002 (REQ-002; AC-V4-002-01, AC-V4-002-02) — the readers for the V4
 * additive contracts, legacy and new shapes alike.
 *
 * The schemas are `src/state/schemas.ts`'s and the columns are migration
 * 20261203000031's; this module is how anything reads them. Every reader is
 * total over what a row can hold:
 *
 *   · **absent** — no key, or `null`: the legacy shape. A prescription keeps its
 *     single `load_type` / `load_value`, a section stays structured, a session
 *     keeps its `goal_preset` and global `requested_intensity`. Nothing is
 *     converted, defaulted or backfilled.
 *   · **ready** — a document this build reads.
 *   · **unreadable** — a document of a version this build does not know, or a
 *     malformed one. Said, never guessed: no number is shown for it.
 *
 * Nothing here writes, and no producer emits a V4 shape yet; these readers ship
 * first so a later producer's output is readable the day it appears.
 *
 * Pure and React-free; Deno-importable (explicit `.ts` specifiers), so the Edge
 * Functions read a stored record exactly as the app does (V4 TASK-013).
 * Contract: `docs/specs/V4_ADDITIVE_CONTRACTS.md`.
 */
import type { Enums } from '../data/database.types.ts'
import {
  LOAD_RANGE_VERSION,
  LOAD_RECOMMENDATION_VERSION,
  PREPARATION_GUIDE_VERSION,
  REQUEST_MEANING_VERSION,
  TRAINING_CONTEXT_PAYLOAD_VERSION,
  loadRangeSchema,
  loadRecommendationSchema,
  movementContextPayloadSchema,
  preparationGuideSchema,
  requestMeaningSchema,
  sessionSummaryPayloadSchema,
  type CatalogMovementRef,
  type GenerationOutput,
  type LoadRange,
  type LoadRecommendation,
  type MovementContextPayload,
  type RequestMeaning,
  type SavedPreparationGuide,
  type SessionSummaryPayload,
  type TrainingContextRow,
  type TrainingContextStatus,
} from './schemas.ts'

type LoadGuidance = Enums<'load_guidance'>
type GoalPreset = Enums<'goal_preset'>

// ─────────────────────────────────────────────────────────────────────────────
// One reading, three answers
// ─────────────────────────────────────────────────────────────────────────────

export type UnreadableReason = 'unsupported_version' | 'malformed'

export type V4Reading<T> =
  | { readonly status: 'absent' }
  | { readonly status: 'ready'; readonly value: T }
  | { readonly status: 'unreadable'; readonly reason: UnreadableReason }

/** The slice of a zod schema a reader needs; zod stays in `schemas.ts`. */
interface DocumentSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

function readDocument<T>(schema: DocumentSchema<T>, version: number, raw: unknown): V4Reading<T> {
  if (raw === null || raw === undefined) return { status: 'absent' }

  const parsed = schema.safeParse(raw)
  if (parsed.success) return { status: 'ready', value: parsed.data }

  const stated =
    typeof raw === 'object' && !Array.isArray(raw) ? (raw as { version?: unknown }).version : undefined
  return {
    status: 'unreadable',
    reason: typeof stated === 'number' && stated !== version ? 'unsupported_version' : 'malformed',
  }
}

export function readPreparationGuide(raw: unknown): V4Reading<SavedPreparationGuide> {
  return readDocument(preparationGuideSchema, PREPARATION_GUIDE_VERSION, raw)
}

export function readLoadRange(raw: unknown): V4Reading<LoadRange> {
  return readDocument(loadRangeSchema, LOAD_RANGE_VERSION, raw)
}

export function readLoadRecommendation(raw: unknown): V4Reading<LoadRecommendation> {
  return readDocument(loadRecommendationSchema, LOAD_RECOMMENDATION_VERSION, raw)
}

export function readRequestMeaning(raw: unknown): V4Reading<RequestMeaning> {
  return readDocument(requestMeaningSchema, REQUEST_MEANING_VERSION, raw)
}

// ─────────────────────────────────────────────────────────────────────────────
// Preparation: a saved guide, or a structured section
// ─────────────────────────────────────────────────────────────────────────────

export type SectionPreparation =
  | { readonly kind: 'guide'; readonly guide: SavedPreparationGuide }
  /** Every section written before V4, and every section that is not a guide. */
  | { readonly kind: 'structured' }
  | { readonly kind: 'unreadable'; readonly reason: UnreadableReason }

/**
 * How a section prepares: by its saved guide, or by its own structured blocks
 * (a legacy Warm-up with prescriptions still renders as it always did). Reads a
 * composed section and a persisted section row alike.
 */
export function sectionPreparation(section: {
  readonly section_type: Enums<'section_type'>
  readonly preparation_guide?: unknown
}): SectionPreparation {
  const reading = readPreparationGuide(section.preparation_guide)
  if (reading.status === 'absent') return { kind: 'structured' }
  if (reading.status === 'unreadable') return { kind: 'unreadable', reason: reading.reason }
  return { kind: 'guide', guide: reading.value }
}

/**
 * The movements a guide names, in order: its references, then the anchor
 * rehearsal it links. Names, not prescriptions — nothing here carries a set,
 * target, load or rest.
 */
export function guideMovements(guide: SavedPreparationGuide): readonly CatalogMovementRef[] {
  return guide.anchor_rehearsal === null ? guide.movements : [...guide.movements, guide.anchor_rehearsal]
}

/**
 * The composed workout's anchor: its first prescription whose function is
 * `primary`. `null` for a workout with none.
 */
export function composedAnchor(workout: GenerationOutput): CatalogMovementRef | null {
  for (const section of workout.sections) {
    for (const block of section.blocks) {
      for (const prescription of block.exercises) {
        if (prescription.session_function === 'primary') {
          return { exercise_id: prescription.exercise_id, equipment: prescription.equipment }
        }
      }
    }
  }
  return null
}

/** Whether a guide's rehearsal still names the workout's actual anchor. */
export type RehearsalLink = 'linked' | 'stale' | 'none'

/**
 * Each guide section's rehearsal link. `stale` is a rehearsal of a movement
 * that is no longer the anchor — what an anchor replacement must update before
 * acceptance (REQ-016). Reported, not repaired: the producer owns the guide.
 */
export function anchorRehearsalLinks(
  workout: GenerationOutput,
): readonly { readonly sectionIndex: number; readonly link: RehearsalLink }[] {
  const anchor = composedAnchor(workout)
  const links: { sectionIndex: number; link: RehearsalLink }[] = []

  workout.sections.forEach((section, sectionIndex) => {
    const guide = section.preparation_guide
    if (guide === null || guide === undefined) return
    const rehearsal = guide.anchor_rehearsal
    const link: RehearsalLink =
      rehearsal === null
        ? 'none'
        : anchor !== null &&
            anchor.exercise_id === rehearsal.exercise_id &&
            anchor.equipment === rehearsal.equipment
          ? 'linked'
          : 'stale'
    links.push({ sectionIndex, link })
  })

  return links
}

// ─────────────────────────────────────────────────────────────────────────────
// Loads: the prescribed target, a range, and where an accepted target came from
// ─────────────────────────────────────────────────────────────────────────────

/** The columns a prescribed load is read from, on a composed or persisted prescription. */
export interface PrescribedLoadSource {
  readonly load_type: LoadGuidance | null
  readonly load_value: number | null
  readonly load_range?: unknown
}

export type PrescribedLoadTarget =
  /**
   * Suggested guidance between two bounds, in one unit and per-hand meaning.
   * Never a performed weight: no reader may take a bound or a midpoint as one.
   */
  | { readonly kind: 'range'; readonly range: LoadRange }
  /** The single legacy target, exactly as stored: one load_type and its value. */
  | { readonly kind: 'scalar'; readonly loadType: LoadGuidance; readonly value: number | null }
  /** The row states no load guidance at all. */
  | { readonly kind: 'none' }
  /** A range this build cannot read: no number is shown for it. */
  | { readonly kind: 'unreadable'; readonly reason: UnreadableReason }

/**
 * What a prescription prescribes for load. A range, when there is one, is the
 * whole answer — its scalar columns are `none`/null by construction — and a
 * prescription without one is read exactly as before V4.
 */
export function prescribedLoadTarget(source: PrescribedLoadSource): PrescribedLoadTarget {
  const range = readLoadRange(source.load_range)
  if (range.status === 'ready') return { kind: 'range', range: range.value }
  if (range.status === 'unreadable') return { kind: 'unreadable', reason: range.reason }
  if (source.load_type === null) return { kind: 'none' }
  return { kind: 'scalar', loadType: source.load_type, value: source.load_value }
}

export interface AcceptedTargetSource {
  readonly load_type: LoadGuidance | null
  readonly load_value: number | null
  readonly load_recommendation?: unknown
}

export type AcceptedTargetReading =
  /** Accepted with provenance: the decision shown and what was accepted. */
  | {
      readonly kind: 'recommendation'
      readonly recommendation: LoadRecommendation
      /** The accepted absolute load, or null when the decision put no number in the row. */
      readonly target: number | null
    }
  /**
   * Accepted before provenance existed: the prescription's own absolute load,
   * if any, with nothing said about where it came from.
   */
  | { readonly kind: 'legacy'; readonly target: number | null }
  | { readonly kind: 'unreadable'; readonly reason: UnreadableReason }

/**
 * The accepted target of a prescription and its provenance. The target is
 * always the row's own scalar — a later context refresh, a logged actual or a
 * new recommendation never changes what this reads.
 */
export function acceptedTargetOf(source: AcceptedTargetSource): AcceptedTargetReading {
  const target = source.load_type === 'absolute' ? source.load_value : null
  const reading = readLoadRecommendation(source.load_recommendation)
  if (reading.status === 'unreadable') return { kind: 'unreadable', reason: reading.reason }
  if (reading.status === 'absent') return { kind: 'legacy', target }
  return { kind: 'recommendation', recommendation: reading.value, target }
}

// ─────────────────────────────────────────────────────────────────────────────
// The request: what it meant
// ─────────────────────────────────────────────────────────────────────────────

export interface RequestMeaningSource {
  readonly request_meaning?: unknown
  readonly goal_preset: GoalPreset | null
  readonly requested_intensity: number
}

export type RequestMeaningReading =
  | {
      readonly kind: 'v4'
      readonly meaning: RequestMeaning
      /** Conditioning work/time demand, 1–10 — never a lifting scale. */
      readonly requestedIntensity: number
    }
  | {
      /** A session composed before V4: its fields keep their original meaning. */
      readonly kind: 'legacy'
      readonly goalPreset: GoalPreset | null
      /** The legacy way to ask for recovery was the `active_recovery` goal. */
      readonly recovery: boolean
      /** The old global prescribed intensity, never re-read as conditioning demand. */
      readonly intensityMeaning: 'legacy_global'
      readonly requestedIntensity: number
    }
  | { readonly kind: 'unreadable'; readonly reason: UnreadableReason }

export function requestMeaningOf(source: RequestMeaningSource): RequestMeaningReading {
  const reading = readRequestMeaning(source.request_meaning)
  if (reading.status === 'unreadable') return { kind: 'unreadable', reason: reading.reason }
  if (reading.status === 'ready') {
    return { kind: 'v4', meaning: reading.value, requestedIntensity: source.requested_intensity }
  }
  return {
    kind: 'legacy',
    goalPreset: source.goal_preset,
    recovery: source.goal_preset === 'active_recovery',
    intensityMeaning: 'legacy_global',
    requestedIntensity: source.requested_intensity,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Prepared training context
// ─────────────────────────────────────────────────────────────────────────────

export type TrainingContextPayload =
  | { readonly kind: 'movement'; readonly payload: MovementContextPayload }
  | { readonly kind: 'session_summary'; readonly payload: SessionSummaryPayload }

export interface TrainingContextReading {
  readonly status: TrainingContextStatus
  readonly payload: V4Reading<TrainingContextPayload>
  /**
   * Only a `ready` record whose payload this build reads is usable. Pending,
   * failed and invalidated records — and a payload it cannot read — authorise
   * nothing new; a consumer falls back to a still-valid reference or ordinary
   * defaults (REQ-011).
   */
  readonly usable: boolean
}

export function trainingContextReading(row: TrainingContextRow): TrainingContextReading {
  const payload: V4Reading<TrainingContextPayload> =
    row.kind === 'movement'
      ? mapReading(readDocument(movementContextPayloadSchema, TRAINING_CONTEXT_PAYLOAD_VERSION, row.payload), (value) => ({
          kind: 'movement' as const,
          payload: value,
        }))
      : mapReading(readDocument(sessionSummaryPayloadSchema, TRAINING_CONTEXT_PAYLOAD_VERSION, row.payload), (value) => ({
          kind: 'session_summary' as const,
          payload: value,
        }))

  return { status: row.status, payload, usable: row.status === 'ready' && payload.status === 'ready' }
}

function mapReading<T, U>(reading: V4Reading<T>, map: (value: T) => U): V4Reading<U> {
  return reading.status === 'ready' ? { status: 'ready', value: map(reading.value) } : reading
}

/**
 * The evidence identity's canonical input: each contributing observation's id
 * and `mutation_revision` (migration 28's ordered revision), sorted so the same
 * observations give the same text in any order. A correction or clear moves a
 * revision and so changes the digest; a replayed retry does not.
 */
export function canonicalEvidence(
  observations: readonly { readonly id: string; readonly mutation_revision: number }[],
): string {
  return observations
    .map(({ id, mutation_revision }) => `${id}@${mutation_revision}`)
    .sort()
    .join('\n')
}

/** SHA-256 of `canonicalEvidence`, lowercase hex — `evidence_digest`'s shape. */
export async function evidenceDigest(
  observations: readonly { readonly id: string; readonly mutation_revision: number }[],
): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalEvidence(observations))
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
