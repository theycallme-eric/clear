/**
 * FAV-02 — what a favorite has become across the runs of it.
 *
 * FAV-01 answers *what this workout is*: a snapshot, restored exactly, with no
 * model call on the path. This module answers the other half —  *what has
 * happened to it* — and it is pure, React-free and fetch-free for the same
 * reason `progression.ts` is: a comparison between two training sessions is a
 * rule, and a rule that can only be exercised by completing two workouts is a
 * rule nobody re-checks.
 *
 * Four things are derived here, from one input: the completed attempts at a
 * favorite, each as the `session_as_performed` reconstruction of that session
 * (SES-01b). No fourth reconstruction, no snapshot filtered by hand.
 *
 *   · **Comparable readings** (`runMeasures`) — the readings of a run that can
 *     be set beside another run's: a For Time clock, an AMRAP's rounds, and the
 *     top set per movement. Everything else a session records is *what
 *     happened*, not a comparison, and HIST-01's detail already shows it.
 *   · **Personal bests** (`personalBests`) — MIN completion time for For Time,
 *     MAX rounds for AMRAP (favorites-v2 §Progression Tracking), each carrying
 *     the run it was set on.
 *   · **Last time** (`lastWeights`, `completionHistory`) — the most recent
 *     completion's top set per movement, and the date-plus-headline line per
 *     run that the favorites detail lists.
 *   · **The thread** (`compareRuns`) — one run against another, with the delta
 *     stated in words: faster or slower, rounds up or down, weight moved.
 *
 * Five decisions are stated once here because each is load-bearing:
 *
 *   * **A figure never appears without the run it came from.** Every best,
 *     delta and last-time reading carries the day it was measured on. A number
 *     with no source is a claim the user cannot check, and "your best is 6:23"
 *     is a different statement from "6:23, on Fri 12 Sep".
 *   * **Blocks are matched by position, never by id.** Restoring a favorite
 *     writes fresh `workout_blocks` rows every time, so the block ids of two
 *     runs of the same favorite never agree. What does agree is where the block
 *     sits — section `order_index`, then block `order_index` — because the
 *     snapshot restored is byte-for-byte the same document. A reading whose
 *     position has no counterpart in the other run is dropped rather than
 *     guessed at.
 *   * **A For Time that stopped at the cap is not a time.** The clock says the
 *     cap, not how long the work took, so it is not admitted to the best pool
 *     and not compared (`completed_under_cap`). Recording it as a slow finish
 *     would be inventing a measurement of work that was not finished.
 *   * **Only what was performed, and only the work the favorite names.** A
 *     reading is taken off `session_as_performed` and off nothing else, because
 *     the other two reconstructions answer *what was meant to happen* — a
 *     record drawn off an intention is a record of something nobody did. And a
 *     block whose work changed mid-run — a slot swapped (EXE-04) or a movement
 *     skipped — was not the block the other runs performed, so its score is not
 *     set beside theirs.
 *   * **A best is only beaten strictly.** Equalling it leaves the earlier run
 *     holding it, which is the acceptance criterion in one line: *PB updates
 *     only when the new result beats the stored best.*
 *   * **The completed performance a record comes from is a block, not a
 *     session.** favorites-v2 §Incomplete Attempt is explicit: a favorite the
 *     user bailed out of does not increment `times_completed`, and the timed
 *     sections it *did* finish still count toward the best pool. So the tests a
 *     reading has to pass are all block-level — scored, finished inside its cap,
 *     over the work the snapshot names — and nothing here disqualifies a reading
 *     for the state of the session around it.
 *   * **A deload drops the competitive framing, not the history** (REQ-059, per
 *     OVR-04). The numbers and the dates stay; the verdict does not. Nothing
 *     here decides *whether* a deload is in force — OVR-04 owns that signal,
 *     and `deloadInEffect` below reads the only two facts a restored favorite
 *     has to go on until it lands.
 *   * **Only the same work is compared** (V4 TASK-018, AC-V4-018-03). Since V4
 *     a repeat need not be byte-for-byte the favorite: a section regenerated or
 *     a movement swapped on Review, an explicit changed version of a legacy
 *     distance favorite, or an adapted accepted target all save freshly
 *     composed rows at the same positions. So a reading carries the identity of
 *     the work it was performed under (`blockWork`, `prescribedWork`), and a
 *     best or a delta is drawn only between readings of equal work — and on
 *     Review only for the work about to be performed. A suggested range is
 *     guidance, not a load: a ranged block is compared only at the load each
 *     ranged movement was recorded at (`recordedLoad`), and a run whose load
 *     was not recorded keeps its score as its own record, compared with
 *     nothing.
 */
