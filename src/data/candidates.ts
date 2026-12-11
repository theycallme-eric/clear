/**
 * GEN-02a — candidate resolution and retrieval, read back.
 *
 * The retrieval itself is SQL and lives in
 * `supabase/migrations/20260921000005_generation_candidates.sql`. This module
 * is the one way `src/` asks for it, and it deliberately decides nothing about
 * eligibility: every predicate — focus→pattern, section, equipment, exclusions
 * — ran in the database before a row reached here. A filter written here would
 * be a second opinion the database never gave, and GEN-02b would then compose
 * from a candidate set nobody can reproduce with a query.
 *
 * What it does own, and the reason it exists at all:
 *
 *   * the domain shape — `Candidate`, `SectionCandidates` — mapped from the
 *     row rather than passed through, so GEN-02b reads names it chose;
 *   * validation of the `jsonb` the set function returns. The candidate list
 *     arrives as JSON, which is `Json` to TypeScript, so it is parsed rather
 *     than asserted (CORE-03 will replace the hand-rolled parse with a schema);
 *   * the typed empty-set failure. A section that resolved to nothing is
 *     `GENERATION_NO_CANDIDATES` — reported with the class of each failed
 *     section (GR-04) — and never a section that quietly generates nothing
 *     (GENERATION_CONTRACT §9).
 *
 * No model is called from here, and none can be: the only I/O is PostgREST
 * RPCs through `supabase.ts` — one per request, and a second only to classify
 * a refusal.
 */

import {
  ErrorCode,
  createError,
  eligibilityRefusalMessage,
  err,
  ok,
  type AppError,
  type Result,
} from '../state/errors.ts'
import {
  Constants,
  type Enums,
  type FunctionName,
  type FunctionReturns,
  type Json,
} from './database.types.ts'
import { createSupabaseClient, type SupabaseConfig } from './supabase.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Vocabulary
// ─────────────────────────────────────────────────────────────────────────────
//
// Generated enums again (DATA-03), so the vocabulary cannot drift from the
// database's own.

/** `session_focus`. What the day is about, before any pattern is resolved. */
export type SessionFocus = Enums<'session_focus'>
export const SESSION_FOCUSES = [
  'upper_body',
  'lower_body',
  'full_body',
  'power',
] as const satisfies readonly SessionFocus[]

/** `section_type`. The ten the live catalog already tags against. */
export type SectionType = Enums<'section_type'>

/** `movement_pattern`, derived per exercise by the catalog's views. */
export type MovementPattern = Enums<'movement_pattern'>

/** `exercise_role`. Five of the seven are focus-exempt in §3's query. */
export type ExerciseRole = Enums<'exercise_role'>

/** `muscle_role`. Carried through to the prompt as coverage, not as a filter. */
export type MuscleRole = Enums<'muscle_role'>

/** The sections active recovery resolves to, whatever the toggles say. */
export const ACTIVE_RECOVERY_SECTIONS = [
  'warmup',
  'mobility',
  'cooldown',
] as const satisfies readonly SectionType[]

/**
 * GENERATION_CONTRACT §3's suggested per-section floor. Below it, the pattern
 * predicate is relaxed for that section and the relaxation is recorded. §12
 * calls 8 a guess to be tuned against the real library, which is why it is a
 * default a caller may override rather than a constant in the SQL.
 */
export const CANDIDATE_FLOOR = 8

// ─────────────────────────────────────────────────────────────────────────────
// Domain
// ─────────────────────────────────────────────────────────────────────────────

/** One muscle this exercise trains, and in what role. */
export interface CandidateMuscle {
  readonly muscle: string
  readonly role: MuscleRole
}

/**
 * One eligible exercise, as composition needs it. No coaching cues and no
 * regression: those are facts hydrated by id after validation (§8), and a model
 * reproducing them is how facts drift.
 */
export interface Candidate {
  readonly exerciseId: string
  readonly name: string
  readonly patterns: readonly MovementPattern[]
  /** The authored ranking, where one exists. Often empty, never wrong. */
  readonly primaryPatterns: readonly MovementPattern[]
  readonly role: ExerciseRole
  readonly components: readonly string[]
  readonly muscles: readonly CandidateMuscle[]
  readonly canBePrimary: boolean
  /**
   * The equipment this exercise may actually be performed with here: its own
   * options, intersected with the resolved location, minus the user's equipment
   * exclusions. Never empty — an exercise with nothing usable is not eligible.
   */
  readonly usableEquipment: readonly string[]
}

