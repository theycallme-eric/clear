/**
 * V4 TASK-009 (REQ-008) — the code half of the one Balanced composition policy.
 *
 * The policy itself is one compact section of the system prompt
 * (`BALANCED_COMPOSITION` in `supabase/functions/_shared/prompt.ts`), shared by
 * full generation and by the `generate-section` swap, which reuses the system
 * prompt unchanged. What a model cannot be trusted to decide is decided here,
 * once, for every path that composes:
 *
 *   * **Which pools a Balanced workout cannot compose without.** The allocation
 *     priority is preparation → anchor → first accessory grouping → meaningful
 *     conditioning → more accessories → optional standalone core. Preparation,
 *     the anchor and the first accessory grouping are protected, and so is the
 *     cooldown that closes the session; an empty protected pool still refuses
 *     the request before any model call (GR-04). Conditioning is usual but may
 *     be omitted, and standalone core is optional and lowest priority, so an
 *     empty conditioning or core pool is left out rather than refusing the
 *     whole workout (TASK-005 had made all six pools required). An explicit
 *     Recovery session keeps its three fixed pools, every one required, as
 *     before. This is a rule about eligibility, not about output: the model
 *     still chooses a useful subset of whatever is offered.
 *   * **What the prepared multi-session context says.** TASK-002's compact
 *     context (`compactTrainingContextSchema`) is accepted as it is; absent or
 *     unreadable context is the ordinary baseline. This module states its facts
 *     — dates, attendance, each recent session's conditioning share and known
 *     purposeful core — and marks one thing the model must not have to
 *     calculate: a session is *substantial conditioning* only when it was
 *     completed, its share was measured, and that share is strictly over half
 *     of the session's allotted time (0.5 exactly does not qualify). Nothing is
 *     inferred from a missing value: an unknown share is not zero and an
 *     unknown core exposure is not absence. There is no score, weighting,
 *     window or quota here; the facts are handed to composition and the policy
 *     text says what they permit (occasional consideration, never automatic).
 *
 * Pure, React-free and Deno-importable (explicit `.ts` specifiers): the Edge
 * Functions and the browser read the same rules.
 */
import type { SectionCandidates, SectionType } from '../data/candidates.ts'
import type { Enums } from '../data/database.types.ts'
import type { AppError, Result } from './errors.ts'
import type { Logger } from './logger.ts'
import { RECOVERY_SECTIONS, type ResolvedProgram } from './program.ts'
import {
  compactTrainingContextSchema,
  type CompactTrainingContext,
} from './schemas.ts'

type SessionFocus = Enums<'session_focus'>

/** Recorded beside what the policy produced; bump when its rules or text change. */
export const COMPOSITION_POLICY_VERSION = 'v4-balanced-composition.1'

// ─────────────────────────────────────────────────────────────────────────────
// Allocation priority and the pools it protects
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The owner-approved order in which work earns the available time (BRIEF §3.1).
 * A priority, not a recipe: execution order suits the session, and nothing
 * below the protected tiers is a required section.
 */
export const ALLOCATION_PRIORITY = [
  'preparation',
  'anchor',
  'first_accessory_grouping',
  'conditioning',
  'additional_accessories',
  'standalone_core',
] as const
export type AllocationTier = (typeof ALLOCATION_PRIORITY)[number]

/**
 * The Balanced pools a workout cannot be composed without: preparation, the
 * anchor, the first accessory grouping and the cooldown that closes it. An
 * empty one is refused before any model call, with its GR-04 class.
 */
export const PROTECTED_POOLS: readonly SectionType[] = [
  'warmup',
  'primary_lift',
  'accessory',
  'cooldown',
]

/**
 * The Balanced pools the policy may leave out: conditioning (usual, not always)
 * and standalone core (optional, lowest priority). An empty one is omitted,
 * never refused, so one missing piece of equipment or one limitation cannot
 * stop a whole workout for a section the program does not need.
 */
export const OPTIONAL_POOLS: readonly SectionType[] = ['conditioning', 'core']

/** The pools whose emptiness refuses a request under this program. */
export function requiredPoolsOf(program: ResolvedProgram): readonly SectionType[] {
  return program.recovery ? RECOVERY_SECTIONS : PROTECTED_POOLS
}

/** Whether `section` may be left out of a composition when it has no candidates. */
export function isOptionalPool(program: ResolvedProgram, section: SectionType): boolean {
  return !requiredPoolsOf(program).includes(section)
}

/** The retrieved pools, split by the policy. */
export interface PoolResolution {
  /** What composition is offered: every pool with candidates, in retrieval order. */
  readonly composable: readonly SectionCandidates[]
  /** Required pools that came back empty: the request is refused (GR-04). */
  readonly refused: readonly SectionType[]
  /** Optional pools that came back empty: left out, not refused. */
  readonly omitted: readonly SectionType[]
  /**
   * The retrieved pools a refusal is classified over: every pool except the
   * omitted ones, so a refusal names only what actually blocks the request.
   */
  readonly judged: readonly SectionCandidates[]
}