import type { WeightUnit } from './anchors'
import { convertWeight } from './anchors'
import { formatDay } from './history'
import { sectionTypeLabel } from './onboarding'
import { exerciseName } from './prescription'
import type {
  ExerciseSetLogRow,
  SessionAcceptance,
  SessionReconstruction,
  WorkoutExerciseRow,
} from './schemas'
import { prescriptionLineage } from './session-detail'
import {
  blockWork,
  carriesRange,
  prescribedWork,
  recordedLoad,
  recordedLoadText,
} from './v4-comparable-work'
import { formatElapsed } from './workout-clock'
import { structureIdentity } from './workout-progress'

// ─────────────────────────────────────────────────────────────────────────────
// Vocabulary
// ─────────────────────────────────────────────────────────────────────────────

/** One completed attempt at a favorite: the stamp, and what was performed. */
export interface FavoriteRun {
  readonly sessionId: string
  /** `saved_workout_completions.completed_at` — what makes this a completion. */
  readonly completedAt: string
  /** `session_as_performed` for that session, and nothing else. */
  readonly performed: SessionReconstruction
}

/** What kind of reading a comparison is drawn on. */
export type MeasureKind = 'time' | 'rounds' | 'weight'

/**
 * Which way a change went. `level` is a real answer — the same time twice is
 * information — and `unjudged` is the deload: the change is stated, the verdict
 * is withheld.
 */
export type ProgressionDirection = 'better' | 'worse' | 'level' | 'unjudged'

/** How the surface talks about the numbers. */
export type ProgressionFraming = 'competitive' | 'deload'

/**
 * One comparable reading off one run.
 *
 * `value` is the number a comparison is drawn on and `display` is what a screen
 * shows, because the two differ: 8 rounds and 4 partial reps compares on 8
 * (favorites-v2 §Progression Tracking: MAX(rounds_completed)) and reads as
 * `8 rounds + 4 reps`.
 */
export interface RunMeasure {
  /** Stable across runs of the same favorite: position, or movement. */
  readonly key: string
  readonly kind: MeasureKind
  readonly label: string
  readonly value: number
  /** The unit `value` is in, for a weight. Null for a clock or a count. */
  readonly unit: WeightUnit | null
  readonly display: string
}

/**
 * A best, and the workout it was set in.
 *
 * Three fields name that source rather than one, because a record the user
 * cannot go and look at is a claim: `setOn` is the day it reads as, `sessionId`
 * is the session in History that holds the evidence, and `workoutTitle` is what
 * that session is called.
 */
export interface PersonalBest {
  readonly key: string
  readonly kind: 'time' | 'rounds'
  readonly label: string
  readonly display: string
  readonly value: number
  /** The day it was set — `Fri 12 Sep 2026`. The source of the number. */
  readonly setOn: string
  /** `workout_sessions.id` of the run that set it. */
  readonly sessionId: string
  /** `workout_sessions.title` of that run — the workout the record came from. */
  readonly workoutTitle: string
  /** How many runs held a comparable reading for this position. */
  readonly runCount: number
  /** Whether the most recent run is the one holding it. */
  readonly fromLastRun: boolean
}

/** What was lifted last time, per movement (favorites-v2 §"Last Time" v1). */
export interface LastWeight {
  readonly key: string
  readonly label: string
  /** `60 kg` — the heaviest working set of that run, in the unit it was logged. */
  readonly display: string
  readonly setOn: string
}

/** One line of the completion history: the date, and what the run came to. */
export interface CompletionEntry {
  readonly key: string
  readonly on: string
  readonly headline: string
  /**
   * Whether this run is the one holding a current best. The badge belongs on
   * the run as well as on the record: it is the other half of a best naming its
   * source, read from the side the user is scanning.
   */
  readonly holdsBest: boolean
}

