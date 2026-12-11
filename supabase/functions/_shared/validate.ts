/**
 * GEN-02c — the deterministic half after the model, part one: validation.
 *
 * `claude.ts` returns a workout the CORE-03 schema accepted. That is a
 * statement about its *shape*; it says nothing about whether the exercises in
 * it were ones this user could have been offered. This module is where that is
 * decided, and the division it keeps is GENERATION_CONTRACT §6's, which is the
 * only division in generation that matters at three in the morning:
 *
 *   * **Hard checks reject.** Storage correspondence is listed rather than
 *     asserted — `HARD_CHECKS` names the constraint per check and
 *     `src/test/generation-validation.test.ts` reads those names back out of
 *     `supabase/migrations/`. A hard check with no matching constraint is a bug
 *     in one of the two, and it now fails a test instead of being a paragraph.
 *     Generation-only execution invariants are declared separately: a stored
 *     shape can be legal yet carry a clock or member rest execution ignores.
 *   * **Soft checks record.** Ratios, warmup coverage, variety and repetition
 *     are observations with a number attached, returned beside the workout and
 *     logged. Nothing here can turn one into a rejection: `validateComposition`
 *     computes the record *after* it has already decided to return `ok`, which
 *     is a structural answer to "a soft rule that rejects is a hard rule with a
 *     soft name" rather than a promise not to.
 *
 * Checks 4–7 are not re-implemented here and that is the point of listing them:
 * they are `src/state/schemas.ts`'s discriminated target, its distance-unit and
 * load-value refinements and its block clock, which ran before this module was
 * reached. Restating them would put two answers in the codebase and the second
 * one would drift. Check 8 — duration plausibility — is computed by GEN-06's
 * `duration.ts` and run from `validateComposition` below, and it stays out of
 * `HARD_CHECKS` because that table is the *correspondence*: every row names the
 * constraint the database would refuse the row with, and no constraint can refuse
 * a workout for being too long. `DURATION_CHECK` states it beside the seven
 * rather than leaving a reader counting to eight to conclude it was forgotten.
 *
 * Nothing here parses, hydrates or persists. It lives in `_shared/` beside the
 * prompt and the model client because nothing in the browser bundle may reach
 * any of the three, and it is pure — a workout and the prompt input it was
 * composed from in, a verdict out — so every rule is a unit test rather than a
 * deployment.
 */

import type { Candidate, SectionType } from '../../../src/data/candidates.ts'
import { FOCUS_PATTERNS } from '../../../src/state/focus-patterns.ts'
import type { Logger } from '../../../src/state/logger.ts'
import { err, ok, type Result } from '../../../src/state/errors.ts'
import { programGoalOf, type ResolvedProgram } from '../../../src/state/program.ts'
import {
  conditioningModalityViolations,
  type ModalityRule,
} from '../../../src/state/conditioning-modality.ts'
import { outputRangeViolations } from '../../../src/state/v4-load-range.ts'
import {
  CONTRACT_VERSION,
  type GenerationOutput,
  type Prescription,
} from '../../../src/state/schemas.ts'
import { GenerationFailure, type AttemptFailure } from './claude.ts'
import { checkDuration, estimateDuration, type WorkoutDuration } from './duration.ts'
import { coreHostSections, type PromptInput } from './prompt.ts'
import {
  DELOAD_MIN_SETS,
  DELOAD_SET_FACTOR,
  type SessionDirective,
} from './training-history.ts'


// ─────────────────────────────────────────────────────────────────────────────
// The correspondence — §6's hard checks and what the database refuses them with
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One declaration in `20260921000003_workout_domain.sql`, as the migration
 * writes it with its whitespace collapsed. It is the text rather than a
 * constraint name alone because two of the seven correspond to a column
 * declaration — a foreign key and an enum type — which Postgres names
 * implicitly and a test cannot look up by a name nobody wrote down.
 */
export interface DatabaseConstraint {
  readonly table: string
  readonly kind: 'check' | 'foreign_key' | 'column'
  /** Exactly what the table body declares, single-spaced. */
  readonly declaration: string
}

/**
 * How a check relates to its constraint. Two of them are deliberately
 * *stricter* than the database: Postgres can refuse an exercise that is not in
 * the catalog, but it cannot know which forty rows this request retrieved. That
 * is the whole reason check 1 exists, and calling it a mirror would be a lie
 * the table should not tell.
 */
export type CheckCorrespondence = 'mirrors' | 'stricter'

/** Where a check runs before anything reaches an INSERT. */
export type CheckGate = 'schema' | 'validator'

export interface HardCheck {
  /** GENERATION_CONTRACT §6's own numbering, unchanged. */
  readonly number: number
  /** §6's own words for the rule. */
  readonly rule: string
  readonly gate: CheckGate
  readonly correspondence: CheckCorrespondence
  /** The §9 code a failure carries into the retry addendum. */
  readonly failure: AttemptFailure['code']
  /** What the database would refuse the row with. Never empty. */
  readonly constraints: readonly DatabaseConstraint[]
  /** Why these two are the same rule, in one sentence. */
  readonly note: string
}

const WORKOUT_EXERCISES = 'workout_exercises'
const WORKOUT_SECTIONS = 'workout_sections'
const WORKOUT_BLOCKS = 'workout_blocks'

/**
 * §6's table, with the constraint each row corresponds to. Read it as a claim
 * that can be falsified: every declaration below is looked for in the migration
 * by `src/test/generation-validation.test.ts`, and every check whose gate is
 * `schema` is driven through `generationOutputSchema` there with a payload that
 * breaks it. Adding a check without a constraint, or renaming a constraint
 * without touching this list, fails that test rather than this comment.
 */
