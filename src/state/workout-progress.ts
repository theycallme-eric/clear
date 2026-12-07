/**
 * EXE-01 — what the shell knows about where the user is, derived from the
 * session snapshot and confirmed saved block ids.
 *
 * Every function here is total and pure over its inputs. That is the
 * same posture `session-machine.ts` takes for the lifecycle, and for the same
 * reason: a progress bar that remembered its own state would disagree with the
 * rows after a refresh, a second tab, or a set logged on another device. A
 * section is complete because its prescriptions are resolved or its explicit
 * completion was confirmed by the server. A navigation tap alone, without a
 * successful completion write, supplies no completion and no measured work.
 *
 * The structure identity is the other half. The master clarity spec's premise
 * is that a timed structure has to say what it is before it says what to do —
 * an EMOM and an AMRAP are the same list of movements under two completely
 * different contracts, and the header is where that contract is stated. So
 * `structureIdentity` reads the block's own columns (`structure_type`,
 * `rounds`, `timer_seconds`, `rep_scheme`) and produces the terse, uppercase
 * label the operational screen wants: `EMOM · 10 MIN`, `AMRAP · 8 MIN`,
 * `FOR TIME · 10 MIN CAP`, `CIRCUIT · 3 ROUNDS`. Nothing parses a string, and
 * nothing invents a number the block does not carry.
 */
import type { Enums } from '../data/database.types.ts'
import { isLadderScheme } from './ladder'
import { sectionTypeLabel } from './onboarding'
import type {
  ExerciseSetLogRow,
  LadderTiming,
  SessionSnapshot,
  WorkoutExerciseRow,
} from './schemas'

// ─────────────────────────────────────────────────────────────────────────────
// Section progress
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Three statuses, and the middle one is the reason there are not two: a
 * section somebody has started and left is not the same as one they have not
 * reached, and the progress bar is where that difference is visible.
 */
export type SectionStatus = 'not_started' | 'in_progress' | 'complete'

/**
 * One active prescription, as a renderer performs it (EXE-02).
 *
 * The prescription row travels whole rather than pre-formatted, because the
 * renderer reads its *columns* — `target_kind`, `modality`, `per_side`,
 * `distance_unit` — and a derived string here would be the string-parsing the
 * requirement exists to forbid, written one layer earlier. `prescription.ts`
 * is what turns these columns into what the screen says.
 *
 * `blockId` is carried rather than looked up: a set log names the exercise, and
 * the block it belongs to is how the shell checks that the exercise being
 * logged against is one in the structure the user is actually performing.
 */
export interface ExerciseProgress {
  /** `workout_exercises.id` — the row a set log is attributed to. */
  readonly exerciseId: string
  /** The block this prescription is performed in. */
  readonly blockId: string
  /** 1-based position within the block: the `1.` or the `A1` of its label. */
  readonly position: number
  readonly status: Enums<'execution_status'>
  /** The structured prescription, read from its columns and never parsed. */
  readonly prescription: WorkoutExerciseRow
  /** Sets already recorded against it, as the snapshot answered them. */
  readonly setLogs: readonly ExerciseSetLogRow[]
}

export interface BlockProgress {
  readonly blockId: string
  readonly structureType: Enums<'structure_type'>
  /**
   * `workout_blocks.rep_scheme`, as the column holds it.
   *
   * Carried beside the structure type rather than read off `identity`, because
   * the two answer different questions: `identity.repScheme` is the words the
   * header shows (`LADDER DOWN`), and this is the value a renderer branches on
   * — which ladder a block is, or whether it is one at all (EXE-04a).
   */
  readonly repScheme: Enums<'rep_scheme'>
  /** Terse identity for the block's header — see `structureIdentity`. */
  readonly identity: StructureIdentity
  readonly status: SectionStatus
  /** Prescriptions still active in this block, in order. */
  readonly exerciseCount: number
  /** Those same prescriptions, in `order_index` order. */
  readonly exercises: readonly ExerciseProgress[]
  /**
   * The clock contract the block carries. `none` is a block that prescribes no
   * clock at all, and a timed renderer (EXE-03) reads it rather than assuming
   * one from the structure type.
   */
  readonly timerType: Enums<'timer_contract'>
  /**
   * Rounds the block prescribes, as the number rather than as the header's
   * words. A circuit counts them (EXE-03); null is a block that carries none.
   */
  readonly rounds: number | null
  /** Rest the block prescribes between its rounds, in seconds. */
  readonly roundRestSeconds: number | null
  /**
   * The block's clock in seconds — an AMRAP's window, an EMOM's length, a For
   * Time cap. Null is a block that prescribes none. The header states it in
   * words (`structureIdentity`); EXE-04a…c need the number to count it down.
   */
  readonly timerSeconds: number | null
  /**
   * `workout_blocks.ladder_timing` (REQ-018): when each rung happens, apart
   * from what it asks for. Absent or null is a legacy block with no explicit
   * timing; `state/ladder.ts` reads it and dispatch keys on it.
   */
  readonly ladderTiming?: LadderTiming | null
}