/** One run against another, with the change made obvious. */
export interface ProgressionDelta {
  readonly key: string
  readonly kind: MeasureKind
  readonly label: string
  /** The later run's reading. */
  readonly current: string
  /** The earlier run's reading. */
  readonly previous: string
  readonly direction: ProgressionDirection
  /** `12s faster`, `1 round fewer`, `2.5 kg heavier`, `Same time`. */
  readonly change: string
  /** The day the earlier reading was taken — `vs Fri 12 Sep 2026`. */
  readonly against: string
}

/** Everything the repeat surface says about a favorite's history. */
export interface FavoriteProgression {
  /** Completed runs this was derived from. Zero is the never-completed favorite. */
  readonly runCount: number
  readonly framing: ProgressionFraming
  /** The most recent completion's day, or null when there is none. */
  readonly lastRunOn: string | null
  /** What that run came to, in one line. */
  readonly lastRunHeadline: string | null
  readonly bests: readonly PersonalBest[]
  readonly lastWeights: readonly LastWeight[]
  /** Newest first, one line per completed run. */
  readonly history: readonly CompletionEntry[]
  /** The last run against the one before it. Empty when nothing is comparable. */
  readonly deltas: readonly ProgressionDelta[]
  /** The heading over the bests, framed. */
  readonly bestsLabel: string
  /** The heading over the deltas, or null when there are none. */
  readonly comparisonLabel: string | null
  /** The one sentence this surface owes the user, or null. */
  readonly note: string | null
}

// ─────────────────────────────────────────────────────────────────────────────
// Words
// ─────────────────────────────────────────────────────────────────────────────

export const BESTS_LABEL_COMPETITIVE = 'Beat your best'
export const BESTS_LABEL_DELOAD = 'Bests so far'
export const COMPARISON_LABEL_COMPETITIVE = 'Your last run against the one before'
export const COMPARISON_LABEL_DELOAD = 'Your last two runs'

/** The deload sentence: the history stays, the competition does not (OVR-04). */
export const DELOAD_NOTE =
  'This one is a deload. The numbers are here for the record — not to beat.'

/** A favorite with one completion behind it: there is nothing to compare yet. */
export const FIRST_ATTEMPT_NOTE = 'First attempt recorded. Nothing to compare it against yet.'

/** A favorite saved and never started (favorites-v2 §Favorite Never Completed). */
export const NO_RUNS_NOTE = 'You have not completed this one yet, so there is nothing to compare.'

/** The headline for a run that recorded no comparable reading at all. */
export const COMPLETED_HEADLINE = 'Completed'

const SAME_TIME = 'Same time'
const SAME_ROUNDS = 'Same rounds'
const SAME_WEIGHT = 'Same weight'

// ─────────────────────────────────────────────────────────────────────────────
// Readings off one run
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The comparable readings of one performed session, in the order they were
 * performed.
 *
 * Three kinds, and the reason each is here:
 *
 *   * **For Time** — the completion time, which is the format's whole result,
 *     and only when the work was finished inside the cap.
 *   * **AMRAP** — rounds completed, which is the format's whole result. Partial
 *     reps ride along in the display and are deliberately not part of `value`:
 *     the spec's best is `MAX(rounds_completed)`, and a tie on rounds broken by
 *     partial reps would be this module inventing a rule.
 *   * **Top set per movement** — the heaviest working set logged against a
 *     movement, keyed by movement and implement rather than by row, because a
 *     restored favorite's `workout_exercises` ids are new every time. Warmups
 *     are excluded: they are not the work (OVR-01a excludes them too).
 *
 * EMOM, circuit, superset and standard blocks produce no reading of their own.
 * EMOM is binary completion and a circuit's elapsed clock is not a score
 * (favorites-v2 §"Beat Your Previous Best" names exactly the two formats
 * above); what those blocks contribute is their movements' top sets.
 *
 * Two things this refuses to read at all:
 *
 *   * **A reconstruction that is not `performed`.** `generated` and
 *     `intended_at_start` answer what the session was *going to* be, block
 *     results and all (SES-01b returns the score for every kind), and a reading
 *     taken off one of them is an intention wearing a result's clothes.
 *   * **A block whose work changed mid-run.** The score of a block one of whose
 *     slots was swapped, or one of whose movements was skipped, measures
 *     different work from the block the favorite's snapshot names — see
 *     `sameWorkAsPrescribed`. Its movements' top sets still read, because a top
 *     set is keyed by the movement it was lifted on and is a fact about that
 *     movement either way.
 */