export const HARD_CHECKS: readonly HardCheck[] = [
  {
    number: 1,
    rule: 'Every exercise_id is in that section\'s candidate set — stricter than "in the library"',
    gate: 'validator',
    correspondence: 'stricter',
    failure: GenerationFailure.INVALID_REFERENCE,
    constraints: [
      {
        table: WORKOUT_EXERCISES,
        kind: 'foreign_key',
        declaration: 'exercise_id text not null references public.exercise_definitions (id)',
      },
    ],
    note:
      'The foreign key refuses an exercise the catalog does not have; only this module knows ' +
      'which of those rows this request actually retrieved for this section.',
  },
  {
    number: 2,
    rule: "Every equipment is in that candidate's usable_equipment",
    gate: 'validator',
    correspondence: 'stricter',
    failure: GenerationFailure.INVALID_REFERENCE,
    constraints: [
      { table: WORKOUT_EXERCISES, kind: 'column', declaration: 'equipment_used text not null' },
      {
        table: WORKOUT_EXERCISES,
        kind: 'check',
        declaration: "constraint workout_exercises_equipment_not_blank check (btrim(equipment_used) <> '')",
      },
    ],
    note:
      'The column refuses a missing or blank value; usable_equipment is the location, the ' +
      "candidate's own options and the user's equipment exclusions already intersected (DATA-05).",
  },
  {
    number: 3,
    rule: 'Every section_type is enabled for the user',
    gate: 'validator',
    correspondence: 'stricter',
    failure: GenerationFailure.INVALID_REFERENCE,
    constraints: [
      {
        table: WORKOUT_SECTIONS,
        kind: 'column',
        declaration: 'section_type public.section_type not null',
      },
    ],
    note:
      'The enum refuses a section that does not exist; which of the ten this profile enabled is ' +
      'a fact about the request, and active recovery overrides it entirely (GEN-02a).',
  },
  {
    number: 4,
    rule: 'Target shape matches target_kind — exactly the right fields populated',
    gate: 'schema',
    correspondence: 'mirrors',
    failure: GenerationFailure.MALFORMED,
    constraints: [
      { table: WORKOUT_EXERCISES, kind: 'check', declaration: 'constraint target_shape check (' },
    ],
    note:
      "CORE-03's discriminated target is this constraint written in zod: {8,10} as a rep range " +
      'and {8,10} as a two-rung ladder cannot be the same payload read two ways.',
  },
  {
    number: 5,
    rule: "distance_unit present when modality = 'distance'",
    gate: 'schema',
    correspondence: 'mirrors',
    failure: GenerationFailure.MALFORMED,
    constraints: [
      {
        table: WORKOUT_EXERCISES,
        kind: 'check',
        declaration: 'constraint distance_has_unit check (',
      },
    ],
    note: '"400" is not a distance. The schema refine and the constraint say the same sentence.',
  },
  {
    number: 6,
    rule: 'Blocks of type emom/amrap/for_time carry timer_seconds; circuit carries rounds',
    gate: 'schema',
    correspondence: 'mirrors',
    failure: GenerationFailure.MALFORMED,
    constraints: [
      {
        table: WORKOUT_BLOCKS,
        kind: 'check',
        declaration: 'constraint timed_structures_have_a_clock check (',
      },
      {
        table: WORKOUT_BLOCKS,
        kind: 'check',
        declaration: 'constraint fixed_round_structures_have_rounds check (',
      },
    ],
    note:
      'Both halves are block-level in the schema and in the table, which is the normalization ' +
      'fix doing its work: members of a circuit cannot disagree about the clock.',
  },
  {
    number: 7,
    rule: 'load_value present unless load_type ∈ {bodyweight, prior_session, none}',
    gate: 'schema',
    correspondence: 'mirrors',
    failure: GenerationFailure.MALFORMED,
    constraints: [
      {
        table: WORKOUT_EXERCISES,
        kind: 'check',
        declaration: 'constraint load_value_matches_type check (',
      },
    ],
    note: 'The three self-describing load types are the same three in both places.',
  },
]

/** The checks this module runs itself, in §6's order. */
export const VALIDATOR_CHECKS = HARD_CHECKS.filter((check) => check.gate === 'validator')

/**
 * §7's duration plausibility, and the one row that is not in `HARD_CHECKS`.
 * GEN-06 owns it — constants, per-structure formula, the retry that names the
 * overrunning block — and `computed_duration_mins` is the column it lands in.
 * Stated here because a reader counting to eight deserves to be told where the
 * eighth went rather than left to conclude it was forgotten.
 */
export const DURATION_CHECK_OWNER = 'GEN-06'

/**
 * Check 8, as the other seven are stated: the rule, where it runs, what it fails
 * with. It has no `constraints` because there is nothing in the schema for it to
 * name — which is a fact about the check and not a gap in it, so the type says so
 * rather than the list carrying an empty array a test would have to excuse.
 */
export const DURATION_CHECK: {
  readonly number: 8
  readonly rule: string
  readonly gate: CheckGate
  readonly failure: AttemptFailure['code']
  readonly owner: string
  readonly module: string
} = {
  number: 8,
  rule: 'Computed duration within tolerance (§7)',
  gate: 'validator',
  failure: GenerationFailure.DURATION_IMPLAUSIBLE,
  owner: DURATION_CHECK_OWNER,
  module: 'supabase/functions/_shared/duration.ts',
}

// ─────────────────────────────────────────────────────────────────────────────
// Hard checks 1–3
// ─────────────────────────────────────────────────────────────────────────────

/** Where in the returned object a violation is, in the path a retry is told. */
export interface PrescriptionSite {
  readonly sectionIndex: number
  readonly blockIndex: number
  readonly exerciseIndex: number
  readonly sectionType: SectionType
}

/** One rejection: which check, where, and what to say about it. */
export interface HardViolation {
  readonly check: number
  readonly code: AttemptFailure['code']
  /** `sections[1].blocks[0].exercises[2].exercise_id` — the field, not the payload. */
  readonly path: string
  readonly message: string
}

const sectionPath = (index: number) => `sections[${index}]`

function prescriptionPath(site: PrescriptionSite, field: string): string {
  return (
    `${sectionPath(site.sectionIndex)}.blocks[${site.blockIndex}]` +
    `.exercises[${site.exerciseIndex}].${field}`
  )
}

/**
 * The candidate sets, indexed the way validation asks about them: per section,
 * by id. A section retrieved twice would be a retrieval defect, so the later
 * one does not silently win — `candidateIndex` keeps the first and the sections
 * are what GEN-02a returned, which is one entry per enabled section.
 *
 * Prompt 5.10.0: when the core group is offered beside an accessory or
 * conditioning group, purposeful core may be integrated there (BALANCED
 * COMPOSITION), so that host's set also holds the core candidates — exactly the
 * hosts `coreHostSections` names on the core heading the prompt prints. A
 * host's own candidate wins where both offer an id, and check 2 then reads the
 * core candidate's own usable equipment. A request that does not offer the core
 * group (a section regeneration or swap) gains nothing.
 */