export interface SectionProgress {
  readonly sectionId: string
  /** The stable label of `sectionType` (`sectionTypeLabel`), not `section_title`. */
  readonly title: string
  readonly sectionType: Enums<'section_type'>
  /** Position in the session, which is also this section's `order_index`. */
  readonly index: number
  readonly status: SectionStatus
  readonly blocks: readonly BlockProgress[]
}

export interface SessionProgress {
  readonly sections: readonly SectionProgress[]
  /** Sections whose every prescription is completed or skipped. */
  readonly completed: number
  readonly total: number
}

/**
 * A superseded prescription is not work: a swap leaves the old row in place so
 * its logs keep their meaning (DATA_MODEL §7), and counting it would make a
 * swapped block impossible to finish.
 */
function activeExercises(block: SessionSnapshot['sections'][number]['blocks'][number]) {
  return block.exercises.filter(({ exercise }) => exercise.revision_status === 'active')
}

/**
 * `not_started` when nothing has been touched, `complete` when nothing is
 * outstanding, `in_progress` otherwise.
 *
 * A skipped exercise counts as resolved rather than as outstanding — skipping
 * is a decision the user already made, and a section that could never read
 * complete because one movement was skipped would trap them (DATA_MODEL §8).
 * A block with no active prescriptions left is complete: there is nothing in
 * it to do.
 */
function statusOf(statuses: readonly Enums<'execution_status'>[]): SectionStatus {
  if (statuses.length === 0) return 'complete'
  if (statuses.every((status) => status === 'not_started')) return 'not_started'
  if (statuses.some((status) => status === 'not_started')) return 'in_progress'
  return 'complete'
}

const NO_RECORDED_BLOCKS: ReadonlySet<string> = new Set()
const NO_PASSED_SECTIONS: ReadonlySet<string> = new Set()

/**
 * V4 TASK-016 (REQ-016, JOURNEY-009): a saved Warm-up or Cooldown guide is a
 * section with no blocks — the guide names movements and records nothing, so
 * there is no row whose status could say it was done. It is not "complete"
 * for having nothing outstanding (that would open the workout past it, at the
 * first lift); it reads `not_started` until the athlete has moved past it:
 * moved on from it in this workout (`passedSectionIds`, the forward action the
 * guide's own section completes with, writing nothing), or reached work after
 * it that has started — which is also how a reload, which keeps no shell
 * state, reads it.
 */
function guideStatus(
  sections: readonly SectionProgress[],
  index: number,
  passedSectionIds: ReadonlySet<string>,
): SectionStatus {
  if (passedSectionIds.has(sections[index].sectionId)) return 'complete'
  const laterWorkStarted = sections
    .slice(index + 1)
    .some((section) => section.blocks.length > 0 && section.status !== 'not_started')
  return laterWorkStarted ? 'complete' : 'not_started'
}