export function runMeasures(performed: SessionReconstruction): readonly RunMeasure[] {
  return runReadings(performed).map((reading) => reading.measure)
}

/**
 * V4 TASK-018: one reading with the work it was performed under — what decides
 * whether it may be set beside another run's reading at all.
 */
interface RunReading {
  readonly measure: RunMeasure
  /** `section.block` for a scored block; null for a top set, which is keyed by movement. */
  readonly position: string | null
  /** The block's prescribed work (`blockWork`), or a top set's movement target (`prescribedWork`). */
  readonly work: string
  /**
   * False for a ranged block whose load was not recorded for every ranged
   * movement: the score is the run's own record, never a comparison.
   */
  readonly comparable: boolean
}

function runReadings(performed: SessionReconstruction): readonly RunReading[] {
  if (performed.reconstruction !== 'performed') return []

  const readings: RunReading[] = []

  for (const entry of performed.sections) {
    for (const held of entry.blocks) {
      const { block, block_result: result } = held
      const position = `${entry.section.order_index}.${block.order_index}`
      // The section's stable type label (REQ-011), never its generated title.
      const label = `${sectionTypeLabel(entry.section.section_type)} · ${structureIdentity(block).label}`
      const scorable = sameWorkAsPrescribed(held.exercises.map((member) => member.exercise))
      const work = blockWork(block, held.exercises.map((member) => member.exercise))
      const load = rangedLoadContext(held.exercises)

      if (result !== null && scorable && block.structure_type === 'for_time') {
        // A cap-stopped run is a different event from a finished one, and the
        // clock reads the cap either way. Comparing the two would report a
        // slower finish where there was no finish.
        if (result.elapsed_seconds !== null && result.completed_under_cap === true) {
          readings.push({
            measure: {
              key: `time:${position}${load.key}`,
              kind: 'time',
              label: `${label}${load.label}`,
              value: result.elapsed_seconds,
              unit: null,
              display: formatElapsed(result.elapsed_seconds),
            },
            position,
            work,
            comparable: load.known,
          })
        }
      }

      if (result !== null && scorable && block.structure_type === 'amrap') {
        if (result.rounds_completed !== null) {
          readings.push({
            measure: {
              key: `rounds:${position}${load.key}`,
              kind: 'rounds',
              label: `${label}${load.label}`,
              value: result.rounds_completed,
              unit: null,
              display: roundsText(result.rounds_completed, result.partial_round_reps),
            },
            position,
            work,
            comparable: load.known,
          })
        }
      }

      for (const { exercise, set_logs: setLogs } of held.exercises) {
        const top = topSet(setLogs)
        if (top === null) continue

        readings.push({
          measure: {
            key: `weight:${exercise.exercise_id}:${exercise.equipment_used}`,
            kind: 'weight',
            label: exerciseName(exercise.exercise_id),
            value: top.weight,
            unit: top.unit,
            display: weightText(top.weight, top.unit),
          },
          position: null,
          // A top set is set beside another only under the same target: the
          // heaviest set of 3 × 5 and of 3 × 12 are not like for like.
          work: prescribedWork(exercise),
          comparable: true,
        })
      }
    }
  }

  return readings
}

/**
 * V4 TASK-018: the load context of a block whose movements carry a suggested
 * range. The range is guidance; what was performed is what was recorded. Each
 * ranged movement's recorded load joins the reading's key and label, so only
 * runs at the same recorded loads meet; one with any ranged load unrecorded
 * (or recorded at more than one load) is not comparable at all — its unknown
 * is kept, never filled from a bound, the midpoint or another run.
 */
