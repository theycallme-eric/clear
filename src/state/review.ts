/**
 * REV-01 — the pre-workout briefing, derived from the acceptance payload and
 * from nothing else.
 *
 * Review reads one object: the `SessionAcceptance` that the Generate → Loading
 * journey assembled, which is the composed workout together with the facts it
 * was composed under. That choice is what makes the screen's three entry paths
 * one screen rather than three: a fresh generation, a regeneration and a
 * favourite restart differ in where the payload came from, not in what a
 * briefing is, and none of them hands this module anything it has to fetch.
 *
 * Three rules this derivation keeps, each of them an acceptance criterion:
 *
 *   · **The duration on screen is the effective target and only ever that.**
 *     There are three duration numbers in play and they mean different things:
 *     `effective_duration_target_mins` is what generation was *asked* to hit,
 *     `computed_duration_mins` is GEN-06's plausibility estimate of what it
 *     actually composed, and the composed workout's own `estimated` minutes are
 *     Claude's diagnostic guess. The last two exist to be compared against in
 *     review of generation quality; showing either to a user would state a
 *     measurement of a workout nobody has performed. So this module does not
 *     read them — `briefingDuration` takes the one number — and
 *     `review.test.ts` holds three distinct values apart to prove the other two
 *     never reach the screen.
 *   · **Structures and rep schemes are named by the shell's own vocabulary.**
 *     `structureIdentity` and `prescriptionText` are the same functions the
 *     workout screen performs a block with, reading a composed `WorkoutBlock`
 *     and `Prescription` through the structural types those modules now take.
 *     A briefing with its own idea of what `ladder_down` or `{8,10}` means is
 *     how a user reads one workout and performs a different one.
 *   · **Nothing is invented for a field that is absent.** A profile with no
 *     goal says so; a block with no clock shows no clock; an `absolute` load
 *     whose unit is not known is stated without one rather than in a unit
 *     guessed from a default.
 *   · **A section is named by its type, never by its generated title (REQ-011).**
 *     `sectionTypeLabel` is the one vocabulary Review and the workout share;
 *     `section_title` stays on the payload for compatibility and is read by
 *     nothing here. A block that groups movements — a superset, a circuit, a
 *     timed structure — states its round count once and its shared rest beside
 *     the group, and tempo leaves the prescription line for an optional
 *     per-section detail, where any prescribed cadence is still kept whole.
 *   · **No generated overview or section introduction is carried (REQ-010).**
 *     `workout.overview` and each `section_notes` stay on the payload —
 *     required, nullable, and still strings on legacy sessions — but the
 *     briefing has no field for either, so nothing built from it can show one.
 *     Block notes, labels and every prescription are kept. Restoration:
 *     `GENERATION_CONTRACT.md` §13.
 *
 * Pure and React-free, like `session-detail.ts` beside it — which is the same
 * shape of module for HIST-01, one session later.
 */
import type { Enums } from '../data/database.types'
import { acceptanceIntensityEffect, intensityLabelOf } from './conditioning-intensity'
import { formatFocus } from './history'
import { ladderRoundReadings, type LadderRoundReading } from './ladder'
import { prescriptionSiteKey } from './load-suggestions'
import { acceptedTargetText } from './v4-accepted-target'
import type { AcceptedTargetSource } from './v4-contracts'
import { prescribedRangeText, type LoadRangeSource } from './v4-load-range'
import { sectionTypeLabel } from './onboarding'
import { exerciseName, prescriptionText, restText, targetText } from './prescription'
import type {
  Prescription,
  SessionAcceptance,
  WorkoutBlock,
  WorkoutSection,
} from './schemas'
import { structureIdentity, type StructureIdentity } from './workout-progress'

// ─────────────────────────────────────────────────────────────────────────────
// The view
// ─────────────────────────────────────────────────────────────────────────────

/** The unit a weight is stated in, when the profile has told us one. */
export type BriefingWeightUnit = Enums<'weight_unit'>