/** One section's candidates, and whether the floor forced a relaxation. */
export interface SectionCandidates {
  readonly section: SectionType
  /**
   * True when this section came in under the floor and was retrieved again
   * without the focus→pattern predicate. A diagnostic, not a defect: it is how
   * a thin library shows up instead of silently widening (§3).
   */
  readonly relaxed: boolean
  readonly candidates: readonly Candidate[]
}

/** What a retrieval is asked for. Everything else is resolved in SQL. */
export interface CandidateRequest {
  readonly userId: string
  readonly focus: SessionFocus
  /** Today's chosen workout goal; omitted/null retains the legacy profile-scoped read. */
  readonly goal?: Enums<'goal_preset'> | null
  /**
   * TASK-005: exactly these pools, in this order — the resolved program's
   * (`src/state/program.ts`), never the profile's hidden toggles. Requires
   * `goal`. Omitted keeps the goal- or profile-scoped read as it was.
   */
  readonly sections?: readonly SectionType[]
  /** Omitted means the user's default location (DATA-01b §4). */
  readonly locationId?: string | null
  /** The session a session-scoped constraint may belong to, if there is one. */
  readonly sessionId?: string | null
  /** Defaults to `CANDIDATE_FLOOR`. */
  readonly floor?: number
}

// ─────────────────────────────────────────────────────────────────────────────
// Mapping
// ─────────────────────────────────────────────────────────────────────────────

type CandidateSetRow = FunctionReturns<'generation_candidate_sets'>[number]

/**
 * One row of the set function → the domain. The `candidates` column is `jsonb`,
 * so it is `Json` here: validated shape by shape, and the first row that does
 * not match the schema's own output is a typed read failure rather than a cast
 * nobody checked.
 */
export function sectionFromRow(row: CandidateSetRow): Result<SectionCandidates> {
  if (!Array.isArray(row.candidates)) {
    return err(malformed({ section: row.section, candidates: typeof row.candidates }))
  }

  const candidates: Candidate[] = []
  for (const entry of row.candidates) {
    const candidate = candidateFromJson(entry)
    if (!candidate.ok) return candidate
    candidates.push(candidate.value)
  }

  return ok({ section: row.section, relaxed: row.relaxed, candidates })
}

function candidateFromJson(value: unknown): Result<Candidate> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return err(malformed({ candidate: typeof value }))
  }

  const row = value as Record<string, unknown>
  const {
    exercise_id: exerciseId,
    name,
    exercise_role: role,
    can_be_primary: canBePrimary,
  } = row

  if (
    typeof exerciseId !== 'string' ||
    typeof name !== 'string' ||
    typeof canBePrimary !== 'boolean' ||
    !isOneOf(role, Constants.public.Enums.exercise_role)
  ) {
    return err(malformed({ candidate: exerciseId }))
  }

  const patterns = enumArray(row.movement_patterns, Constants.public.Enums.movement_pattern)
  const primaryPatterns = enumArray(
    row.primary_patterns,
    Constants.public.Enums.movement_pattern,
  )
  const components = stringArray(row.component_movements)
  const usableEquipment = stringArray(row.usable_equipment)
  const muscles = muscleArray(row.muscles)

  if (
    patterns === null ||
    primaryPatterns === null ||
    components === null ||
    usableEquipment === null ||
    muscles === null
  ) {
    return err(malformed({ candidate: exerciseId }))
  }

  // The query's own `cardinality(...) > 0` makes this unreachable from this
  // schema. It is checked because the type promises it to GEN-02b: a candidate
  // carrying no usable equipment would be one Claude could select and nobody
  // could perform.
  if (usableEquipment.length === 0) {
    return err(malformed({ candidate: exerciseId, usableEquipment: 0 }))
  }

  return ok({
    exerciseId,
    name,
    patterns,
    primaryPatterns,
    role,
    components,
    muscles,
    canBePrimary,
    usableEquipment,
  })
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null

  return value.every((entry) => typeof entry === 'string') ? (value as string[]) : null
}

/** A text array whose every member is a value of that enum, or nothing. */
function enumArray<T extends string>(value: unknown, allowed: readonly T[]): T[] | null {
  const strings = stringArray(value)
  if (strings === null) return null

  return strings.every((entry) => isOneOf(entry, allowed)) ? (strings as T[]) : null
}