function rangedLoadContext(
  members: SessionReconstruction['sections'][number]['blocks'][number]['exercises'],
): { readonly key: string; readonly label: string; readonly known: boolean } {
  const ranged = members.filter((member) => carriesRange(member.exercise))
  if (ranged.length === 0) return { key: '', label: '', known: true }

  const loads = ranged.map((member) => ({ id: member.exercise.exercise_id, load: recordedLoad(member) }))
  const known = loads.flatMap(({ id, load }) => (load.kind === 'known' ? [{ id, load }] : []))
  if (known.length !== loads.length) return { key: '', label: '', known: false }

  return {
    key: `@${known.map(({ id, load }) => `${id}=${load.value}${load.unit}`).join(',')}`,
    label: known.map(({ id, load }) => ` · ${exerciseName(id)} ${recordedLoadText(load)}`).join(''),
    known: true,
  }
}

/**
 * Whether a block performed the work its prescription named.
 *
 * A favorite is restored byte-for-byte, so two runs of one start from the same
 * prescriptions — and the two things that can part them mid-run both say so in
 * the rows the reconstruction carries:
 *
 *   * a **swap** (EXE-04) leaves the slot's lineage as `replaced` on the row
 *     that went and `substituted` on the row that came, so a block holding
 *     either performed movements the snapshot does not name;
 *   * a **skip** leaves `execution_status = 'skipped'`, which is less work
 *     against the same clock.
 *
 * Either way the block's score measures something the other runs did not do, so
 * it is not a record and not a comparison. Read off the prescriptions rather
 * than off the block, because `block_results` says how the clock ended and
 * nothing about what was under it.
 */
function sameWorkAsPrescribed(exercises: readonly WorkoutExerciseRow[]): boolean {
  return exercises.every(
    (exercise) =>
      prescriptionLineage(exercise) === 'prescribed' &&
      exercise.execution_status !== 'skipped',
  )
}

/**
 * The heaviest working set of a prescription, or null when none was logged
 * with a weight.
 *
 * Null rather than zero, throughout: a bodyweight movement logs no weight and
 * a set logged at zero is a real observation of an unloaded bar (DATA_MODEL
 * §8). Only the first is absent.
 */
function topSet(
  setLogs: readonly ExerciseSetLogRow[],
): { weight: number; unit: WeightUnit } | null {
  let best: { weight: number; unit: WeightUnit } | null = null

  for (const log of setLogs) {
    if (log.is_warmup_set) continue
    if (log.weight === null) continue

    if (best === null) {
      best = { weight: log.weight, unit: log.weight_unit }
      continue
    }

    // Compared in the unit already held, because two sets of one session can
    // have been logged in different units and the numbers are not comparable.
    const converted: number = convertWeight(log.weight, log.weight_unit, best.unit)
    if (converted > best.weight) best = { weight: converted, unit: best.unit }
  }

  return best
}

// ─────────────────────────────────────────────────────────────────────────────
// Across runs
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The bests across every run, one per timed position.
 *
 * Walked oldest first and replaced only on a strict improvement, so the run
 * that *set* the best is the one credited with it and equalling it does not
 * quietly move the date.
 *
 * Every candidate is a reading `runMeasures` admitted, which is the acceptance
 * criterion doing its work upstream of here: a cap-stopped clock, a block whose
 * work changed, and anything read off a reconstruction other than
 * `session_as_performed` never reach this loop, so there is no second place
 * where an inferred or incomparable result could become a record.
 */
