/**
 * V4 TASK-007 (REQ-007) — Intensity is conditioning work/time demand, and only
 * that.
 *
 * The athlete still chooses one 1–10 number on `/generate` (the slider TASK-006
 * kept). What it *means* is decided here, once, for every path that reads it:
 *
 *   * **One versioned conditioning directive.** The slider value and the
 *     program's effective value become `conditioningDirectiveFor(...)`: the
 *     directive version, the requested value, and either the conditioning
 *     demand it sets (lower, ordinary or higher — the closure's accepted
 *     vocabulary) or the plain fact that it applies to nothing, because the
 *     request is an explicit Recovery session or offers no conditioning pool.
 *     Full generation and both `generate-section` swap modes serialize the same
 *     directive with the same function into the same `REQUEST` line
 *     (`prompt.ts`), so the three paths consume it identically.
 *   * **Lifting never reads it.** Server weight filling and Review's load
 *     suggestion invert a load at `LIFTING_TARGET_RIR` whenever the model
 *     stated no RIR of its own, at every intensity. Deload and re-entry keep
 *     their own caps, applied on top, independent of the slider.
 *   * **What an accepted session meant.** A V4 session records its meaning in
 *     TASK-002's `request_meaning` (`intensity_meaning: 'conditioning_demand'`).
 *     That document's v1 shape — and the database CHECK that mirrors it — has
 *     no other value, so "no applied conditioning effect" is read from the
 *     record as a whole: a V4 meaning whose saved composition holds no
 *     conditioning section had its Intensity applied to nothing
 *     (`intensityEffectOf`). Such a workout carries no Intensity label
 *     (`intensityLabelOf`); a legacy session keeps its old global meaning and
 *     its number, unconverted.
 *
 * The slider value is a request. It is never stored or read as measured
 * exertion or effort: performed effort is the set logger's own categorical
 * Effort and numeric RPE, and nothing here reads either.
 *
 * Pure, React-free and Deno-importable (explicit `.ts` specifiers): the Edge
 * Functions and the browser read the same rules.
 */
import type { Enums } from '../data/database.types.ts'
import { requestMeaningSchema } from './schemas.ts'

type SectionType = Enums<'section_type'>

// ─────────────────────────────────────────────────────────────────────────────
// The directive
// ─────────────────────────────────────────────────────────────────────────────

/** The directive's own version. Bump when its meaning or its line changes. */
export const INTENSITY_DIRECTIVE_VERSION = 1

/** The `REQUEST` key the directive is stated under, in every composition path. */
export const CONDITIONING_DIRECTIVE_KEY = 'conditioning_directive'

/** The closure's accepted vocabulary for conditioning demand (CLOSURE_REVIEW, 5 November). */
export const CONDITIONING_DEMANDS = ['lower', 'ordinary', 'higher'] as const
export type ConditioningDemand = (typeof CONDITIONING_DEMANDS)[number]

/**
 * Where each demand starts on the 1–10 scale. The edges are the system
 * prompt's own conditioning bands: a high-demand movement from 5, the EMOM
 * work-per-minute step at 8. Broad bands, not a calibrated physiological scale.
 */
export const CONDITIONING_DEMAND_FLOORS: Readonly<Record<ConditioningDemand, number>> = {
  lower: 1,
  ordinary: 5,
  higher: 8,
}

/** The demand an effective intensity sets: 1–4 lower, 5–7 ordinary, 8–10 higher. */
export function conditioningDemandOf(intensity: number): ConditioningDemand {
  if (intensity >= CONDITIONING_DEMAND_FLOORS.higher) return 'higher'
  if (intensity >= CONDITIONING_DEMAND_FLOORS.ordinary) return 'ordinary'
  return 'lower'
}

/** Why a directive applies to nothing. */
export type NoConditioningReason = 'recovery' | 'no_conditioning'

/** What one composition request says about conditioning demand. */
export type ConditioningDirective =
  | {
      readonly version: typeof INTENSITY_DIRECTIVE_VERSION
      /** The slider value as the athlete set it, 1–10. */
      readonly requestedIntensity: number
      readonly applies: true
      /** The program's effective value the demand is set at. */
      readonly intensity: number
      readonly demand: ConditioningDemand
    }
  | {
      readonly version: typeof INTENSITY_DIRECTIVE_VERSION
      readonly requestedIntensity: number
      readonly applies: false
      readonly reason: NoConditioningReason
    }

/** The request facts a directive is derived from — the same for every path. */
export interface DirectiveRequest {
  readonly requestedIntensity: number
  readonly effectiveIntensity: number
  readonly recovery: boolean
  /** The pools this composition may use: the request's, or the swap slot's one. */
  readonly effectiveSections: readonly SectionType[]
}