export function resolvePools(
  program: ResolvedProgram,
  retrieved: readonly SectionCandidates[],
): PoolResolution {
  const empty = retrieved.filter((pool) => pool.candidates.length === 0)
  const omitted = empty
    .filter((pool) => isOptionalPool(program, pool.section))
    .map((pool) => pool.section)
  const refused = empty
    .filter((pool) => !isOptionalPool(program, pool.section))
    .map((pool) => pool.section)

  return {
    composable: retrieved.filter((pool) => pool.candidates.length > 0),
    refused,
    omitted,
    judged: retrieved.filter((pool) => !omitted.includes(pool.section)),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The prepared multi-session context
// ─────────────────────────────────────────────────────────────────────────────

/**
 * "Substantial" conditioning, as the owner accepted it on 5 November: strictly
 * over 50% of the whole session's allotted time — more than 22.5 minutes of a
 * 45-minute request. Exactly half does not qualify. An app-programming
 * definition, not a physiological threshold, and it permits only considering an
 * occasional omission.
 */
export const SUBSTANTIAL_CONDITIONING_SHARE = 0.5

/** One recent session as composition reads it. */
export interface ContextSession {
  readonly date: string
  readonly focus: SessionFocus
  readonly completed: boolean
  /** Share of the allotted time spent on conditioning, 0–1; null when not measured. */
  readonly conditioningShare: number | null
  /**
   * Reliable recent substantial conditioning: completed, measured, and strictly
   * over `SUBSTANTIAL_CONDITIONING_SHARE`.
   */
  readonly substantialConditioning: boolean
  /** Known purposeful core: true, false, or null when unknown — never a deficit. */
  readonly purposefulCore: boolean | null
}

export interface ContextPeriod {
  readonly start: string
  readonly end: string
  readonly sessionCount: number
  readonly completedCount: number
}

/** The compact context, read for composition. */
export interface CompositionContext {
  readonly asOf: string
  readonly periods: readonly ContextPeriod[]
  /** Newest first. */
  readonly sessions: readonly ContextSession[]
}

/** Whether one summarized session is reliable recent substantial conditioning. */
export function isSubstantialConditioning(session: {
  readonly completed: boolean
  readonly conditioning_share: number | null
}): boolean {
  return (
    session.completed &&
    session.conditioning_share !== null &&
    session.conditioning_share > SUBSTANTIAL_CONDITIONING_SHARE
  )
}

/**
 * The prepared context composition reads, or `null` for the ordinary baseline:
 * no context, an unreadable one (a version or shape this build does not know),
 * or a context with no summary. Movement guidance in the same document is
 * numeric filling's (TASK-011/013/014), not composition's, and is not read here.
 */
export function compositionContextOf(
  context: CompactTrainingContext | null | undefined,
): CompositionContext | null {
  if (context === null || context === undefined) return null
  const parsed = compactTrainingContextSchema.safeParse(context)
  if (!parsed.success || parsed.data.summary === null) return null

  const { summary } = parsed.data
  if (summary.sessions.length === 0 && summary.periods.length === 0) return null

  return {
    asOf: summary.as_of,
    periods: [...summary.periods]
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
      .map((period) => ({
        start: period.start,
        end: period.end,
        sessionCount: period.session_count,
        completedCount: period.completed_count,
      })),
    sessions: [...summary.sessions]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .map((session) => ({
        date: session.date,
        focus: session.session_focus,
        completed: session.completed,
        conditioningShare: session.conditioning_share,
        substantialConditioning: isSubstantialConditioning(session),
        purposefulCore: session.purposeful_core,
      })),
  }
}

/**
 * Whether the context supports *considering* an occasional conditioning
 * omission. A fact for logs and tests; the decision stays composition's, and
 * `false` (including no context at all) is the ordinary baseline.
 */
export function supportsConditioningOmission(context: CompositionContext | null): boolean {
  return context?.sessions.some((session) => session.substantialConditioning) ?? false
}

/**
 * The prepared context a full, section or swap composition is given, or `null`
 * for the ordinary baseline. A lookup that is not wired (`undefined`), fails,
 * throws, answers nothing, or answers a shape this build cannot read never
 * refuses the workout: it is logged and composition proceeds on the baseline.
 * The real lookup is TASK-013's (`supabase/functions/_shared/prepared-context.ts`).
 */
export async function readPreparedContext(
  lookup: (() => Promise<Result<unknown, AppError>>) | undefined,
  options: { readonly logger?: Logger; readonly requestId?: string } = {},
): Promise<CompactTrainingContext | null> {
  if (lookup === undefined) return null
  let read: Result<unknown, AppError>
  try {
    read = await lookup()
  } catch {
    // V4 TASK-013: a lookup that throws is a lookup error like any other; it
    // never blocks the workout.
    options.logger?.warn('prepared context unavailable; ordinary baseline', {
      requestId: options.requestId,
      code: 'lookup_threw',
    })
    return null
  }
  if (!read.ok) {
    options.logger?.warn('prepared context unavailable; ordinary baseline', {
      requestId: options.requestId,
      code: read.error.code,
    })
    return null
  }
  if (read.value === null || read.value === undefined) return null
  const parsed = compactTrainingContextSchema.safeParse(read.value)
  if (!parsed.success) {
    options.logger?.warn('prepared context unreadable; ordinary baseline', {
      requestId: options.requestId,
    })
    return null
  }
  return parsed.data
}