export function personalBests(
  runs: readonly FavoriteRun[],
  options: ProgressionOptions = {},
): readonly PersonalBest[] {
  const ordered = oldestFirst(runs)
  const lastRun = ordered.at(-1)
  const bests = new Map<string, PersonalBest>()
  const reference = referenceWork(ordered, options.composition)

  for (const run of ordered) {
    const day = formatDay(run.performed.session.date)

    for (const reading of runReadings(run.performed)) {
      const { measure } = reading
      if (measure.kind === 'weight') continue
      // V4 TASK-018: a best is only ever over the same work — the work about
      // to be performed, when there is a composition in hand — and never over
      // a ranged score whose load was not recorded.
      if (!reading.comparable || reading.position === null) continue
      if (reference.get(reading.position) !== reading.work) continue

      const held = bests.get(measure.key)

      if (held === undefined) {
        bests.set(measure.key, {
          key: measure.key,
          kind: measure.kind,
          label: measure.label,
          display: measure.display,
          value: measure.value,
          setOn: day,
          sessionId: run.sessionId,
          workoutTitle: run.performed.session.title,
          runCount: 1,
          fromLastRun: run === lastRun,
        })
        continue
      }

      // Strictly: equalling a best leaves it where it was set.
      const improved =
        measure.kind === 'time' ? measure.value < held.value : measure.value > held.value

      bests.set(measure.key, {
        ...held,
        display: improved ? measure.display : held.display,
        value: improved ? measure.value : held.value,
        // The source moves with the number or not at all: a record still
        // pointing at the run that set it is the only checkable kind.
        setOn: improved ? day : held.setOn,
        sessionId: improved ? run.sessionId : held.sessionId,
        workoutTitle: improved ? run.performed.session.title : held.workoutTitle,
        runCount: held.runCount + 1,
        fromLastRun: improved ? run === lastRun : held.fromLastRun,
      })
    }
  }

  return [...bests.values()]
}

/** What a progression is read against. */
export interface ProgressionOptions {
  /**
   * V4 TASK-018: the composition about to be performed (Review's, swaps and
   * regenerated sections included). Bests are drawn only for blocks whose
   * work it repeats exactly. Without one, each position is read against the
   * newest run's work there.
   */
  readonly composition?: SessionAcceptance | null
}

/**
 * The work each scored position is compared under: the composition's block
 * at that position, or else the newest run that scored there.
 */
function referenceWork(
  ordered: readonly FavoriteRun[],
  composition: SessionAcceptance | null | undefined,
): ReadonlyMap<string, string> {
  const reference = new Map<string, string>()
  if (composition !== null && composition !== undefined) {
    composition.workout.sections.forEach((section, sectionIndex) => {
      section.blocks.forEach((block, blockIndex) => {
        reference.set(`${sectionIndex}.${blockIndex}`, blockWork(block, block.exercises))
      })
    })
    return reference
  }
  for (const run of [...ordered].reverse()) {
    for (const reading of runReadings(run.performed)) {
      if (reading.position !== null && !reference.has(reading.position)) {
        reference.set(reading.position, reading.work)
      }
    }
  }
  return reference
}

/**
 * What was lifted last time, per movement.
 *
 * The most recent completion only, which is what favorites-v2's query says and
 * what the display means: "last time" is one session, not the best of several.
 * A movement absent from it is absent here rather than filled in from further
 * back, because a weight attributed to the wrong session is worse than none.
 */
export function lastWeights(runs: readonly FavoriteRun[]): readonly LastWeight[] {
  const last = oldestFirst(runs).at(-1)
  if (last === undefined) return []

  const day = formatDay(last.performed.session.date)

  return runMeasures(last.performed)
    .filter((measure) => measure.kind === 'weight')
    .map((measure) => ({
      key: measure.key,
      label: measure.label,
      display: measure.display,
      setOn: day,
    }))
}

/**
 * One line per completed run, newest first: the date, and the headline result.
 *
 * The headline is the run's timed readings, because those are what the formats
 * were scored on. A run with none says it was completed, with its measured
 * duration when one was recorded — never a top set dressed up as a score.
 *
 * Every run is listed, including the ones that set nothing: a cap-stopped
 * attempt happened, and a history that hid it to keep the records tidy would be
 * a different list from the one the user lived. What the run holds no record for
 * it simply does not claim (`holdsBest`).
 */
export function completionHistory(
  runs: readonly FavoriteRun[],
  options: ProgressionOptions = {},
): readonly CompletionEntry[] {
  const holders = new Set(personalBests(runs, options).map((best) => best.sessionId))

  return [...oldestFirst(runs)].reverse().map((run) => ({
    key: run.sessionId,
    on: formatDay(run.performed.session.date),
    headline: headlineOf(run),
    holdsBest: holders.has(run.sessionId),
  }))
}