function muscleArray(value: unknown): CandidateMuscle[] | null {
  if (!Array.isArray(value)) return null

  const muscles: CandidateMuscle[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return null
    const { muscle, role } = entry as Record<string, unknown>
    if (typeof muscle !== 'string' || !isOneOf(role, Constants.public.Enums.muscle_role)) {
      return null
    }
    muscles.push({ muscle, role })
  }

  return muscles
}

function malformed(details: Record<string, unknown>): AppError {
  return createError(ErrorCode.PERSISTENCE_READ_FAILED, { details })
}

// ─────────────────────────────────────────────────────────────────────────────
// Refusal
// ─────────────────────────────────────────────────────────────────────────────
//
// GR-04 / REQ-009. "No candidates" names what happened and not whose it is to
// fix. The class does, and it is decided here — once, for the reader below and
// for `generate-workout` alike — from two counts the database gives
// (`generation_refusal_diagnostics`,
// supabase/migrations/20261001000020_generation_refusal_diagnostics.sql). No
// predicate is re-run in TypeScript: the counts are SQL's, and this only reads
// them.

/**
 * Why a refused request was refused. A closed set:
 *
 *   * `catalog_defect` — no catalog exercise carries the section for any
 *     equipment. Nothing the athlete changes can help; the catalog or the
 *     configuration that offered the section is wrong.
 *   * `athlete_constraint` — the resolved location could perform the section,
 *     and the athlete's exclusions removed every candidate.
 *   * `missing_equipment` — the catalog has the section, and nothing in it can
 *     be performed with what the resolved location holds.
 *   * `empty_profile` — no profile, or a profile that resolves to no sections.
 *   * `undetermined` — the diagnostic read itself failed. The refusal stands
 *     and stays typed; a class is not guessed.
 */
export const FAILURE_CLASSES = [
  'catalog_defect',
  'athlete_constraint',
  'missing_equipment',
  'empty_profile',
  'undetermined',
] as const
export type FailureClass = (typeof FAILURE_CLASSES)[number]

/** One refused section and its class. `section` is null for `empty_profile`. */
export interface SectionFailure {
  readonly section: SectionType | null
  readonly failureClass: FailureClass
}

/** One row of `generation_refusal_diagnostics`, as the domain reads it. */
export interface SectionSupport {
  readonly section: SectionType
  /** Catalog exercises carrying the section, on any equipment. */
  readonly catalogExercises: number
  /** Of those, the ones the resolved location can perform, before exclusions. */
  readonly equippedExercises: number
}

/**
 * The rows of `generation_refusal_diagnostics` → the domain, or null when the
 * payload is not what the function declares. Null is `undetermined`, not a
 * failure of its own: the request is already being refused.
 */
export function supportFromRows(payload: unknown): SectionSupport[] | null {
  if (!Array.isArray(payload)) return null

  const support: SectionSupport[] = []
  for (const entry of payload) {
    if (typeof entry !== 'object' || entry === null) return null
    const {
      section,
      catalog_exercises: catalogExercises,
      equipped_exercises: equippedExercises,
    } = entry as Record<string, unknown>

    if (
      !isOneOf(section, Constants.public.Enums.section_type) ||
      typeof catalogExercises !== 'number' ||
      typeof equippedExercises !== 'number'
    ) {
      return null
    }
    support.push({ section, catalogExercises, equippedExercises })
  }

  return support
}

/**
 * The class of one section that resolved to nothing. Order matters: a section
 * the catalog does not have is a defect whatever the athlete excluded, and a
 * section the location could have performed was emptied by exclusions —
 * retrieval had already dropped the pattern predicate, so they are the only
 * predicates left.
 */
export function classifySection(support: SectionSupport | undefined): FailureClass {
  if (support === undefined) return 'undetermined'
  if (support.catalogExercises === 0) return 'catalog_defect'
  if (support.equippedExercises > 0) return 'athlete_constraint'

  return 'missing_equipment'
}

/** The sections of a retrieval that came back with nothing in them. */
export function emptySections(sections: readonly SectionCandidates[]): SectionType[] {
  return sections
    .filter((section) => section.candidates.length === 0)
    .map((section) => section.section)
}

/**
 * The typed refusal, with every failed section and its class in `details`.
 * `support` is null when the diagnostic read could not be made.
 *
 * `details.sections` keeps the shape it has always had. `details.failures` is
 * what a log line carries: section names and class names, and nothing about
 * the athlete.
 */