/** One prescription, as the briefing states it. */
export interface ReviewExerciseView {
  /** Stable within one briefing. Composed rows have no ids until acceptance. */
  readonly key: string
  /** The catalog slug, for what acts on the movement rather than names it. */
  readonly exerciseId: string
  readonly name: string
  /** `3 × 8 reps`, `5 rungs · 15-12-9-6-3 reps` — the structured target. */
  readonly prescription: string
  /**
   * `8 reps` — what one round of a superset or circuit asks of this movement,
   * when the group states its rounds. Null outside one, and for a group whose
   * round count is unknown: there the set count is the only count, so the
   * whole `prescription` stays.
   */
  readonly roundTarget: string | null
  /** The equipment the prescription was composed for, in the user's words. */
  readonly equipment: string
  /**
   * `75% 1RM`, `2 RIR`, `Bodyweight` — null when the guidance says nothing.
   * V4 TASK-014: an accepted target states its own load, unit and per-hand
   * meaning (`25 lb per hand`), in the words `/workout` and History use.
   */
  readonly load: string | null
  /**
   * `Rest 90s`, or null. A zero rest is never rendered as one. Null for a
   * movement in an EMOM, AMRAP or For Time block (TASK-003, C11; R41, R47,
   * R60): a generic between-set rest does not describe a timed format, whose
   * clock is its schedule, and the timed renderers honour none. The block's
   * own rest (`roundRest`) and clock stay, and the prescription still carries
   * the column — only this reading is dropped.
   */
  readonly rest: string | null
  /**
   * `3-1-1-0`, display only — never parsed, here or anywhere. Not rendered on
   * the prescription line: the section's `cadence` detail carries it.
   */
  readonly tempo: string | null
}

/** One block: what structure it is, and what is in it. */
export interface ReviewBlockView {
  readonly key: string
  /**
   * The shell's reading of the structure. A superset whose rounds are its
   * members' shared set count carries that count as its `detail`, the same
   * `N ROUNDS` a circuit already does, so the round count is said once.
   */
  readonly identity: StructureIdentity
  /**
   * True for every structure but `standard`: its movements are performed as
   * one group, in order, and the briefing frames and numbers them as one.
   */
  readonly grouped: boolean
  /** The rounds the group is performed for, when the block says how many. */
  readonly rounds: number | null
  readonly notes: string | null
  /** `Rest 90s between rounds` — the group's shared rest, stated beside it. */
  readonly roundRest: string | null
  /**
   * `One round: 01 → 02` — a superset or circuit is its movements back to
   * back, once each, then again; this line says so above the numbered list.
   * Null for every other structure, which is not performed as rounds.
   */
  readonly roundSequence: string | null
  /** In prescribed order: the order the array holds is the order performed. */
  readonly exercises: readonly ReviewExerciseView[]
  /**
   * TASK-012 (C35, JOURNEY-012): a block the ladder renderer performs is also
   * read as its rounds — each round's work for every movement, the fixed
   * companion included — through the same `ladderRoundReadings` the live
   * ladder draws, so Review and Workout state a round in the same words. The
   * round count is the explicit timing's, or the ladder's own rungs. Null for
   * every other block. Read-only: the accepted Review rows above it (R65, R72)
   * are unchanged.
   */
  readonly ladderRounds: readonly LadderRoundReading[] | null
}

/** One movement's prescribed cadence, for the optional tempo detail. */
export interface ReviewCadence {
  readonly key: string
  readonly name: string
  readonly tempo: string
}

/** One section of the workout, in the order it will be performed. */
export interface ReviewSectionView {
  readonly key: string
  /** The stable label of `type` (`sectionTypeLabel`), never `section_title`. */
  readonly title: string
  readonly type: Enums<'section_type'>
  readonly blocks: readonly ReviewBlockView[]
  /** How many movements are under this heading, across its blocks. */
  readonly movementCount: number
  /**
   * Every prescribed tempo in the section, in movement order — the optional
   * detail surface that replaces a `Tempo …` repeated on each row. Empty when
   * nothing in the section prescribes one.
   */
  readonly cadence: readonly ReviewCadence[]
}