function headlineOf(run: FavoriteRun): string {
  const scored = runMeasures(run.performed).filter((measure) => measure.kind !== 'weight')
  if (scored.length > 0) {
    return scored.map((measure) => `${measureWord(measure)} ${measure.display}`).join(' · ')
  }

  const minutes = run.performed.session.actual_duration_mins
  return minutes === null ? COMPLETED_HEADLINE : `${COMPLETED_HEADLINE} · ${minutes} min`
}

/** `FOR TIME` / `AMRAP`, read back off the key rather than re-derived. */
function measureWord(measure: RunMeasure): string {
  return measure.kind === 'time' ? 'For time' : 'AMRAP'
}

/**
 * One run against another, reading by reading.
 *
 * Only readings present in both runs produce a delta: a position that was
 * scored once and skipped the next time has no comparison to draw, and a
 * movement that was logged once has nothing to have moved against. Both are
 * dropped rather than reported as a change from nothing.
 *
 * `deload` withholds the verdict and keeps the numbers (REQ-059, per OVR-04).
 */
export function compareRuns(
  current: FavoriteRun,
  previous: FavoriteRun,
  options: { deload?: boolean } = {},
): readonly ProgressionDelta[] {
  const deload = options.deload ?? false
  const against = `vs ${formatDay(previous.performed.session.date)}`
  const earlier = new Map(runReadings(previous.performed).map((reading) => [reading.measure.key, reading]))

  const deltas: ProgressionDelta[] = []

  for (const reading of runReadings(current.performed)) {
    const { measure } = reading
    const held = earlier.get(measure.key)
    if (held === undefined) continue
    // V4 TASK-018: different work, or a ranged score at an unrecorded load, is
    // no like-for-like comparison — the readings stay, the delta does not.
    if (!reading.comparable || !held.comparable || reading.work !== held.work) continue
    const before = held.measure

    const { direction, change } = changeBetween(measure, before)

    deltas.push({
      key: measure.key,
      kind: measure.kind,
      label: measure.label,
      current: measure.display,
      previous: before.display,
      direction: deload ? 'unjudged' : direction,
      change,
      against,
    })
  }

  return deltas
}

/**
 * The change between two readings of the same thing, in words.
 *
 * The words are the same in both framings; only `direction` is withheld on a
 * deload. "12s faster" is a measurement, and refusing to state it would be
 * hiding the history the requirement asks to keep showing.
 */
function changeBetween(
  current: RunMeasure,
  previous: RunMeasure,
): { direction: ProgressionDirection; change: string } {
  if (current.kind === 'time') {
    const saved = previous.value - current.value
    if (saved === 0) return { direction: 'level', change: SAME_TIME }
    return saved > 0
      ? { direction: 'better', change: `${gapText(saved)} faster` }
      : { direction: 'worse', change: `${gapText(-saved)} slower` }
  }

  if (current.kind === 'rounds') {
    const gained = current.value - previous.value
    if (gained === 0) return { direction: 'level', change: SAME_ROUNDS }
    const rounds = Math.abs(gained)
    const noun = rounds === 1 ? 'round' : 'rounds'
    return gained > 0
      ? { direction: 'better', change: `${rounds} ${noun} more` }
      : { direction: 'worse', change: `${rounds} ${noun} fewer` }
  }

  // Weight. The earlier reading is converted into the later one's unit, because
  // the unit a set was logged in is a fact about that set (DATA-01d) and the
  // number the user is looking at now is this run's.
  const unit = current.unit ?? 'kg'
  const before = convertWeight(previous.value, previous.unit ?? unit, unit)
  const moved = current.value - before

  // Below a tenth is a unit conversion's rounding, not a heavier set.
  if (Math.abs(moved) < WEIGHT_EPSILON) return { direction: 'level', change: SAME_WEIGHT }

  return moved > 0
    ? { direction: 'better', change: `${weightText(moved, unit)} heavier` }
    : { direction: 'worse', change: `${weightText(-moved, unit)} lighter` }
}

/** Smaller than this is conversion noise rather than load. */
const WEIGHT_EPSILON = 0.1

// ─────────────────────────────────────────────────────────────────────────────
// The surface
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Everything the repeat surface says, from the runs and the framing.
 *
 * The last two runs are what the comparison is drawn between, because that is
 * the thread a person is standing in when they re-run something: what happened
 * last time, and what happened the time before. The bests are drawn over every
 * run, because a best is not a recent fact.
 */