function candidateIndex(
  input: PromptInput,
): ReadonlyMap<SectionType, ReadonlyMap<string, Candidate>> {
  const index = new Map<SectionType, Map<string, Candidate>>()

  for (const section of input.sections) {
    const existing = index.get(section.section) ?? new Map<string, Candidate>()
    for (const candidate of section.candidates) {
      if (!existing.has(candidate.exerciseId)) existing.set(candidate.exerciseId, candidate)
    }
    index.set(section.section, existing)
  }

  const core = index.get('core')
  for (const host of coreHostSections(input.sections)) {
    const own = index.get(host)
    for (const [id, candidate] of core ?? []) if (own && !own.has(id)) own.set(id, candidate)
  }

  return index
}

/**
 * Checks 1–3, over every prescription in the workout. Every violation is
 * collected rather than the first one thrown, because the retry addendum is
 * more use naming three wrong ids than naming one of them three times.
 */
export function checkReferences(
  workout: GenerationOutput,
  input: PromptInput,
): readonly HardViolation[] {
  const violations: HardViolation[] = []
  const index = candidateIndex(input)
  const enabled = new Set(input.request.effectiveSections)
  const coreHosts = new Set(coreHostSections(input.sections))

  // Owner intent clarification, 2026-10-02: resolved sections are an allowed
  // candidate pool, not mandatory output headings. Claude chooses useful work
  // for this goal and time. Check 3 still rejects a disabled section; checks
  // 1–2 still enforce that section's candidate and equipment boundaries.

  workout.sections.forEach((section, sectionIndex) => {
    // Check 3. A section nobody enabled has no candidate set, so it is asked
    // first: every id under it would otherwise be reported as unknown, which
    // describes the symptom instead of the cause.
    if (!enabled.has(section.section_type)) {
      violations.push({
        check: 3,
        code: GenerationFailure.INVALID_REFERENCE,
        path: `${sectionPath(sectionIndex)}.section_type`,
        message:
          `'${section.section_type}' is not an enabled section ` +
          `(enabled: ${[...enabled].join(', ')})`,
      })
      return
    }

    const candidates = index.get(section.section_type)

    section.blocks.forEach((block, blockIndex) => {
      block.exercises.forEach((exercise, exerciseIndex) => {
        const site: PrescriptionSite = {
          sectionIndex,
          blockIndex,
          exerciseIndex,
          sectionType: section.section_type,
        }
        const candidate = candidates?.get(exercise.exercise_id)

        // Check 1. "In that section's candidate set", which is stricter than
        // "in the library" on purpose: a mobility drill eligible for the warmup
        // is not thereby eligible for the primary lift. An offered core group
        // is part of an accessory or conditioning host's set (prompt 5.10.0).
        if (!candidate) {
          violations.push({
            check: 1,
            code: GenerationFailure.INVALID_REFERENCE,
            path: prescriptionPath(site, 'exercise_id'),
            message:
              `'${exercise.exercise_id}' is not in the ${section.section_type} candidate set` +
              (coreHosts.has(section.section_type) ? ' or the core set' : ''),
          })
          return
        }

        // Check 2. The candidate's own usable equipment, not the catalog's
        // options: the intersection is what the user can actually pick up.
        if (!candidate.usableEquipment.includes(exercise.equipment)) {
          violations.push({
            check: 2,
            code: GenerationFailure.INVALID_REFERENCE,
            path: prescriptionPath(site, 'equipment'),
            message:
              `'${exercise.equipment}' is not usable equipment for ${exercise.exercise_id} ` +
              `(usable: ${candidate.usableEquipment.join(', ')})`,
          })
        }
      })
    })
  })

  return violations
}

// ─────────────────────────────────────────────────────────────────────────────
// Soft observations — recorded, surfaced, never gating
// ─────────────────────────────────────────────────────────────────────────────

/** §6's four soft checks, by the names the record stores them under. */
export const SoftCheck = {
  RATIOS: 'ratios',
  WARMUP_COVERAGE: 'warmup_coverage',
  VARIETY: 'variety',
  REPETITION: 'repetition',
  /** OVR-02: a weight the model wrote into prose the app is about to contradict. */
  NARRATED_LOAD: 'narrated_load',
  /** OVR-02: what the session directive asked of set counts and of the cues. */
  DIRECTIVE_COMPLIANCE: 'directive_compliance',
  /** REQ-013: main work that shares no movement pattern with the requested Focus. */
  FOCUS_FIT: 'focus_fit',
  /**
   * V4 TASK-009 (REQ-008): what the composition kept of the allocation
   * priority — preparation, anchor and first accessory grouping protected,
   * conditioning usual, standalone core optional.
   */
  COMPOSITION_PRIORITY: 'composition_priority',
} as const

export type SoftCheck = (typeof SoftCheck)[keyof typeof SoftCheck]

/**
 * `within` and `outside`, never `pass` and `fail`. The vocabulary is part of
 * the requirement: an observation outside its band is a signal about whether
 * the prompt is working, and a word that reads like a verdict is how it starts
 * being treated as one.
 */
export type SoftStatus = 'within' | 'outside'

export interface SoftObservation {
  readonly check: SoftCheck
  readonly status: SoftStatus
  /** One line, meant to be read by a person looking at a log or a session. */
  readonly summary: string
  /** The numbers behind the line, so the record can be aggregated later. */
  readonly metrics: Readonly<Record<string, number>>
  /** What the numbers are about — ids, components, sections. Never the payload. */
  readonly detail: readonly string[]
}

/**
 * The quality record §6 asks to be stored on the session. It is returned from
 * validation rather than written here: where it lands is GEN-02c's persistence
 * half, and contract §12 leaves column-or-table open.
 */
export interface QualityRecord {
  readonly contractVersion: string
  /**
   * Claude's own `estimated_duration_mins`, carried as a diagnostic and nothing
   * else (D5). Nothing in this module reads it, compares it, or branches on it
   * — `src/test/generation-validation.test.ts` proves that by validating the
   * same workout twice with two absurdly different estimates and asserting the
   * verdict and every observation are identical.
   */
  readonly modelEstimateMins: number
  /**
   * GEN-06's independent estimate, in the units `computed_duration_mins` stores.
   * It rides beside the model's own so the two can be compared later (§5, §7) —
   * beside, and never instead of: this is the number validation used, and the one
   * above it is the number validation ignored.
   */
  readonly computedDurationMins: number
  readonly observations: readonly SoftObservation[]
}

/** Warmup is expected to cover at least this much of the day's components. */
export const WARMUP_COVERAGE_TARGET = 0.5

/** Above this share of a section's components repeating, variety is noted. */
export const VARIETY_OVERLAP_MAX = 0.5

const round = (value: number) => Math.round(value * 100) / 100