/** Every section, in order, using only stored or confirmed completion. */
export function sessionProgress(
  snapshot: SessionSnapshot,
  recordedBlockIds: ReadonlySet<string> = NO_RECORDED_BLOCKS,
  passedSectionIds: ReadonlySet<string> = NO_PASSED_SECTIONS,
): SessionProgress {
  const read = snapshot.sections.map((entry, index): SectionProgress => {
    const blocks = entry.blocks.map((blockEntry): BlockProgress => {
      const exercises = activeExercises(blockEntry)
      const blockId = blockEntry.block.id

      return {
        blockId,
        structureType: blockEntry.block.structure_type,
        repScheme: blockEntry.block.rep_scheme,
        identity: structureIdentity(blockEntry.block),
        // An explicit saved block completion says the section was finished;
        // it does not supply measured reps, rounds, load or exercise statuses.
        status: recordedBlockIds.has(blockId)
          ? 'complete'
          : statusOf(exercises.map(({ exercise }) => exercise.execution_status)),
        exerciseCount: exercises.length,
        // Ordered here rather than trusted from the read: the order is the
        // prescription — a superset's A1 and A2, a circuit's 1…n — and a
        // renderer that labelled them in arrival order could mislabel them.
        exercises: [...exercises]
          .sort((left, right) => left.exercise.order_index - right.exercise.order_index)
          .map(({ exercise, set_logs }, position): ExerciseProgress => ({
            exerciseId: exercise.id,
            blockId,
            position: position + 1,
            status: exercise.execution_status,
            prescription: exercise,
            setLogs: set_logs,
          })),
        // All four read from `workout_blocks` and from nowhere else: the clock,
        // round count, and rest live on the block once, so its members cannot
        // disagree about them (DATA-01c §5).
        timerType: blockEntry.block.timer_type,
        rounds: blockEntry.block.rounds,
        roundRestSeconds: blockEntry.block.round_rest_seconds,
        timerSeconds: blockEntry.block.timer_seconds,
        // As stored and never defaulted: no key and NULL are both legacy.
        ladderTiming: blockEntry.block.ladder_timing ?? null,
      }
    })

    return {
      sectionId: entry.section.id,
      // The type's stable label, never the generated `section_title` (REQ-011).
      title: sectionTypeLabel(entry.section.section_type),
      sectionType: entry.section.section_type,
      index,
      status: blocks.some((block) => recordedBlockIds.has(block.blockId))
        ? (blocks.every((block) => block.status === 'complete') ? 'complete' : 'in_progress')
        : statusOf(
            entry.blocks.flatMap((blockEntry) =>
              activeExercises(blockEntry).map(({ exercise }) => exercise.execution_status),
            ),
          ),
      blocks,
    }
  })
  const sections = read.map((section, index): SectionProgress =>
    section.blocks.length === 0
      ? { ...section, status: guideStatus(read, index, passedSectionIds) }
      : section,
  )

  return {
    sections,
    completed: sections.filter((section) => section.status === 'complete').length,
    total: sections.length,
  }
}

/**
 * The section the user should land on: the first one that is not finished.
 *
 * Zero for a session with nothing outstanding — every section is complete, the
 * shell offers completion, and there is no sensible "next" to point at.
 */
export function startingSectionIndex(progress: SessionProgress): number {
  const next = progress.sections.findIndex((section) => section.status !== 'complete')
  return next === -1 ? 0 : next
}

/** Keeps an index inside the session, for a restored one that no longer fits. */
export function clampSectionIndex(index: number, progress: SessionProgress): number {
  if (progress.total === 0) return 0
  return Math.min(Math.max(0, Math.trunc(index)), progress.total - 1)
}

/** True once every section is resolved — what turns Next into Finish. */
export function isSessionFinished(progress: SessionProgress): boolean {
  return progress.total > 0 && progress.completed === progress.total
}

// ─────────────────────────────────────────────────────────────────────────────
// Structure identity (master clarity spec)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The four columns a structure's identity is read from.
 *
 * Named rather than taking `WorkoutBlockRow` whole, because REV-01 reads the
 * identity of a block that has not been persisted yet: a composed
 * `WorkoutBlock` carries the clock, the rounds and the rep scheme and has no
 * `id` or `section_id`, and a briefing that named structures differently from
 * the shell that performs them would be a second vocabulary for one thing.
 * Both shapes satisfy this structurally.
 */
export interface StructureColumns {
  readonly structure_type: Enums<'structure_type'>
  readonly rounds: number | null
  readonly timer_seconds: number | null
  readonly rep_scheme: Enums<'rep_scheme'>
  /**
   * REQ-018's explicit timing, where the shape carries it. Optional because
   * a legacy block and a caller that reads no timing both mean "none"; it
   * decides only whether the block is performed as a ladder (`format`).
   */
  readonly ladder_timing?: LadderTiming | null
}

/**
 * A block's identity, as the header renders it.
 *
 * `label` is the structure's name and `detail` is the one number that changes
 * what the user is about to do — the minutes an EMOM runs for, the rounds a
 * circuit prescribes, the cap a For Time is racing. They are separate because
 * severity, rest and the rep scheme are all separate cues; a single string
 * would force the header to decide their typography for it.
 */
export interface StructureIdentity {
  /** `EMOM`, `AMRAP`, `FOR TIME`, `CIRCUIT`, `SUPERSET`, `STANDARD`. */
  readonly label: string
  /**
   * C08 (TASK-003; R51, R59, R65): the format badge's words — the block's
   * format or shape and nothing else. The structure's label, or `LADDER` for
   * a block the ladder renderer performs (the same rule `blockRendererFor`
   * dispatches on). Its duration, cap, rounds and rep scheme are read outside
   * the badge (`structureDetailText`), never dropped.
   */
  readonly format: string
  /** `10 MIN`, `3 ROUNDS`, `10 MIN CAP` — null when the block has no number. */
  readonly detail: string | null
  /** `LADDER DOWN`, `PYRAMID` — null for the default `fixed` scheme. */
  readonly repScheme: string | null
  /** Which shipped glyph names this structure. Never the only cue. */
  readonly glyph: StructureGlyph
}