/**
 * The directive for one composition. It applies only where conditioning can be
 * composed: never in an explicit Recovery session, and never where no
 * conditioning pool is offered (none was eligible, or a swap slot is in another
 * section). Then it says so, and the value moves nowhere else.
 */
export function conditioningDirectiveFor(request: DirectiveRequest): ConditioningDirective {
  const base = { version: INTENSITY_DIRECTIVE_VERSION, requestedIntensity: request.requestedIntensity } as const
  if (request.recovery) return { ...base, applies: false, reason: 'recovery' }
  if (!request.effectiveSections.includes('conditioning')) {
    return { ...base, applies: false, reason: 'no_conditioning' }
  }
  return {
    ...base,
    applies: true,
    intensity: request.effectiveIntensity,
    demand: conditioningDemandOf(request.effectiveIntensity),
  }
}

/**
 * The directive's one line: `conditioning_directive: v1 intensity 8 higher
 * demand`, or `conditioning_directive: v1 none` where it applies to nothing —
 * the request block's own `recovery` and `enabled_sections` lines already say
 * why. Compact on purpose: it sits inside the strict assembled-prompt size
 * check.
 */
export function serializeConditioningDirective(directive: ConditioningDirective): string {
  const head = `${CONDITIONING_DIRECTIVE_KEY}: v${directive.version}`
  return directive.applies
    ? `${head} intensity ${directive.intensity} ${directive.demand} demand`
    : `${head} none`
}

// ─────────────────────────────────────────────────────────────────────────────
// Lifting
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The reps in reserve a lifting load is inverted at when the model stated no
 * RIR of its own — at every intensity, with or without conditioning. The
 * system prompt's LOAD GUIDANCE asks for RIR 2–3; 3 is the lighter end of it
 * (the conservative answer when the fact is missing) and is what the Balanced
 * program's opening intensity already gave. Deload and re-entry caps still
 * raise it, independently of the slider.
 */
export const LIFTING_TARGET_RIR = 3

// ─────────────────────────────────────────────────────────────────────────────
// What an accepted session meant
// ─────────────────────────────────────────────────────────────────────────────

/** What a saved or reviewed session says about its Intensity. */
export interface IntensityEffectSource {
  readonly request_meaning?: unknown
  readonly effective_intensity: number
  /** The section types the session's composition holds, in any order. */
  readonly sectionTypes: readonly SectionType[]
}

export type IntensityEffect =
  /** V4: the Intensity set the demand of the conditioning this session holds. */
  | { readonly kind: 'conditioning'; readonly intensity: number }
  /**
   * V4: the Intensity had no applied conditioning effect — an explicit Recovery
   * session, or no conditioning in the final composition (none was eligible, or
   * it was omitted). Nothing else received it.
   */
  | { readonly kind: 'none'; readonly reason: NoConditioningReason }
  /** A session composed before V4: its number keeps its old global meaning. */
  | { readonly kind: 'legacy'; readonly intensity: number }
  /** A meaning this build cannot read. Said, never guessed. */
  | { readonly kind: 'unreadable' }

/**
 * The applied effect of one session's Intensity. A V4 record carries
 * `intensity_meaning: 'conditioning_demand'` and its composition; together they
 * say whether the demand was applied to anything.
 */
export function intensityEffectOf(source: IntensityEffectSource): IntensityEffect {
  const raw = source.request_meaning
  if (raw === undefined || raw === null) {
    return { kind: 'legacy', intensity: source.effective_intensity }
  }
  const meaning = requestMeaningSchema.safeParse(raw)
  if (!meaning.success) return { kind: 'unreadable' }
  if (meaning.data.recovery) return { kind: 'none', reason: 'recovery' }
  if (!source.sectionTypes.includes('conditioning')) return { kind: 'none', reason: 'no_conditioning' }
  return { kind: 'conditioning', intensity: source.effective_intensity }
}

/**
 * The Intensity a workout may be labelled with, or null when a label would be
 * a claim nothing in the workout carries. Only an applied V4 effect or a
 * legacy session's own number is shown.
 */
export function intensityLabelOf(effect: IntensityEffect): number | null {
  return effect.kind === 'conditioning' || effect.kind === 'legacy' ? effect.intensity : null
}

/** The composed (Review) form: the acceptance's own sections. */
export function acceptanceIntensityEffect(acceptance: {
  readonly request_meaning?: unknown
  readonly effective_intensity: number
  readonly workout: { readonly sections: readonly { readonly section_type: SectionType }[] }
}): IntensityEffect {
  return intensityEffectOf({
    request_meaning: acceptance.request_meaning,
    effective_intensity: acceptance.effective_intensity,
    sectionTypes: acceptance.workout.sections.map((section) => section.section_type),
  })
}