/**
 * What an Overview reading is (TASK-004, C14): declared by the owner of its
 * value, so the shared fact composition can pick its glyph, order and term
 * visibility without reading meaning out of a word. Review's facts are
 * `duration`, `focus` (the anchor), `intensity`, `goal` and `movements`; a
 * saved record adds its own `date` and `status`.
 */
export type FactKind =
  | 'duration'
  | 'focus'
  | 'intensity'
  | 'goal'
  | 'movements'
  | 'date'
  | 'status'

/** The header IA.md §4 asks for: intensity, anchor, goal — and the duration. */
export interface ReviewFact {
  readonly kind: FactKind
  readonly label: string
  readonly value: string
}

export interface ReviewBriefing {
  /** The workout's own title, which is the screen's heading. */
  readonly title: string
  /**
   * Intensity, anchor, goal and duration, in that order and as one list — the
   * header renders four readings of the same kind, so it is given four of the
   * same shape rather than four named fields it would have to lay out itself.
   * A V4 workout whose Intensity had no applied conditioning effect has no
   * Intensity reading (V4 TASK-007), so the list then starts at the anchor.
   */
  readonly facts: readonly ReviewFact[]
  /**
   * Why the session differs from what was asked for, when a clamp moved it.
   * Null is the common case: nothing was adjusted, so there is nothing to say.
   */
  readonly adjustment: string | null
  readonly sections: readonly ReviewSectionView[]
  /**
   * What to have to hand before Start (REQ-006): each piece of equipment the
   * workout uses, once, in the order it is first needed. Bodyweight is not
   * equipment, so an all-bodyweight workout answers an empty list.
   */
  readonly equipment: readonly string[]
  /** Movements across the whole workout. Zero is impossible — see below. */
  readonly movementCount: number
}

// ─────────────────────────────────────────────────────────────────────────────
// Words
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The goal the workout was composed for, in the words the generate screen
 * offers it in. Snapshotted at generation, so this is what it was rather than
 * what the profile says today.
 */
const GOAL_LABELS: Readonly<Record<Enums<'goal_preset'>, string>> = {
  strength: 'Strength',
  hypertrophy: 'Hypertrophy',
  conditioning: 'Conditioning',
  balanced: 'Balanced',
  active_recovery: 'Active recovery',
}

/**
 * A profile that never answered the goal question. Stated rather than left
 * blank: a header with an empty cell reads as a value that failed to load.
 */
export const NO_GOAL_LABEL = 'Not set'

export const INTENSITY_LABEL = 'Intensity'
export const ANCHOR_LABEL = 'Anchor'
export const GOAL_LABEL = 'Goal'
export const DURATION_LABEL = 'Duration'

/**
 * The Overview's intensity reading (TASK-004: C12, R32): the value alone. The
 * scale is still the fixed 1–10 one the value was chosen on; the reading no
 * longer repeats `of 10`, and the value is never rescaled. Overview only —
 * effort scores and stored data keep their own readings.
 */
export function briefingIntensity(effectiveIntensity: number): string {
  return String(effectiveIntensity)
}

/**
 * The duration, from the effective target and from no other number.
 *
 * A separate function taking a single `number` rather than a branch inside
 * `reviewBriefing`, so that the one value the screen is allowed to show is
 * also the only value this code path can see. The computed estimate and the
 * model's diagnostic estimate are not parameters, which is a stronger
 * statement than a comment saying not to use them.
 */
export function briefingDuration(effectiveTargetMins: number): string {
  return `${effectiveTargetMins} min`
}

/**
 * What the prescription says about load, in the guidance's own terms.
 *
 * Total over `load_guidance` with no default arm: a seventh kind of guidance
 * fails to compile here rather than rendering as a bare number. Three of the
 * six carry their own answer and need no value at all (`SELF_DESCRIBING_LOAD`
 * in `schemas.ts` is the same three), and `none` says nothing because there is
 * nothing to say — an unloaded movement is not a movement loaded with zero.
 *
 * `absolute` is the one that needs a unit, and the unit is the profile's
 * because the prescription has no column for one. When the profile has not been
 * read the number is shown without a unit rather than in a guessed one: `60`
 * meaning kilograms to someone who trains in pounds is the kind of silent
 * misread this codebase keeps refusing to make.
 */