const share = (part: number, whole: number) => (whole === 0 ? 0 : round(part / whole))

interface PrescriptionEntry {
  readonly sectionType: SectionType
  readonly exercise: Prescription
  readonly candidate: Candidate | undefined
}

function entries(
  workout: GenerationOutput,
  index: ReadonlyMap<SectionType, ReadonlyMap<string, Candidate>>,
): readonly PrescriptionEntry[] {
  return workout.sections.flatMap((section) =>
    section.blocks.flatMap((block) =>
      block.exercises.map((exercise) => ({
        sectionType: section.section_type,
        exercise,
        candidate: index.get(section.section_type)?.get(exercise.exercise_id),
      })),
    ),
  )
}

/**
 * Relationship ratios (§6), measured as each section's share of the prescribed
 * exercises. The Balanced program names no dominant section (REQ-005 retired the
 * per-Goal ones), so the largest share is recorded, without a band.
 *
 * The count is a proxy for the session's shape and is named as one: the honest
 * denominator is GEN-06's computed duration, which the record now carries as
 * `computedDurationMins`. Re-denominating this share in minutes changes what a
 * soft metric means, so it belongs to the requirement that owns the metric rather
 * than to check 8 — and the record's shape does not change either way, which is
 * the reason to record a number rather than a verdict.
 */
function observeRatios(
  program: ResolvedProgram,
  prescriptions: readonly PrescriptionEntry[],
): SoftObservation {
  const total = prescriptions.length

  const perSection = new Map<SectionType, number>()
  for (const entry of prescriptions) {
    perSection.set(entry.sectionType, (perSection.get(entry.sectionType) ?? 0) + 1)
  }

  const detail = [...perSection.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([section, count]) => `${section}:${share(count, total)}`)

  // Relationship mix travels with the ratios rather than as a fifth check:
  // `anchor_relationship` is the other half of what v4.0 crammed into one
  // field, and reading the two apart is how you tell an accessory that is
  // thematically neutral from one that is not (§5).
  const direct = prescriptions.filter(
    (entry) => entry.exercise.anchor_relationship === 'direct',
  ).length

  const largest = Math.max(0, ...perSection.values())
  const observed = share(largest, total)
  const subject = 'the largest section'

  return {
    check: SoftCheck.RATIOS,
    // Existing no-band convention; this is not an assessment of useful dose.
    status: 'within',
    summary:
      `${subject} is ${observed} of ${total} prescribed exercises ` +
      `(${programGoalOf(program)} states no section share; recorded without a band)`,
    metrics: {
      observed,
      exercises: total,
      directShare: share(direct, total),
    },
    detail,
  }
}

/** The sections whose components the warmup is supposed to have prepared. */
const PREPARED_SECTIONS: readonly SectionType[] = [
  'primary_lift',
  'accessory',
  'skill_power',
  'carries',
  'core',
  'stability_balance',
  'conditioning',
]

/**
 * Warmup component coverage (§6): how much of what the session goes on to do
 * the warmup actually prepared, in `component_movements` — the catalog's own
 * vocabulary, read from the candidate rather than from the model's output,
 * because the model never sees or returns a component.
 */
function observeWarmupCoverage(
  prescriptions: readonly PrescriptionEntry[],
  enabled: ReadonlySet<SectionType>,
): SoftObservation {
  const componentsOf = (sections: readonly SectionType[]) => {
    const set = new Set<string>()
    for (const entry of prescriptions) {
      if (!sections.includes(entry.sectionType)) continue
      for (const component of entry.candidate?.components ?? []) set.add(component)
    }
    return set
  }

  const prepared = componentsOf(['warmup'])
  const worked = componentsOf(PREPARED_SECTIONS)
  const uncovered = [...worked].filter((component) => !prepared.has(component))
  const coverage = worked.size === 0 ? 1 : share(worked.size - uncovered.length, worked.size)

  const composedWarmup = prescriptions.some((entry) => entry.sectionType === 'warmup')
  if (!composedWarmup) {
    return {
      check: SoftCheck.WARMUP_COVERAGE,
      // A warmup the user switched off is not a coverage gap; one that was
      // enabled and then not composed is the observation worth having.
      status: enabled.has('warmup') ? 'outside' : 'within',
      summary: enabled.has('warmup')
        ? 'warmup is enabled and no warmup section was composed'
        : 'warmup is not an enabled section; no coverage expected',
      metrics: { coverage: 0, workedComponents: worked.size },
      detail: [],
    }
  }

  return {
    check: SoftCheck.WARMUP_COVERAGE,
    status: coverage >= WARMUP_COVERAGE_TARGET ? 'within' : 'outside',
    summary:
      `warmup covers ${coverage} of ${worked.size} worked components ` +
      `(target ${WARMUP_COVERAGE_TARGET})`,
    metrics: { coverage, workedComponents: worked.size, uncovered: uncovered.length },
    detail: uncovered.sort(),
  }
}

/**
 * Variety, as §6 defines it: component overlap *within* a section. Two rows and
 * a good-morning in one accessory section are three exercises training one
 * component list, and the number that says so is how many of the section's
 * components appear in more than one of its exercises.
 */
function observeVariety(prescriptions: readonly PrescriptionEntry[]): SoftObservation {
  const overlaps: { section: SectionType; overlap: number; repeated: string[] }[] = []

  const sections = new Set(prescriptions.map((entry) => entry.sectionType))

  for (const section of sections) {
    const counts = new Map<string, number>()
    for (const entry of prescriptions) {
      if (entry.sectionType !== section) continue
      // Per exercise, not per occurrence: a component listed twice by one
      // candidate is the catalog repeating itself, not the section doing so.
      for (const component of new Set(entry.candidate?.components ?? [])) {
        counts.set(component, (counts.get(component) ?? 0) + 1)
      }
    }

    if (counts.size === 0) continue

    const repeated = [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([component]) => component)
      .sort()

    overlaps.push({ section, overlap: share(repeated.length, counts.size), repeated })
  }

  const worst = overlaps.reduce<(typeof overlaps)[number] | null>(
    (highest, entry) => (highest === null || entry.overlap > highest.overlap ? entry : highest),
    null,
  )

  if (!worst) {
    return {
      check: SoftCheck.VARIETY,
      status: 'within',
      summary: 'no candidate components to compare',
      metrics: { overlap: 0, sections: 0 },
      detail: [],
    }
  }

  return {
    check: SoftCheck.VARIETY,
    status: worst.overlap > VARIETY_OVERLAP_MAX ? 'outside' : 'within',
    summary:
      `${worst.section} repeats ${worst.overlap} of its components ` +
      `(noted above ${VARIETY_OVERLAP_MAX})`,
    metrics: { overlap: worst.overlap, sections: overlaps.length },
    detail: worst.repeated.map((component) => `${worst.section}:${component}`),
  }
}