export function noCandidatesError(
  sections: readonly SectionCandidates[],
  support: readonly SectionSupport[] | null,
  details: Record<string, unknown> = {},
): AppError {
  const empty = emptySections(sections)
  const failures: SectionFailure[] =
    sections.length === 0
      ? [{ section: null, failureClass: 'empty_profile' }]
      : empty.map((section) => ({
          section,
          failureClass: classifySection(support?.find((row) => row.section === section)),
        }))

  return createError(ErrorCode.GENERATION_NO_CANDIDATES, {
    // REQ-014: the sentence a person reads says which section and whose choice.
    message: eligibilityRefusalMessage(failures),
    details: {
      ...details,
      // Named, because "which section" is the whole of what a user has to
      // change to make the request answerable.
      sections: sections.length === 0 ? 'none resolved' : empty,
      failures,
    },
  })
}

/** The failures a refusal carries, or none if the error is not one. */
export function failuresOf(error: AppError): readonly SectionFailure[] {
  const failures = error.details?.failures

  return Array.isArray(failures) ? (failures as SectionFailure[]) : []
}

// ─────────────────────────────────────────────────────────────────────────────
// The program's pools (TASK-005, REQ-005)
// ─────────────────────────────────────────────────────────────────────────────
//
// The set read resolves its pools from the profile's stored `enabled_sections`
// (every goal but active recovery's fixed three). V4 hides those toggles, so
// they may no longer decide what a Balanced workout composes from: a profile
// stored under the old strength preset has no conditioning pool, one stored
// under the conditioning preset no anchor. This reads exactly the program's
// pools instead — and does it with the very functions the set read composes,
// so equipment, exclusions, the focus predicate and the floor are the same SQL,
// unchanged. No migration and no new predicate.

/** The reads a program retrieval makes, each `security invoker` as the caller. */
export const CANDIDATE_SETS_FOR_GOAL_RPC = 'generation_candidate_sets_for_goal'
export const GENERATION_EQUIPMENT_RPC = 'generation_equipment'
export const SECTION_CANDIDATES_RPC = 'generation_candidates'

/** One PostgREST RPC as the caller; the transport (browser or Edge) is the caller's. */
export type CandidateRpc = (
  name: string,
  args: Record<string, unknown>,
) => Promise<Result<unknown, AppError>>

/** What the program's pools are read for. */
export interface ProgramCandidateRequest {
  readonly userId: string
  /** The program's goal value: `balanced`, or `active_recovery` for Recovery. */
  readonly goal: Enums<'goal_preset'>
  readonly focus: SessionFocus
  /** The pools, in order. */
  readonly sections: readonly SectionType[]
  readonly locationId: string | null
  readonly sessionId: string | null
  readonly floor?: number
}

/**
 * The program's candidate pools, exactly `sections` and in that order.
 *
 * One `generation_candidate_sets_for_goal` read answers every pool the stored
 * toggles happen to include (all of them, for a profile set up with V4's
 * defaults). A pool it did not answer is read on its own: the place's equipment
 * once (`generation_equipment`), then `generation_candidates` strictly and,
 * under the floor, relaxed — the set read's own two functions and its own
 * relaxation. A pool the program does not compose from is dropped. The hidden
 * toggles change how many round trips this takes, never what it answers.
 *
 * A set read with no rows at all is a user with no profile: no pools, which the
 * caller reports as `empty_profile`, as before. An empty pool is returned
 * empty; refusing it stays the caller's (GR-04).
 */
