/**
 * TASK-005 (REQ-005) — the one effective program a workout is composed for.
 *
 * V4 has one program, Balanced. Full generation, a section swap and a movement
 * swap all resolve it here, from what the request (or the session a swap
 * belongs to) actually says, and nothing else decides it:
 *
 *   * **Recovery is the only choice the athlete makes about it.** An explicit,
 *     one-workout Recovery session keeps the behaviour it always had — the
 *     fixed warmup/mobility/cooldown pools, the 1–3 intensity range, no load
 *     progression — and Power is still refused for it (`generation-form.ts`).
 *     On the wire it is still the `active_recovery` goal, so the request
 *     contract and every deployed reader stay as they are.
 *   * **A stored Goal, section list or Experience level decides nothing.** The
 *     profile's `goal_preset`, `enabled_sections` and `experience_level` stay
 *     stored and readable (Settings and onboarding no longer offer them), but a
 *     request that carries a legacy Goal resolves to Balanced, the candidate
 *     pools are the program's own (`PROGRAM_SECTIONS`) rather than the hidden
 *     toggles, and Experience is never read, sent or used to pick a pool,
 *     format or number. No beginner or advanced level is invented.
 *   * **Eligibility stays independent.** Equipment comes from the place, and
 *     exclusions from the athlete's limitations, inside the SQL candidate query
 *     (`generation_candidates`), exactly as before. The program chooses which
 *     pools to retrieve, never what is eligible inside one.
 *
 * Where the program came from is recorded, not used: `programSourceOf` reads the
 * profile's stored Goal and setup-defaults stamp only to say whether Balanced was
 * the setup default or a stored preference, and `requestMeaningFor` writes that
 * into the TASK-002 `request_meaning` document.
 *
 * Pure, React-free and Deno-importable (explicit `.ts` specifiers): the browser
 * and the Edge Functions resolve the program with the same code.
 */
import { ACTIVE_RECOVERY_SECTIONS } from '../data/candidates.ts'
import type { Enums } from '../data/database.types.ts'
import { effectiveIntensity, INTENSITY_BY_GOAL } from './intensity.ts'
import {
  REQUEST_MEANING_VERSION,
  V4_SETUP_DEFAULTS,
  requestMeaningSchema,
  type RequestMeaning,
} from './schemas.ts'

type GoalPreset = Enums<'goal_preset'>
type SectionType = Enums<'section_type'>
type SessionFocus = Enums<'session_focus'>

// ─────────────────────────────────────────────────────────────────────────────
// The program
// ─────────────────────────────────────────────────────────────────────────────

/** The one V4 program. */
export const BALANCED_PROGRAM = 'balanced' as const
export type ProgramName = typeof BALANCED_PROGRAM

/** How the program is named on screen. */
export const PROGRAM_LABEL = 'Balanced'

/** The wire value an explicit Recovery session has always been sent as. */
export const RECOVERY_GOAL = 'active_recovery' as const satisfies GoalPreset

/**
 * The Balanced program's candidate pools: V4's setup defaults, which complete
 * setup also checks a place against. They are pools to choose from, not
 * required headings, and they replace whatever toggles a profile stored.
 */
export const PROGRAM_SECTIONS: readonly SectionType[] = V4_SETUP_DEFAULTS.enabled_sections

/** A Recovery session's pools: the fixed three the candidate query resolves for it. */
export const RECOVERY_SECTIONS: readonly SectionType[] = ACTIVE_RECOVERY_SECTIONS

/** The resolved program: always Balanced, and whether this one workout is Recovery. */
export interface ResolvedProgram {
  readonly program: ProgramName
  readonly recovery: boolean
}

export function resolveProgram(recovery: boolean): ResolvedProgram {
  return { program: BALANCED_PROGRAM, recovery }
}

/**
 * The program a request's `goal` field resolves to. Only `active_recovery`
 * means anything — the explicit Recovery session; every other value, a stored
 * legacy Goal an older client still sends included, is the Balanced program.
 */
export function programFromGoal(goal: GoalPreset | null | undefined): ResolvedProgram {
  return resolveProgram(goal === RECOVERY_GOAL)
}

/**
 * The `goal_preset` value that carries a resolved program wherever the legacy
 * vocabulary is still the contract: the request's `goal`, the session's
 * `goal_preset` snapshot, the intensity range and the advisory load rules.
 * Balanced or Recovery, and never a Goal the athlete stored.
 */
export function programGoalOf(program: ResolvedProgram): GoalPreset {
  return program.recovery ? RECOVERY_GOAL : BALANCED_PROGRAM
}