/**
 * Pattern repetition against recent history (§6), plus the one repetition that
 * is visible without any history at all: the same candidate twice in one
 * workout, which the system prompt asks the model to avoid unless the structure
 * requires it. Both are recorded; neither rejects, because "unless the
 * structure requires it" is a judgment and a validator has no business making
 * it.
 */
function observeRepetition(
  workout: GenerationOutput,
  input: PromptInput,
  prescriptions: readonly PrescriptionEntry[],
): SoftObservation {
  const recent = new Set(input.history.exerciseIds)
  const repeatedFromHistory = new Set<string>()
  const seen = new Set<string>()
  const repeatedWithin = new Set<string>()

  for (const entry of prescriptions) {
    const id = entry.exercise.exercise_id
    if (recent.has(id)) repeatedFromHistory.add(id)
    if (seen.has(id)) repeatedWithin.add(id)
    seen.add(id)
  }

  // Patterns the recent history already trained, reached through the candidate
  // rather than the prescription: a movement pattern is a catalog fact.
  const recentPatterns = new Set(input.history.patterns.map((entry) => entry.pattern))
  const repeatedPatterns = new Set<string>()
  for (const entry of prescriptions) {
    for (const pattern of entry.candidate?.patterns ?? []) {
      if (recentPatterns.has(pattern)) repeatedPatterns.add(pattern)
    }
  }

  const total = prescriptions.length
  const repeated = repeatedFromHistory.size + repeatedWithin.size

  return {
    check: SoftCheck.REPETITION,
    status: repeated === 0 ? 'within' : 'outside',
    summary:
      `${repeatedFromHistory.size} of ${total} prescribed exercises were trained recently; ` +
      `${repeatedWithin.size} appear twice in this workout`,
    metrics: {
      fromHistory: repeatedFromHistory.size,
      withinWorkout: repeatedWithin.size,
      recentPatterns: repeatedPatterns.size,
      exercises: total,
      // The denominator's other half: three repeats across two sections and
      // three across six are not the same session.
      sections: workout.sections.length,
    },
    detail: [
      ...[...repeatedFromHistory].sort().map((id) => `history:${id}`),
      ...[...repeatedWithin].sort().map((id) => `workout:${id}`),
      ...[...repeatedPatterns].sort().map((pattern) => `pattern:${pattern}`),
    ],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// OVR-02 — the two observations about loads and directives
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A weight written in prose: a number with a unit after it, or the bare `#` the
 * gym writes instead of `lb`.
 *
 * Deliberately narrow. It matches a load and not a duration, a percentage, an
 * RPE or a rep count, because a false positive here is an observation that cries
 * wolf on every session and therefore an observation nobody reads. `225 lb`,
 * `102.5kg`, `two plates` spelled with a numeral and `185#` are all loads; `45s
 * rest`, `70%` and `RPE 8` are not.
 */
export const NARRATED_LOAD_PATTERN =
  /\b\d+(?:\.\d+)?\s*(?:#|lbs?|pounds?|kgs?|kilos?|kilograms?|plates?)\b/i

/**
 * Every free-text field the model writes that the app keeps, with the path it
 * lives at. The tempo is here for the same reason the notes are: it is prose the
 * app renders verbatim, and "3s down at 185 lb" is a narrated weight wherever it
 * is written. `overview` and `section_notes` are not: REQ-010 suppresses them at
 * hydration, so a weight in either is never read next to the fill's.
 */
function proseFields(workout: GenerationOutput): readonly { path: string; text: string }[] {
  const fields: { path: string; text: string }[] = [{ path: 'title', text: workout.title }]

  workout.sections.forEach((section, sectionIndex) => {
    const path = sectionPath(sectionIndex)
    fields.push({ path: `${path}.section_title`, text: section.section_title })

    section.blocks.forEach((block, blockIndex) => {
      fields.push({
        path: `${path}.blocks[${blockIndex}].block_notes`,
        text: block.block_notes ?? '',
      })

      block.exercises.forEach((exercise, exerciseIndex) => {
        fields.push({
          path: prescriptionPath(
            { sectionIndex, blockIndex, exerciseIndex, sectionType: section.section_type },
            'tempo',
          ),
          text: exercise.tempo ?? '',
        })
      })
    })
  })

  return fields
}

/**
 * §"Generation Impact": the app fills every load after generation, so a weight
 * the model narrated is a number the user will read next to a different one.
 *
 * Recorded rather than rejected, and the division is the one §6 already draws:
 * a hard check is something the database refuses, and no constraint can refuse a
 * sentence. What makes the observation useful anyway is that it names the field —
 * a cue carrying a weight is a prompt regression, and this is the signal that the
 * withheld-anchor decision (open question 6) is holding.
 */
function observeNarratedLoads(workout: GenerationOutput): SoftObservation {
  const narrated = proseFields(workout).filter((field) => NARRATED_LOAD_PATTERN.test(field.text))

  return {
    check: SoftCheck.NARRATED_LOAD,
    status: narrated.length === 0 ? 'within' : 'outside',
    summary:
      narrated.length === 0
        ? 'no field narrates a weight; every load is the fill’s'
        : `${narrated.length} field${narrated.length === 1 ? '' : 's'} narrate a weight the fill will contradict`,
    metrics: { narrated: narrated.length },
    detail: narrated.map((field) => field.path),
  }
}

/**
 * The working sets each session function is composed at — the system prompt's
 * own REP AND SET GUIDANCE, as the band's upper bound. Since prompt 5.6.0 (V4
 * TASK-009, REQ-008) lifting uses the accepted ordinary bands whatever the
 * intensity — anchor about 3×5, accessories 2–3 sets, standalone core 2–3 sets
 * — so the ceiling no longer reads the intensity at all.
 *
 * It is a copy of prompt text in code, which is worth naming. A soft
 * observation needs a number, the prompt states
 * the number as prose, and the alternative to copying it is not observing the
 * directive at all. A function with no stated band answers `null` and is left
 * out of the observation rather than measured against a guess.
 */
export function normalSetCeiling(sessionFunction: Prescription['session_function']): number | null {
  switch (sessionFunction) {
    case 'primary':
    case 'accessory':
    case 'balance':
    case 'core':
      return 3
    default:
      return null
  }
}

/** The exercises the TRAINING HISTORY block noted as a re-entry. */
function reEntryExercises(input: PromptInput): ReadonlySet<string> {
  return new Set(
    input.training.anchors
      .filter((anchor) => anchor.staleness === 're_entry' || anchor.staleness === 'recalibration')
      .map((anchor) => anchor.exerciseId),
  )
}

/**
 * §4 and §5 as an observation: did the composition actually do what the directive
 * asked of it?
 *
 * **Set counts** — a deload multiplies the band's ceiling by `DELOAD_SET_FACTOR`
 * and floors it at `DELOAD_MIN_SETS`; a re-entry takes one working set off the
 * exercises the block flagged. The second half this used to observe — the RPE
 * ceiling stated in `section_notes` — went with REQ-010: section notes are
 * requested as null and suppressed at hydration, so there is no prose left to
 * read it from. The numbers themselves are unchanged (GENERATION_CONTRACT §13).
 *
 * A `normal` session has nothing to comply with and records that it was composed
 * without a directive, rather than recording a vacuous pass.
 */
function observeDirectiveCompliance(
  input: PromptInput,
  prescriptions: readonly PrescriptionEntry[],
): SoftObservation {
  const directive: SessionDirective = input.training.directive

  if (directive === 'normal') {
    return {
      check: SoftCheck.DIRECTIVE_COMPLIANCE,
      status: 'within',
      summary: 'composed under no directive; set counts are the program’s',
      metrics: { exercises: prescriptions.length, overSets: 0 },
      detail: ['directive:normal'],
    }
  }

  const flagged = reEntryExercises(input)

  const overSets = prescriptions.filter((entry) => {
    const { sets } = entry.exercise
    if (sets === null) return false

    const ceiling = normalSetCeiling(entry.exercise.session_function)
    if (ceiling === null) return false

    if (directive === 'deload') {
      return sets > Math.max(Math.floor(ceiling * DELOAD_SET_FACTOR), DELOAD_MIN_SETS)
    }

    return flagged.has(entry.exercise.exercise_id) && sets > Math.max(ceiling - 1, 1)
  })

  const noted = overSets.map(
    (entry) => `sets:${entry.exercise.exercise_id}:${entry.exercise.sets}`,
  )

  return {
    check: SoftCheck.DIRECTIVE_COMPLIANCE,
    status: noted.length === 0 ? 'within' : 'outside',
    summary:
      noted.length === 0
        ? `${directive} honoured: set counts inside the directive’s ceiling`
        : `${directive} partly honoured: ${overSets.length} exercise${overSets.length === 1 ? '' : 's'} over the set ceiling`,
    metrics: {
      exercises: prescriptions.length,
      overSets: overSets.length,
    },
    detail: [`directive:${directive}`, ...noted],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// V4 REQ-008 — the allocation priority, as composed
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The tiers the Balanced allocation priority protects, as the sections that
 * carry them: preparation, the anchor and the first accessory grouping.
 */
const PROTECTED_TIERS: readonly SectionType[] = ['warmup', 'primary_lift', 'accessory']

/** The tiers the policy may leave out: usual conditioning and optional standalone core. */
const OPTIONAL_TIERS: readonly SectionType[] = ['conditioning', 'core']

/**
 * Whether the composition kept the protected tiers it was offered, and what it
 * did with the optional ones. Recorded, never gating: a very short request can
 * honestly have no room for a first accessory grouping, and omitting
 * conditioning is a legitimate outcome (an honest short budget, or prepared
 * context showing recent substantial conditioning). `outside` notes only a
 * protected tier that was offered and not composed — for example accessories
 * dropped along with conditioning, which the policy never asks for.
 */
function observeCompositionPriority(
  workout: GenerationOutput,
  input: PromptInput,
): SoftObservation {
  const offered = new Set(input.request.effectiveSections)
  const composed = new Set(workout.sections.map((section) => section.section_type))

  if (input.request.recovery) {
    return {
      check: SoftCheck.COMPOSITION_PRIORITY,
      status: 'within',
      summary: 'explicit Recovery session; the Balanced allocation priority does not apply',
      metrics: { protectedMissing: 0, conditioning: 0, standaloneCore: 0 },
      detail: ['recovery'],
    }
  }

  const missing = PROTECTED_TIERS.filter((tier) => offered.has(tier) && !composed.has(tier))
  const optional = OPTIONAL_TIERS.map((tier) =>
    composed.has(tier) ? `composed:${tier}` : offered.has(tier) ? `omitted:${tier}` : `unavailable:${tier}`,
  )

  return {
    check: SoftCheck.COMPOSITION_PRIORITY,
    status: missing.length === 0 ? 'within' : 'outside',
    summary:
      missing.length === 0
        ? 'protected preparation, anchor and first accessory grouping composed where offered'
        : `protected work offered and not composed: ${missing.join(', ')}`,
    metrics: {
      protectedMissing: missing.length,
      conditioning: composed.has('conditioning') ? 1 : 0,
      standaloneCore: composed.has('core') ? 1 : 0,
    },
    detail: [...missing.map((tier) => `missing:${tier}`), ...optional],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// REQ-013 — the Focus the request asked for, against the main work composed
// ─────────────────────────────────────────────────────────────────────────────

/** Preparation and recovery are not what a Focus is asked of, so they are not read. */
const FOCUS_EXEMPT_SECTIONS: ReadonlySet<SectionType> = new Set<SectionType>([
  'warmup',
  'cooldown',
])

/**
 * The obvious mismatch and nothing subtler: a Focus was requested, the main work
 * carries movement patterns, and not one of them is a pattern that Focus maps to
 * — a `lower_body` session whose main work only presses and pulls.
 *
 * It is the candidates' own `patterns` read against `FOCUS_PATTERNS`, the same
 * two facts retrieval filtered on, so there is no second opinion here about what
 * a Focus means. A candidate with no pattern is the focus-exempt row retrieval
 * keeps for its role, and is left out of the count rather than held against it.
 *
 * Returns `null` when there is nothing to note. Unlike the seven above, this one is
 * recorded only when it has something to say: one off-focus exercise among
 * matching ones is a composition choice, not a finding.
 */
function observeFocusFit(
  input: PromptInput,
  prescriptions: readonly PrescriptionEntry[],
): SoftObservation | null {
  const { focus } = input.request
  if (focus === null) return null

  const expected = FOCUS_PATTERNS[focus]
  const mainWork = prescriptions.filter(
    (entry) =>
      !FOCUS_EXEMPT_SECTIONS.has(entry.sectionType) && (entry.candidate?.patterns.length ?? 0) > 0,
  )
  const matches = mainWork.some((entry) =>
    entry.candidate?.patterns.some((pattern) => expected.includes(pattern)),
  )

  if (mainWork.length === 0 || matches) return null

  const composed = [
    ...new Set(mainWork.flatMap((entry) => entry.candidate?.patterns ?? [])),
  ].sort()

  return {
    check: SoftCheck.FOCUS_FIT,
    status: 'outside',
    summary: `focus ${focus} requested, but no main-work exercise carries ${expected.join(', ')}; composed ${composed.join(', ')}`,
    metrics: { mainWork: mainWork.length, matching: 0 },
    detail: [`focus:${focus}`, ...composed.map((pattern) => `pattern:${pattern}`)],
  }
}

/**
 * The six observations and V4 REQ-008's composition-priority record, together,
 * then REQ-013's Focus-fit note when there is a mismatch to note. Pure, and deliberately called only after the
 * hard verdict is already `ok`: nothing it returns can change that verdict
 * because the verdict was reached first.
 */
export function observeQuality(
  workout: GenerationOutput,
  input: PromptInput,
  /** Check 8's estimate, where the verdict already computed it. Recomputed if not. */
  duration: WorkoutDuration = estimateDuration(workout),
): QualityRecord {
  const index = candidateIndex(input)
  const prescriptions = entries(workout, index)
  const enabled = new Set(input.request.effectiveSections)
  const focusFit = observeFocusFit(input, prescriptions)

  return {
    contractVersion: CONTRACT_VERSION,
    modelEstimateMins: workout.estimated_duration_mins,
    computedDurationMins: duration.minutes,
    observations: [
      observeRatios(input.request, prescriptions),
      observeWarmupCoverage(prescriptions, enabled),
      observeVariety(prescriptions),
      observeRepetition(workout, input, prescriptions),
      observeNarratedLoads(workout),
      observeDirectiveCompliance(input, prescriptions),
      observeCompositionPriority(workout, input),
      ...(focusFit === null ? [] : [focusFit]),
    ],
  }
}

/**
 * The record as a log line's fields — the surfacing half of "recorded and
 * surfaced". Counts and statuses, never an exercise id the user did not ask to
 * be logged and never the workout itself.
 */
export function qualityFields(record: QualityRecord): Record<string, unknown> {
  return {
    contractVersion: record.contractVersion,
    modelEstimateMins: record.modelEstimateMins,
    computedDurationMins: record.computedDurationMins,
    // Focus fit is recorded only on a mismatch, so its absence reads as `within`.
    [SoftCheck.FOCUS_FIT]: 'within',
    ...Object.fromEntries(
      record.observations.map((observation) => [observation.check, observation.status]),
    ),
    noted: record.observations.filter((observation) => observation.status === 'outside').length,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The verdict
// ─────────────────────────────────────────────────────────────────────────────

/** A workout that passed every hard check, and what was observed about it. */
export interface Validated {
  readonly workout: GenerationOutput
  readonly quality: QualityRecord
  /**
   * Check 8's whole answer, not only the minutes: the per-block breakdown is what
   * makes `computed_duration_mins` reviewable later against the model's estimate
   * rather than a bare number nobody can explain.
   */
  readonly duration: WorkoutDuration
  /** Every violation, when there were none. Kept so a caller cannot ask twice. */
  readonly violations: readonly HardViolation[]
}

export interface ValidationOptions {
  /** The envelope's per-request logger, where there is one. */
  readonly logger?: Logger
  readonly requestId?: string
  /**
   * The duration overrun to report beside another failure (prompt 5.10.0), or
   * null when it fits. Defaults to check 8 on this reply against the request's
   * target; a section regeneration supplies the whole session's, which is the
   * duration it is held to. Reporting only: it never decides the verdict.
   */
  readonly overrunDetail?: (workout: GenerationOutput) => string | null
}

/**
 * Whether generated output may carry `ladder_timing` (REQ-018). TASK-032
 * activates the existing gate against TASK-039's proven round trip, retaining
 * its original refusal branch and error invariant.
 */
export const LADDER_TIMING_GENERATION_ACTIVE = true

/**
 * The generation-only execution invariants `validateComposition` refuses
 * inline, by name, with the §6 check each is filed under. Named so every rule
 * that can reject a reply is enumerable beside `HARD_CHECKS`, `DURATION_CHECK`,
 * `MODALITY_CHECKS` and `LOAD_RANGE_CHECK`
 * (`src/data/v4-prompt-rule-coverage.test.ts` holds each to the prompt
 * sentence that states it).
 */
export const EXECUTION_INVARIANTS = {
  /** REQ-018's refusal while the ladder_timing generation gate is inactive. */
  ladder_timing_inactive: 6,
  /** A timed protocol enables its clock. */
  enabled_clock: 6,
  /** Superset rest lives on the block; members carry none. */
  superset_member_rest: 6,
} as const

/**
 * V4 REQ-009's execution invariants, filed under the §6 check whose subject
 * they share: the modality a prescription is measured in (check 5's
 * distance/unit family) and the clock a block runs on (check 6). Like the clock
 * and superset invariants above, they are generation-only — storage still
 * accepts, and every reader still reads, a legacy distance prescription.
 */
export const MODALITY_CHECKS: Readonly<Record<ModalityRule, number>> = {
  distance: 5,
  timed_carry: 5,
  one_modality: 5,
  scheduled_ladder: 6,
}

/**
 * V4 REQ-015 (TASK-015): a load range in a reply, filed under check 7, the
 * load-value check whose subject it shares. Generation-only like the others:
 * storage accepts a well-formed range (migration 31's CHECKs), but a reply is
 * never the reviewed range source, so `outputRangeViolations` refuses it.
 */
export const LOAD_RANGE_CHECK = 7

/** Enough to correct, few enough that the retry addendum stays an addendum. */
const MAX_REPORTED_VIOLATIONS = 10

/**
 * A refusal's correction lines with the duration overrun appended as the last
 * line when the answer also runs past its limit (prompt 5.10.0). Every
 * refusal of a parsed answer reports through this — `validateComposition` and
 * the swap and section scope checks in `swap.ts` — so the one corrected retry
 * sees the overrun beside whatever else failed. Reporting only: it never
 * decides the verdict. `options.overrunDetail` names the duration the path is
 * held to; the default is check 8 on the answer against the request's target.
 */
export function withOverrun(
  lines: readonly string[],
  workout: GenerationOutput,
  input: PromptInput,
  options: Pick<ValidationOptions, 'overrunDetail'> = {},
): string {
  const overrun = (options.overrunDetail ??
    ((reply: GenerationOutput) => checkDuration(reply, input.request.durationTargetMins).detail))(workout)
  return [...lines, ...(overrun === null ? [] : [overrun])].join('\n')
}

/**
 * §6, in the order §6 states it: reject, then record.
 *
 * The rejection is one `AttemptFailure`, which is what `claude.ts` already
 * knows how to turn into exactly one corrected retry and then a typed error —
 * so the contract's "reject, retry once, then fail typed" is one retry counter
 * rather than a second one living here.
 */
export function validateComposition(
  workout: GenerationOutput,
  input: PromptInput,
  options: ValidationOptions = {},
): Result<Validated, AttemptFailure> {
  const violations = [...checkReferences(workout, input)]

  // Generation execution invariants, separate from HARD_CHECKS' database
  // correspondence. Storage permits values the execution readers do not
  // honor; refuse them here rather than silently rewriting the prescription.
  workout.sections.forEach((section, sectionIndex) => {
    section.blocks.forEach((block, blockIndex) => {
      // REQ-018: preserve the original refusal when the generation gate is
      // inactive. TASK-032 explicitly enables it only after validation and
      // persistence can carry the field under the updated contract version.
      if (!LADDER_TIMING_GENERATION_ACTIVE && Object.hasOwn(block, 'ladder_timing')) {
        violations.push({
          check: EXECUTION_INVARIANTS.ladder_timing_inactive,
          code: GenerationFailure.MALFORMED,
          path: `${sectionPath(sectionIndex)}.blocks[${blockIndex}].ladder_timing`,
          message: 'ladder_timing is not yet supported in generated workouts; omit it',
        })
      }
      // EMOM treats `none` as untimed; generated timed protocols enable clocks.
      if (['emom', 'amrap', 'for_time'].includes(block.structure_type) && block.timer_type === 'none') {
        violations.push({
          check: EXECUTION_INVARIANTS.enabled_clock,
          code: GenerationFailure.MALFORMED,
          path: `${sectionPath(sectionIndex)}.blocks[${blockIndex}].timer_type`,
          message: `${block.structure_type} requires an enabled clock, not timer_type 'none'`,
        })
      }
      // Superset execution uses only block shared rest, never member rest.
      // Zero/null members and any schema-valid block rest remain legitimate.
      if (block.structure_type === 'superset') {
        block.exercises.forEach((exercise, exerciseIndex) => {
          if ((exercise.rest_seconds ?? 0) <= 0) return
          violations.push({
            check: EXECUTION_INVARIANTS.superset_member_rest,
            code: GenerationFailure.MALFORMED,
            path: prescriptionPath({
              sectionIndex, blockIndex, exerciseIndex, sectionType: section.section_type,
            }, 'rest_seconds'),
            message: 'superset member rest is not executed; move shared rest to ' +
              `${sectionPath(sectionIndex)}.blocks[${blockIndex}].round_rest_seconds ` +
              'and set member rest_seconds to 0 or null',
          })
        })
      }
    })
  })

  // V4 REQ-009 (TASK-010): new work is reps or time, a conditioning block holds
  // one modality, carries are timed and a ladder done in every window is a
  // scheduled ladder. Refused, never rewritten — the correction asks the model
  // for a target of its own, so metres are never relabelled as seconds. Full
  // generation and both swap modes reach this verdict.
  for (const violation of conditioningModalityViolations(workout, {
    sections: new Set(input.request.effectiveSections),
  })) {
    violations.push({
      check: MODALITY_CHECKS[violation.rule],
      code: GenerationFailure.MALFORMED,
      path: violation.path,
      message: violation.message,
    })
  }

  // V4 REQ-015 (TASK-015): a conditioning load range is the reviewed source's
  // alone, and ranges ship switched off until LOAD-RANGE-RULE is set. A range
  // a reply carries is refused through the same bounded correction, then the
  // typed failure — never kept, never rewritten. Full generation and both
  // swap modes reach this verdict.
  for (const violation of outputRangeViolations(workout)) {
    violations.push({
      check: LOAD_RANGE_CHECK,
      code: GenerationFailure.MALFORMED,
      path: violation.path,
      message: violation.message,
    })
  }

  if (violations.length > 0) {
    options.logger?.warn('composition rejected', {
      requestId: options.requestId,
      // The checks and how many, never the ids: the detail goes to the model,
      // and a log line is not where a user's session gets narrated.
      checks: [...new Set(violations.map((violation) => violation.check))].sort(),
      violations: violations.length,
    })

    // Prompt 5.10.0: the verdict is unchanged — the first failing stage's code,
    // one corrected retry, then the typed failure — but an overrun is reported
    // beside the other failures rather than hidden behind them, so the one
    // retry can correct both together instead of meeting check 8 for the
    // first time on its last attempt.
    return err({
      code: violations[0].code,
      detail: withOverrun(
        violations
          .slice(0, MAX_REPORTED_VIOLATIONS)
          .map((violation) => `${violation.path}: ${violation.message}`),
        workout,
        input,
        options,
      ),
    })
  }

  // Check 8, after 1–3 and before anything is recorded. Last of the hard checks
  // as a verdict: a workout that references an exercise nobody offered fails
  // with that code, not this one. Since prompt 5.10.0 an overrun beside such a
  // failure is still reported above, because the retry is the model's only
  // other chance to see it.
  const duration = checkDuration(workout, input.request.durationTargetMins)

  if (!duration.fits) {
    options.logger?.warn('duration implausible', {
      requestId: options.requestId,
      computedDurationMins: duration.duration.minutes,
      targetMins: duration.targetMins,
      ceilingMins: duration.ceilingMins,
      overrunMins: duration.overrunMins,
      // The block, which is a structural fact about the composition. Never an
      // exercise id: the detail goes to the model, not to the log.
      block: duration.longestBlock?.path ?? null,
    })

    return err({ code: GenerationFailure.DURATION_IMPLAUSIBLE, detail: duration.detail })
  }

  const quality = observeQuality(workout, input, duration.duration)

  options.logger?.info('composition quality', {
    requestId: options.requestId,
    ...qualityFields(quality),
  })

  return ok({ workout, quality, duration: duration.duration, violations })
}