export async function retrieveProgramCandidates(
  rpc: CandidateRpc,
  request: ProgramCandidateRequest,
): Promise<Result<SectionCandidates[], AppError>> {
  const floor = request.floor ?? CANDIDATE_FLOOR
  const sets = await rpc(CANDIDATE_SETS_FOR_GOAL_RPC, {
    p_user_id: request.userId,
    p_goal: request.goal,
    p_focus: request.focus,
    p_location_id: request.locationId,
    p_session_id: request.sessionId,
    p_floor: floor,
  })
  if (!sets.ok) return sets
  if (!Array.isArray(sets.value)) return err(malformed({ source: CANDIDATE_SETS_FOR_GOAL_RPC }))
  if (sets.value.length === 0) return ok([])

  const answered = new Map<SectionType, SectionCandidates>()
  for (const row of sets.value as CandidateSetRow[]) {
    const section = sectionFromRow(row)
    if (!section.ok) return section
    answered.set(section.value.section, section.value)
  }

  const missing = request.sections.filter((section) => !answered.has(section))
  if (missing.length > 0) {
    const equipment = await rpc(GENERATION_EQUIPMENT_RPC, {
      p_user_id: request.userId,
      p_location_id: request.locationId,
    })
    if (!equipment.ok) return equipment
    const available = stringArray(equipment.value)
    if (available === null) return err(malformed({ source: GENERATION_EQUIPMENT_RPC }))

    const read = (section: SectionType, relax: boolean) =>
      rpc(SECTION_CANDIDATES_RPC, {
        p_user_id: request.userId,
        p_focus: request.focus,
        p_section: section,
        p_available_equipment: available,
        p_session_id: request.sessionId,
        p_relax_patterns: relax,
      })

    // Strict first, every missing pool at once; relaxed only for a pool under
    // the floor — the set read's `strict_set.found < p_floor`.
    const strict = await Promise.all(missing.map((section) => read(section, false)))
    const chosen = await Promise.all(
      missing.map(async (section, index) => {
        const rows = strict[index]
        if (!rows.ok || !Array.isArray(rows.value) || rows.value.length >= floor) {
          return { relaxed: false, rows }
        }
        return { relaxed: true, rows: await read(section, true) }
      }),
    )
    for (const [index, section] of missing.entries()) {
      const { relaxed, rows } = chosen[index]
      if (!rows.ok) return rows
      const parsed = sectionFromRow({ section, relaxed, candidates: rows.value as Json })
      if (!parsed.ok) return parsed
      answered.set(section, parsed.value)
    }
  }

  return ok(request.sections.flatMap((section) => answered.get(section) ?? []))
}

// ─────────────────────────────────────────────────────────────────────────────
// Client
// ─────────────────────────────────────────────────────────────────────────────

/** The shared client's configuration; this module adds nothing to it. */
export type CandidatesClientConfig = SupabaseConfig

export interface CandidatesClient {
  /**
   * Every resolved section's candidates, in the order the sections are
   * generated. One RPC, no model call.
   *
   * Fails with `GENERATION_NO_CANDIDATES` when the request resolves to no
   * sections at all, or when any resolved section is empty after the floor has
   * been applied — neither is composed around. The error names every failed
   * section and its `FailureClass`; classifying an empty section costs one more
   * RPC, made only on that path.
   */
  retrieve(request: CandidateRequest): Promise<Result<SectionCandidates[]>>
}

const CANDIDATE_SETS_RPC = 'generation_candidate_sets'
export const REFUSAL_DIAGNOSTICS_RPC = 'generation_refusal_diagnostics'

export function createCandidatesClient(config: CandidatesClientConfig): CandidatesClient {
  const db = createSupabaseClient(config)

  return {
    async retrieve(request) {
      const args = {
        p_user_id: request.userId,
        p_focus: request.focus,
        p_location_id: request.locationId ?? null,
        p_session_id: request.sessionId ?? null,
        p_floor: request.floor ?? CANDIDATE_FLOOR,
      }

      const sections: SectionCandidates[] = []
      if (request.sections !== undefined && request.goal != null) {
        // TASK-005: the program's pools, whatever the profile's toggles say.
        const program = await retrieveProgramCandidates(
          (name, rpcArgs) => db.rpc(name as FunctionName, rpcArgs as never),
          {
            userId: request.userId,
            goal: request.goal,
            focus: request.focus,
            sections: request.sections,
            locationId: request.locationId ?? null,
            sessionId: request.sessionId ?? null,
            floor: request.floor,
          },
        )
        if (!program.ok) return program
        sections.push(...program.value)
      } else {
        const result = request.goal == null
          ? await db.rpc(CANDIDATE_SETS_RPC, args)
          : await db.rpc('generation_candidate_sets_for_goal', { ...args, p_goal: request.goal })

        if (!result.ok) return result

        for (const row of result.value) {
          const section = sectionFromRow(row)
          if (!section.ok) return section
          sections.push(section.value)
        }
      }

      if (sections.length === 0) {
        return err(noCandidatesError(sections, null, { focus: request.focus }))
      }

      const empty = emptySections(sections)
      if (empty.length > 0) {
        // Only now, and only for what came back empty: a request that resolves
        // is still one round trip.
        const support = await db.rpc(REFUSAL_DIAGNOSTICS_RPC, {
          p_user_id: request.userId,
          p_sections: empty,
          p_location_id: request.locationId ?? null,
        })

        return err(
          noCandidatesError(sections, support.ok ? supportFromRows(support.value) : null, {
            focus: request.focus,
          }),
        )
      }

      return ok(sections)
    },
  }
}