export function loadText(
  loadType: Enums<'load_guidance'>,
  loadValue: number | null,
  weightUnit: BriefingWeightUnit | null,
): string | null {
  switch (loadType) {
    case 'bodyweight':
      return 'Bodyweight'
    case 'prior_session':
      return 'Match last session'
    case 'none':
      return null
    case 'percent_1rm':
      return loadValue === null ? null : `${loadValue}% 1RM`
    case 'rir':
      return loadValue === null ? null : `${loadValue} RIR`
    case 'absolute':
      if (loadValue === null) return null
      return weightUnit === null ? `${loadValue}` : `${loadValue} ${weightUnit}`
  }
}

/**
 * What the ordinary target row's load slot reads for a prescription or saved
 * row — the one reading Review, `/workout` and `/history/:id` share:
 *
 *   · V4 TASK-015: a conditioning range as its two bounds, unit and per-hand
 *     meaning (`20–25 lb per hand`) — never a midpoint, and nothing for a
 *     range this build cannot read;
 *   · V4 TASK-014: else a target accepted with its provenance
 *     (`25 lb per hand`);
 *   · else the prescription's own single guidance, through `loadText`.
 *
 * A prescription carrying a range states no scalar load (TASK-002), so the
 * three never compete. Read from the row alone: a later context refresh or a
 * logged actual never changes it.
 */
export function targetRowLoad(
  prescription: AcceptedTargetSource & LoadRangeSource,
  weightUnit: BriefingWeightUnit | null,
): string | null {
  return (
    prescribedRangeText(prescription) ??
    acceptedTargetText(prescription) ??
    (prescription.load_type === null ? null : loadText(prescription.load_type, prescription.load_value, weightUnit))
  )
}

/** `Rest 90s between rounds`, for a block that rests between them. Zero is not rest. */
export function roundRestText(seconds: number | null): string | null {
  if (seconds === null || seconds <= 0) return null
  return `Rest ${seconds}s between rounds`
}

/**
 * How many rounds a superset or circuit is performed for, when it says.
 *
 * The block's own `rounds` when it carries one. A superset may leave it null
 * (only a circuit is required to carry it), and then its rounds are the set
 * count its members share — stated only when they all agree, because a guess
 * between two different counts would be a number the workout does not hold.
 * Timed structures are counted by their clock, not by rounds.
 */
export function groupRounds(block: Pick<WorkoutBlock, 'structure_type' | 'rounds'> & { readonly exercises: readonly { readonly sets: number | null }[] }): number | null {
  if (block.structure_type !== 'superset' && block.structure_type !== 'circuit') return null
  if (block.rounds !== null) return block.rounds
  if (block.structure_type !== 'superset') return null
  const counts = new Set(block.exercises.map((exercise) => exercise.sets))
  const [only] = counts
  return counts.size === 1 && only !== undefined ? only : null
}

/**
 * `barbell` → `barbell`, `dumbbell-pair` → `dumbbell pair`.
 *
 * The same humanising `exerciseName` does, and for the same reason: the column
 * holds a slug, nothing here reads meaning out of it, and the day the payload
 * carries a display name this is the one place that changes.
 */
export function equipmentName(equipment: string): string {
  return equipment.replaceAll('-', ' ').replaceAll('_', ' ')
}

/** Equipment slugs that name no equipment: the body is not something to fetch. */
const NO_EQUIPMENT: ReadonlySet<string> = new Set(['bodyweight', 'none'])

/**
 * Required equipment (REQ-006; TASK-004 C13, C14): each piece of equipment the
 * given rows name, once, in the order it is first needed, in the user's words.
 * Bodyweight is not equipment, so an all-bodyweight workout answers an empty
 * list — the one case the Overview says `None — bodyweight only`. Review reads
 * a composed prescription's `equipment`; a saved record reads the same value as
 * persisted, `workout_exercises.equipment_used`.
 */