/**
 * The glyphs the export already ships for this vocabulary (IA.md §3): a
 * structure badge composes `Circuit`, `Ladder`, `Superset` and `Stopwatch`.
 * Named rather than imported here so this module stays free of React.
 */
export type StructureGlyph = 'Circuit' | 'Ladder' | 'Superset' | 'Stopwatch' | 'Dumbbell'

const STRUCTURE_LABELS: Readonly<Record<Enums<'structure_type'>, string>> = {
  standard: 'STANDARD',
  superset: 'SUPERSET',
  circuit: 'CIRCUIT',
  emom: 'EMOM',
  amrap: 'AMRAP',
  for_time: 'FOR TIME',
}

const STRUCTURE_GLYPHS: Readonly<Record<Enums<'structure_type'>, StructureGlyph>> = {
  standard: 'Dumbbell',
  superset: 'Superset',
  circuit: 'Circuit',
  emom: 'Stopwatch',
  amrap: 'Stopwatch',
  for_time: 'Stopwatch',
}

const REP_SCHEME_LABELS: Readonly<Record<Enums<'rep_scheme'>, string | null>> = {
  // The default carries no information: every standard block is `fixed`, and a
  // header that said so on all of them would say nothing on any of them.
  fixed: null,
  ladder_up: 'LADDER UP',
  ladder_down: 'LADDER DOWN',
  pyramid: 'PYRAMID',
  inverse: 'INVERSE',
  n_plus_one: 'N+1',
  ladder_fixed_interval: 'LADDER · FIXED INTERVAL',
}

const SECONDS_PER_MINUTE = 60

/** Whole minutes when the seconds divide evenly, seconds otherwise. */
function durationLabel(seconds: number): string {
  if (seconds % SECONDS_PER_MINUTE === 0) {
    return `${seconds / SECONDS_PER_MINUTE} MIN`
  }
  return `${seconds} SEC`
}

/**
 * The header's answer to "what is this block". Every number comes from the
 * block's own columns — `workout_blocks` is where the clock lives, once, so
 * members of a circuit cannot disagree about it (DATA-01c §5).
 */
export function structureIdentity(block: StructureColumns): StructureIdentity {
  return {
    label: STRUCTURE_LABELS[block.structure_type],
    format: performedAsLadder(block) ? LADDER_FORMAT : STRUCTURE_LABELS[block.structure_type],
    detail: structureDetail(block),
    repScheme: REP_SCHEME_LABELS[block.rep_scheme],
    glyph: block.rep_scheme.startsWith('ladder')
      ? 'Ladder'
      : STRUCTURE_GLYPHS[block.structure_type],
  }
}

/** The accepted format-only badge for a ladder (G03: "including LADDER"). */
const LADDER_FORMAT = 'LADDER'

/**
 * Whether the ladder renderer performs this block: a ladder scheme raced For
 * Time, or any ladder scheme with an explicit timing. Exactly the dispatch
 * `blockRendererFor` makes, read from the columns both Review and the shell
 * hold, so the badge never names a shape the screen does not perform.
 */
function performedAsLadder(block: StructureColumns): boolean {
  return (
    isLadderScheme(block.rep_scheme) &&
    (block.structure_type === 'for_time' || (block.ladder_timing ?? null) !== null)
  )
}

/**
 * C08, AC-R003-01 (TASK-003): what the format badge leaves out, as one
 * readable line beside it — `10 MIN`, `15 MIN CAP · LADDER UP`, `3 ROUNDS`.
 * The same words the badge used to carry, moved rather than discarded (R51);
 * null when the block has no clock, count or scheme to state.
 */
export function structureDetailText(identity: StructureIdentity): string | null {
  const parts = [identity.detail, identity.repScheme].filter((part): part is string => part !== null)
  return parts.length === 0 ? null : parts.join(' · ')
}

function structureDetail(block: StructureColumns): string | null {
  switch (block.structure_type) {
    case 'emom':
    case 'amrap':
      // The timer is the structure: an AMRAP without its window and an EMOM
      // without its minutes are not prescriptions, they are lists.
      return block.timer_seconds === null ? null : durationLabel(block.timer_seconds)

    case 'for_time':
      // For Time always has a cap (structure-types spec §6), and the cap is
      // the number that changes how the user paces it.
      return block.timer_seconds === null
        ? null
        : `${durationLabel(block.timer_seconds)} CAP`

    case 'circuit':
      return block.rounds === null ? null : `${block.rounds} ROUNDS`

    case 'superset':
    case 'standard':
      // Rounds on these is the set count, which the prescription already says
      // per exercise; repeating it in the header would be a second source.
      return null
  }
}