/** The candidate pools the program composes from. */
export function programSectionsOf(program: ResolvedProgram): readonly SectionType[] {
  return program.recovery ? RECOVERY_SECTIONS : PROGRAM_SECTIONS
}

/** The intensity a session is composed at under the program: Recovery's 1–3, else 1–10. */
export function programIntensity(program: ResolvedProgram, requested: number): number {
  return effectiveIntensity(programGoalOf(program), requested)
}

/** Where the intensity choice opens when nothing else has set it. */
export function programIntensityStart(program: ResolvedProgram): number {
  return INTENSITY_BY_GOAL[programGoalOf(program)].start
}

// ─────────────────────────────────────────────────────────────────────────────
// The effective program context
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Everything a composition's program is resolved from. Equipment and
 * limitations are the place's and the athlete's, enforced by the candidate
 * query for `userId` at `locationId`; they are named here so that one value says
 * what a full, section or swap generation is composed against.
 */
export interface ProgramContext extends ResolvedProgram {
  /** The place, whose equipment the candidate query reads. Null is the default place. */
  readonly locationId: string | null
  readonly focus: SessionFocus | null
  readonly requestedIntensity: number
  readonly durationTargetMins: number
  /** The pools to retrieve: the program's, never the profile's stored toggles. */
  readonly sections: readonly SectionType[]
}

/** The request fields a full generation resolves its program from. */
export interface ProgramRequest {
  readonly goal: GoalPreset
  readonly focus: SessionFocus | null
  readonly location_id: string | null
  readonly requested_intensity: number
  readonly requested_duration_mins: number
}

/** Full generation: the request's own place, time, focus and Recovery. */
export function resolveProgramContext(request: ProgramRequest): ProgramContext {
  const program = programFromGoal(request.goal)
  return {
    ...program,
    locationId: request.location_id,
    focus: request.focus,
    requestedIntensity: request.requested_intensity,
    durationTargetMins: request.requested_duration_mins,
    sections: programSectionsOf(program),
  }
}

/** What a stored session says about its program. */
export interface ProgramSessionSource {
  readonly request_meaning?: unknown
  readonly goal_preset: GoalPreset | null
}

/**
 * The program a stored or reviewed session was composed under — what a section
 * or movement swap inside it resolves to. A V4 session says so in its
 * `request_meaning`; any other session's Recovery is its legacy
 * `active_recovery` snapshot, and its program is Balanced whatever Goal it was
 * once composed for. Nothing about the session is converted.
 */
export function programOfSession(session: ProgramSessionSource): ResolvedProgram {
  const meaning = requestMeaningSchema.safeParse(session.request_meaning)
  return meaning.success
    ? resolveProgram(meaning.data.recovery)
    : programFromGoal(session.goal_preset)
}

/** A swap inside a session: that session's program, place, focus and time, one pool. */
export function sessionProgramContext(
  session: ProgramSessionSource & {
    readonly location_id: string | null
    readonly session_focus: SessionFocus
    readonly requested_intensity: number
    readonly effective_duration_target_mins: number
  },
  section: SectionType,
): ProgramContext {
  return {
    ...programOfSession(session),
    locationId: session.location_id,
    focus: session.session_focus,
    requestedIntensity: session.requested_intensity,
    durationTargetMins: session.effective_duration_target_mins,
    sections: [section],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The recorded meaning (TASK-002 `request_meaning`)
// ─────────────────────────────────────────────────────────────────────────────

/** The stored program values, as provenance only. */
export interface ProgramProvenance {
  readonly goal_preset: GoalPreset | null
  readonly program_defaults_version: string | null
}

export type ProgramSource = RequestMeaning['program_source']

/**
 * Where Balanced came from: `profile` when the athlete's own stored preference
 * already was Balanced, and `default` otherwise — the setup defaults stamped it,
 * or the stored Goal was something V4 no longer composes and the program is the
 * default in its place.
 */
export function programSourceOf(provenance: ProgramProvenance | null): ProgramSource {
  return provenance !== null &&
    provenance.program_defaults_version === null &&
    provenance.goal_preset === BALANCED_PROGRAM
    ? 'profile'
    : 'default'
}

/** The `request_meaning` document a V4 reader receives with the composed workout. */
export function requestMeaningFor(
  program: ResolvedProgram,
  source: ProgramSource,
  policyVersion: string,
): RequestMeaning {
  return {
    version: REQUEST_MEANING_VERSION,
    program: program.program,
    program_source: source,
    recovery: program.recovery,
    intensity_meaning: 'conditioning_demand',
    policy_version: policyVersion,
  }
}