export function requiredEquipment(slugs: Iterable<string>): string[] {
  const names: string[] = []
  for (const slug of slugs) {
    if (NO_EQUIPMENT.has(slug)) continue
    const name = equipmentName(slug)
    if (!names.includes(name)) names.push(name)
  }
  return names
}

/** `01`, `02` — a movement's place in its group, as the sequence line names it. */
export function sequenceOrdinal(index: number): string {
  return String(index + 1).padStart(2, '0')
}

/**
 * `One round: 01 → 02`, for a superset or circuit of that many movements. The
 * arrow is the reading — this one, then the next — and the numbers are the
 * list's own, so the line explains the rows under it rather than renaming them.
 */
export function roundSequenceText(movementCount: number): string {
  const ordinals = Array.from({ length: movementCount }, (_, index) => sequenceOrdinal(index))
  return `One round: ${ordinals.join(' → ')}`
}

/** Whitespace is not a note. A panel with nothing in it claims one was written. */
function blankToNull(value: string | null): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The numbered round already says this one instruction. Remove only that
 * complete sentence, retaining any adjacent execution instructions verbatim.
 * Other freeform wording is not classified or discarded.
 */
function withoutRoundRepeat(value: string | null): string | null {
  const note = blankToNull(value)
  if (note === null) return null

  const parts = note.split(/([.!?](?:\s+|$)|\n+)/)
  const retained: string[] = []
  for (let index = 0; index < parts.length; index += 2) {
    const instruction = parts[index]
    if (/^After the full sequence, then repeat$/i.test(instruction.trim())) continue
    retained.push(instruction, parts[index + 1] ?? '')
  }
  return blankToNull(retained.join(''))
}

// ─────────────────────────────────────────────────────────────────────────────
// The derivation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The briefing, from the acceptance payload the journey assembled.
 *
 * `weightUnit` is the profile's, and `null` is a legitimate argument rather
 * than a missing one: Review renders before its profile query has necessarily
 * settled, and a load stated without a unit is honest where a defaulted one
 * would not be.
 *
 * There is no empty case. A workout with no sections is a validation failure
 * and `generationOutputSchema` refuses one (`sections.min(1)`, `blocks.min(1)`,
 * `exercises.min(1)`), which is exactly what IA.md §4 means by "empty: n/a" for
 * this screen — so nothing here has to decide what an empty briefing looks
 * like.
 */
export function reviewBriefing(
  acceptance: SessionAcceptance,
  weightUnit: BriefingWeightUnit | null = null,
): ReviewBriefing {
  const sections = acceptance.workout.sections.map((section, index) =>
    reviewSection(section, index, weightUnit),
  )

  // V4 TASK-007 (REQ-007): Intensity labels the workout only where it set the
  // demand of conditioning this workout holds, or on a legacy session whose
  // number keeps its old meaning. A V4 workout with no conditioning carries no
  // Intensity reading: its slider value had no applied effect.
  const intensity = intensityLabelOf(acceptanceIntensityEffect(acceptance))

  return {
    title: acceptance.workout.title,
    facts: [
      ...(intensity === null
        ? []
        : [{ kind: 'intensity', label: INTENSITY_LABEL, value: briefingIntensity(intensity) } as const]),
      { kind: 'focus', label: ANCHOR_LABEL, value: formatFocus(acceptance.session_focus) },
      {
        kind: 'goal',
        label: GOAL_LABEL,
        value:
          acceptance.goal_preset === null
            ? NO_GOAL_LABEL
            : GOAL_LABELS[acceptance.goal_preset],
      },
      {
        kind: 'duration',
        label: DURATION_LABEL,
        value: briefingDuration(acceptance.effective_duration_target_mins),
      },
    ],
    adjustment: blankToNull(acceptance.adjustment_reason),
    sections,
    equipment: requiredEquipment(
      acceptance.workout.sections.flatMap((section) =>
        section.blocks.flatMap((block) => block.exercises.map((exercise) => exercise.equipment)),
      ),
    ),
    movementCount: sections.reduce((total, section) => total + section.movementCount, 0),
  }
}