export function favoriteProgression(
  runs: readonly FavoriteRun[],
  options: { deload?: boolean } & ProgressionOptions = {},
): FavoriteProgression {
  const deload = options.deload ?? false
  const framing: ProgressionFraming = deload ? 'deload' : 'competitive'
  const ordered = oldestFirst(runs)
  const last = ordered.at(-1) ?? null
  const before = ordered.at(-2) ?? null

  const deltas =
    last === null || before === null ? [] : compareRuns(last, before, { deload })

  return {
    runCount: ordered.length,
    framing,
    lastRunOn: last === null ? null : formatDay(last.performed.session.date),
    lastRunHeadline: last === null ? null : headlineOf(last),
    bests: personalBests(ordered, options),
    lastWeights: lastWeights(ordered),
    history: completionHistory(ordered, options),
    deltas,
    bestsLabel: deload ? BESTS_LABEL_DELOAD : BESTS_LABEL_COMPETITIVE,
    comparisonLabel:
      deltas.length === 0
        ? null
        : deload
          ? COMPARISON_LABEL_DELOAD
          : COMPARISON_LABEL_COMPETITIVE,
    note: noteFor(ordered.length, deload, deltas.length),
  }
}

/**
 * The sentence the surface owes the user, in precedence order.
 *
 * The deload sentence wins: it is the reason the rest of the surface reads the
 * way it does, and a first attempt during a deload is still a deload.
 */
function noteFor(runCount: number, deload: boolean, deltaCount: number): string | null {
  if (deload) return DELOAD_NOTE
  if (runCount === 0) return NO_RUNS_NOTE
  if (deltaCount === 0 && runCount === 1) return FIRST_ATTEMPT_NOTE
  return null
}

/**
 * Whether a deload is in force for the workout about to be performed.
 *
 * OVR-04 owns the durable `workout_sessions.is_deload` tag, but a restored
 * favorite has no new session row yet — Review's Start is what writes one. So
 * the two facts the acceptance payload already carries are read instead: the
 * goal the workout was composed for, and the adjustment that moved it. Both
 * are stated by generation and neither is inferred from a screen.
 */
export function deloadInEffect(
  acceptance: Pick<SessionAcceptance, 'goal_preset' | 'adjustment_reason'>,
): boolean {
  if (acceptance.goal_preset === 'active_recovery') return true
  return /deload/i.test(acceptance.adjustment_reason ?? '')
}

// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

/** Oldest first, by the attempt's own stamp. The input's order is not trusted. */
function oldestFirst(runs: readonly FavoriteRun[]): readonly FavoriteRun[] {
  return [...runs].sort((left, right) => left.completedAt.localeCompare(right.completedAt))
}

/** `8 rounds + 4 reps`, and `1 round` rather than `1 rounds`. */
function roundsText(rounds: number, partialReps: number | null): string {
  const base = `${rounds} ${rounds === 1 ? 'round' : 'rounds'}`
  if (partialReps === null || partialReps === 0) return base
  return `${base} + ${partialReps} ${partialReps === 1 ? 'rep' : 'reps'}`
}

/** `60 kg`, `62.5 kg` — trailing zeros dropped, never a rounded-away half. */
function weightText(weight: number, unit: WeightUnit): string {
  return `${trim(weight)} ${unit}`
}

/** `12s`, `1m 05s`, `2m` — a gap, not a clock reading. */
function gapText(seconds: number): string {
  const whole = Math.round(seconds)
  if (whole < SECONDS_PER_MINUTE) return `${whole}s`

  const minutes = Math.floor(whole / SECONDS_PER_MINUTE)
  const remainder = whole % SECONDS_PER_MINUTE
  return remainder === 0
    ? `${minutes}m`
    : `${minutes}m ${String(remainder).padStart(2, '0')}s`
}

const SECONDS_PER_MINUTE = 60

/** At most one decimal, and no `.0` — the same reading `session-detail` gives. */
function trim(value: number): string {
  return String(Math.round(value * 10) / 10)
}