function reviewSection(
  section: WorkoutSection,
  index: number,
  weightUnit: BriefingWeightUnit | null,
): ReviewSectionView {
  const key = `section-${index}`
  const blocks = section.blocks.map((block, blockIndex) =>
    reviewBlock(block, index, blockIndex, weightUnit),
  )

  return {
    key,
    title: sectionTypeLabel(section.section_type),
    type: section.section_type,
    blocks,
    movementCount: blocks.reduce((total, block) => total + block.exercises.length, 0),
    cadence: blocks.flatMap((block) =>
      block.exercises.flatMap((exercise) =>
        exercise.tempo === null
          ? []
          : [{ key: exercise.key, name: exercise.name, tempo: exercise.tempo }],
      ),
    ),
  }
}

/**
 * The formats whose clock is the schedule (C11): their movements state no
 * rest of their own in Review, exactly as their live renderers run none.
 */
const TIMED_FORMATS: ReadonlySet<Enums<'structure_type'>> = new Set(['emom', 'amrap', 'for_time'])

function reviewBlock(
  block: WorkoutBlock,
  sectionIndex: number,
  blockIndex: number,
  weightUnit: BriefingWeightUnit | null,
): ReviewBlockView {
  const identity = structureIdentity(block)
  const rounds = groupRounds(block)
  const performedInRounds =
    block.structure_type === 'superset' || block.structure_type === 'circuit'

  return {
    key: `section-${sectionIndex}-block-${blockIndex}`,
    // The shell's own reading of the structure — see the header comment.
    identity:
      rounds !== null && identity.detail === null
        ? { ...identity, detail: `${rounds} ROUNDS` }
        : identity,
    grouped: block.structure_type !== 'standard',
    rounds,
    notes: performedInRounds
      ? withoutRoundRepeat(block.block_notes)
      : blankToNull(block.block_notes),
    roundRest: roundRestText(block.round_rest_seconds),
    roundSequence: performedInRounds ? roundSequenceText(block.exercises.length) : null,
    // The key is `prescriptionSiteKey`'s and not this file's: OVR-01c keys a
    // load suggestion by the same position, and two definitions of "which
    // prescription" is how a suggestion lands on the wrong row.
    exercises: block.exercises.map((exercise, index) =>
      reviewExercise(
        exercise,
        prescriptionSiteKey(sectionIndex, blockIndex, index),
        weightUnit,
        performedInRounds && rounds !== null,
        !TIMED_FORMATS.has(block.structure_type),
      ),
    ),
    // `identity.format` is LADDER exactly when the ladder renderer performs
    // the block (`performedAsLadder`), so Review shows the rounds the workout
    // will.
    ladderRounds:
      identity.format === 'LADDER'
        ? ladderRoundReadings(
            block.exercises.map((exercise) => ({ prescription: exercise })),
            block.ladder_timing?.rounds ?? null,
          )
        : null,
  }
}

function reviewExercise(
  exercise: Prescription,
  key: string,
  weightUnit: BriefingWeightUnit | null,
  inCountedRounds: boolean,
  ownsRest: boolean,
): ReviewExerciseView {
  return {
    key,
    exerciseId: exercise.exercise_id,
    name: exerciseName(exercise.exercise_id),
    prescription: prescriptionText(exercise),
    roundTarget: inCountedRounds ? targetText(exercise) : null,
    equipment: equipmentName(exercise.equipment),
    load: targetRowLoad(exercise, weightUnit),
    // `restText` rather than a second sentence about the same column: the rest
    // a briefing promises and the rest the workout screen runs are one fact.
    // A timed format's movement states none (C11): see `rest` above.
    rest: ownsRest ? restText(exercise.rest_seconds) : null,
    tempo: blankToNull(exercise.tempo),
  }
}

/** A Bodyweight prescription and Bodyweight equipment need only one reading. */
export function distinctLoadText(load: string | null, equipment: string): string | null {
  return load !== null && load.toLowerCase() === equipment.toLowerCase() ? null : load
}
