/**
 * EXE-01's doubles: a session snapshot a test can shape, and the two clients
 * the shell talks to.
 *
 * The snapshot builder is deliberately terse at the call site —
 * `snapshotFixture({ sections: [{ title: 'Warm-up', blocks: [...] }] })` — so
 * a test about navigation reads as a test about navigation rather than as
 * thirty columns of prescription. Every row it produces is a real row: the
 * shapes come from `schemas.ts`, so a snapshot that would not parse against
 * the contract cannot be built here either.
 */
import type {
  AnchorEvidenceRow,
  BlockResultRow,
  ConditioningHistoryRow,
  Prescription,
  ExerciseDefinitionRow,
  ExerciseSetLogRow,
  LoadAnchorRow,
  TrainingContextRow,
  ReconstructionKind,
  SessionReconstruction,
  SavedWorkoutAttemptRow,
  SavedWorkoutRow,
  SessionSnapshot,
  WorkoutBlockRow,
  WorkoutExerciseRow,
  WorkoutSectionRow,
  WorkoutSessionRow,
} from '../state/schemas'
import type { AnchorsClient } from '../data/anchors'
import type { TrainingContextsClient } from '../data/training-contexts'
import type { CandidatesClient, SectionCandidates } from '../data/candidates'
import type { Enums } from '../data/database.types'
import type { BlockCompletion } from '../state/block-completion'
import { createError, ErrorCode, err, ok, type Result } from '../state/errors'
import type { ConditioningClient } from '../data/conditioning'
import type { FavoritesClient } from '../data/favorites'
import type { ExercisesClient } from '../data/exercises'
import { HISTORY_PAGE_SIZE, type HistoryClient } from '../data/history'
import { CONTRACT_VERSION } from '../state/schemas'
import { setLogInsert, type SetLogEntry } from '../state/set-logging'
import {
  sameSetMutation,
  type SetObservationAck,
  type SetObservationMutation,
} from '../state/set-observation-mutation'
import type { BlockResultsClient, SetLogsClient, WorkoutClients } from '../data/workout'
import type { SessionsClient, SwapResult } from '../data/sessions'
import { makeSessionAcceptance } from './factories'
import { FIXTURE_USER_ID } from './user-data-double'

const ZERO_UUID = '00000000-0000-4000-8000-000000000000'

/** A uuid-shaped id that is readable in a failure message. */
export function fixtureId(prefix: string, index: number): string {
  return `${prefix}${String(index).padStart(7, '0')}-0000-4000-8000-000000000000`
}

export const FIXTURE_SESSION_ID = fixtureId('5', 1)
export const FIXTURE_STARTED_AT = '2026-09-24T09:00:00+00:00'

/**
 * One prescription in a block. A status on its own is the common case — a test
 * about navigation cares only whether the movement is done — and the long form
 * is for EXE-02's tests, which are about the prescription's own columns and the
 * sets already logged against it.
 */
export interface ExerciseFixture {
  status?: Enums<'execution_status'>
  /** Columns to override on `workout_exercises`: the structured target. */
  prescription?: Partial<WorkoutExerciseRow>
  /** Sets the snapshot already carries — what a resumed session shows. */
  setLogs?: Partial<ExerciseSetLogRow>[]
}

export interface BlockFixture {
  structureType?: Enums<'structure_type'>
  rounds?: number | null
  timerSeconds?: number | null
  timerType?: Enums<'timer_contract'>
  repScheme?: Enums<'rep_scheme'>
  roundRestSeconds?: number | null
  /** One entry per prescription: its status, or the whole thing. */
  exercises?: (Enums<'execution_status'> | ExerciseFixture)[]
  /**
   * The `block_results` row this block was scored with (SES-01b). Only a
   * reconstruction carries one — `session_snapshot` answers the structure and
   * the logs, not the score — so `snapshotFixture` ignores it and
   * `reconstructionFixture` reads it. Absent means the block was never scored,
   * which is a different fact from scored with nothing in it.
   */
  result?: Partial<BlockResultRow>
}

export interface SectionFixture {
  title?: string
  sectionType?: Enums<'section_type'>
  blocks?: BlockFixture[]
}

export interface SnapshotFixture {
  sessionId?: string
  userId?: string
  title?: string
  state?: SessionSnapshot['state']
  startedAt?: string | null
  sections?: SectionFixture[]
  /**
   * Columns to override on `workout_sessions` — the debrief's `mood` and
   * `session_notes`, a `completed_at`, a measured duration. The long way round
   * for a test that is about the row rather than about the structure.
   */
  session?: Partial<WorkoutSessionRow>
}

function sessionRow(fixture: SnapshotFixture): WorkoutSessionRow {
  const startedAt = fixture.startedAt === undefined ? FIXTURE_STARTED_AT : fixture.startedAt

  return {
    id: fixture.sessionId ?? FIXTURE_SESSION_ID,
    user_id: fixture.userId ?? FIXTURE_USER_ID,
    location_id: null,
    created_at: '2026-09-24T08:59:00+00:00',
    updated_at: '2026-09-24T08:59:00+00:00',
    date: '2026-09-24',
    title: fixture.title ?? 'Full body',
    overview: null,
    session_focus: 'full_body',
    goal_preset: 'balanced',
    requested_duration_mins: 45,
    effective_duration_target_mins: 45,
    computed_duration_mins: null,
    actual_duration_mins: null,
    requested_intensity: 6,
    effective_intensity: 6,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: 'v4',
    contract_version: '4.1.0',
    started_at: startedAt,
    completed_at: null,
    abandoned_at: null,
    mood: null,
    session_notes: null,
    counts_for_streak: true,
    ...fixture.session,
  }
}

function blockRow(id: string, sectionId: string, index: number, fixture: BlockFixture): WorkoutBlockRow {
  return {
    id,
    section_id: sectionId,
    created_at: '2026-09-24T08:59:00+00:00',
    order_index: index,
    structure_type: fixture.structureType ?? 'standard',
    rounds: fixture.rounds ?? null,
    timer_type: fixture.timerType ?? 'none',
    timer_seconds: fixture.timerSeconds ?? null,
    round_rest_seconds: fixture.roundRestSeconds ?? null,
    rep_scheme: fixture.repScheme ?? 'fixed',
    block_notes: null,
  }
}

/** A `set_logs` row for a prescription, with only what a test states set. */
function setLogRow(
  exerciseId: string,
  index: number,
  overrides: Partial<ExerciseSetLogRow>,
): ExerciseSetLogRow {
  return {
    id: fixtureId('a', index),
    workout_exercise_id: exerciseId,
    prescription_revision_status: 'active',
    set_number: index,
    actual_reps: null,
    actual_duration_seconds: null,
    actual_distance: null,
    actual_distance_unit: null,
    weight: null,
    weight_unit: 'kg',
    rpe: null,
    is_warmup_set: false,
    created_at: '2026-09-24T09:10:00+00:00',
    effort: null,
    mutation_revision: 0,
    last_mutation_id: null,
    ...overrides,
  }
}

function exerciseRow(
  id: string,
  blockId: string,
  index: number,
  status: Enums<'execution_status'>,
  overrides: Partial<WorkoutExerciseRow> = {},
): WorkoutExerciseRow {
  return {
    id,
    block_id: blockId,
    exercise_id: 'back-squat',
    order_index: index,
    modality: 'reps',
    sets: 3,
    target_kind: 'fixed',
    target_value: 8,
    target_min: null,
    target_max: null,
    target_sequence: null,
    per_side: false,
    distance_unit: null,
    rest_seconds: 90,
    tempo: null,
    load_type: null,
    load_value: null,
    equipment_used: 'barbell',
    is_interval_exercise: false,
    slot_id: ZERO_UUID,
    replaces_id: null,
    origin: 'generated',
    created_at: '2026-09-24T08:59:00+00:00',
    superseded_at: null,
    revision_status: 'active',
    execution_status: status,
    exercise_notes: null,
    ...overrides,
  }
}

/** A session snapshot with exactly the structure a test needs and no more. */
export function snapshotFixture(fixture: SnapshotFixture = {}): SessionSnapshot {
  const session = sessionRow(fixture)
  const sections = fixture.sections ?? [
    { title: 'Warm-up' },
    { title: 'Primary lift', sectionType: 'primary_lift' },
  ]

  let blockCounter = 0
  let exerciseCounter = 0

  return {
    session,
    state: fixture.state ?? 'active',
    sections: sections.map((sectionFixture, sectionIndex) => {
      const sectionId = fixtureId('6', sectionIndex + 1)
      const sectionRow: WorkoutSectionRow = {
        id: sectionId,
        session_id: session.id,
        created_at: '2026-09-24T08:59:00+00:00',
        updated_at: '2026-09-24T08:59:00+00:00',
        section_type: sectionFixture.sectionType ?? 'warmup',
        order_index: sectionIndex,
        section_title: sectionFixture.title ?? `Section ${sectionIndex + 1}`,
        section_notes: null,
      }

      const blocks = sectionFixture.blocks ?? [{}]

      return {
        section: sectionRow,
        blocks: blocks.map((block, blockIndex) => {
          blockCounter += 1
          const blockId = fixtureId('7', blockCounter)
          const members = block.exercises ?? ['not_started']

          return {
            block: blockRow(blockId, sectionId, blockIndex, block),
            exercises: members.map((member, index) => {
              exerciseCounter += 1
              const entry: ExerciseFixture =
                typeof member === 'string' ? { status: member } : member
              const exerciseId = fixtureId('8', exerciseCounter)

              return {
                exercise: exerciseRow(
                  exerciseId,
                  blockId,
                  index,
                  entry.status ?? 'not_started',
                  entry.prescription ?? {},
                ),
                set_logs: (entry.setLogs ?? []).map((log, logIndex) =>
                  setLogRow(exerciseId, logIndex + 1, log),
                ),
              }
            }),
          }
        }),
      }
    }),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reconstructions — SES-01b
// ─────────────────────────────────────────────────────────────────────────────

export interface ReconstructionFixture extends SnapshotFixture {
  /** Which of the three questions this answers. `performed` by default. */
  reconstruction?: ReconstructionKind
  /**
   * The instant it resolves at. `started_at` by default, because that is what
   * `intended_at_start` and `performed` resolve against; pass `null` for the
   * never-started session, where the null is the reason a list is empty.
   */
  asOf?: string | null
}

/**
 * What `session_as_performed` and its two siblings answer, built from the same
 * fixture `snapshotFixture` takes.
 *
 * One builder over two shapes rather than a second transcription of twenty-six
 * columns: a reconstruction *is* a snapshot plus the question it answers, the
 * instant it resolves at, and each block's score. Every row it produces is a
 * real row — the shapes come from `schemas.ts` — so a payload this builds is
 * one `sessionReconstructionSchema` would parse.
 */
export function reconstructionFixture(
  fixture: ReconstructionFixture = {},
): SessionReconstruction {
  const snapshot = snapshotFixture(fixture)

  return {
    reconstruction: fixture.reconstruction ?? 'performed',
    as_of: fixture.asOf === undefined ? snapshot.session.started_at : fixture.asOf,
    session: snapshot.session,
    state: snapshot.state,
    sections: snapshot.sections.map((section, sectionIndex) => ({
      section: section.section,
      blocks: section.blocks.map((block, blockIndex) => ({
        block: block.block,
        block_result: resultRow(
          block.block.id,
          fixture.sections?.[sectionIndex]?.blocks?.[blockIndex]?.result,
        ),
        // No movement result: the MIG-B column a fixture has not stated is
        // nothing recorded, as the schema reads an absent key.
        exercises: block.exercises.map((entry) => ({ ...entry, movement_result: null })),
      })),
    })),
  }
}

/** A `block_results` row, or null for a block that was never scored. */
function resultRow(
  blockId: string,
  overrides: Partial<BlockResultRow> | undefined,
): BlockResultRow | null {
  if (overrides === undefined) return null

  return {
    id: fixtureId('b', 1),
    block_id: blockId,
    elapsed_seconds: null,
    completed_under_cap: null,
    rounds_completed: null,
    partial_round_reps: null,
    minutes_completed: null,
    highest_rung: null,
    perceived_effort: null,
    notes: null,
    created_at: '2026-09-24T09:30:00+00:00',
    effort: null,
    ...overrides,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Favorites — FAV-01
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A `saved_workouts` row whose snapshot really is restorable.
 *
 * The snapshot is a `SessionAcceptance` with its `date` dropped, which is what
 * `workoutSnapshotSchema` is — so a favorite from here restores through the
 * same parse the app performs rather than through a shape only the test knows.
 * The version is this build's, because that is the only one this build reads;
 * a test about the older-contract message overrides it, and that override is
 * the whole of what makes the message appear.
 */
export function savedWorkoutFixture(
  overrides: Partial<SavedWorkoutRow> = {},
): SavedWorkoutRow {
  const { date: omittedDate, ...snapshot } = makeSessionAcceptance()
  void omittedDate

  return {
    id: fixtureId('7', 1),
    user_id: FIXTURE_USER_ID,
    original_session_id: FIXTURE_SESSION_ID,
    workout_snapshot: snapshot,
    snapshot_contract_version: CONTRACT_VERSION,
    title: 'Lower-body strength',
    session_focus: 'lower_body',
    intensity: 7,
    duration_mins: 45,
    times_completed: 2,
    last_completed_at: '2026-09-22T10:00:00+00:00',
    created_at: '2026-09-20T10:00:00+00:00',
    updated_at: '2026-09-22T10:00:00+00:00',
    ...overrides,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Clients
// ─────────────────────────────────────────────────────────────────────────────

export interface WorkoutDoubleOptions {
  /** What `resume` answers. `null` is "nobody is mid-workout". */
  session?: SessionSnapshot | null
  /** Override any client method — a failing abandon, a slow complete. */
  sessions?: Partial<SessionsClient>
  blockResults?: Partial<BlockResultsClient>
  /**
   * HIST-01's session page. Empty by default since OVR-04, which reads it on
   * the Generate screen: a user with no past sessions has no trend to be warned
   * about, so a test about the generation form does not have to wire a history
   * to see the form. `historyRows` is how a test that *is* about a trend
   * says what the page holds.
   */
  history?: Partial<HistoryClient>
  /** HIST-01's rows, newest first, as `history.page` answers them. */
  historyRows?: readonly WorkoutSessionRow[]
  setLogs?: Partial<SetLogsClient>
  exercises?: Partial<ExercisesClient>
  /**
   * OVR-03's conditioning read. Empty by default, which is the honest default:
   * a user with no prior conditioning has no like-for-like comparison to be
   * shown, so a test that is not about one does not have to wire it.
   */
  conditioning?: Partial<ConditioningClient>
  /** Prior scored conditioning blocks, newest first, as the RPC answers them. */
  conditioningHistory?: readonly ConditioningHistoryRow[]
  /**
   * EXE-06's swap candidates. Unwired by default: a test that is not about a
   * mid-workout swap never opens the panel, and a double that answered a list
   * anyway would make "the candidate read happened" unassertable.
   */
  candidates?: Partial<CandidatesClient>
  /** What `candidates.retrieve` answers, as GEN-02a's retrieval would. */
  candidateSets?: readonly SectionCandidates[]
  /**
   * What the catalog answers, by slug (EXE-05). A slug that is not here answers
   * `null` — the library has no definition for it — rather than throwing, so a
   * test that is not about the coaching panel does not have to wire one.
   */
  definitions?: Readonly<Record<string, ExerciseDefinitionRow>>
  /**
   * OVR-01a's anchor reads, used by OVR-01c's Review suggestions and OVR-04's
   * deload triggers. Both are empty by default: a user with no logged working
   * sets has neither an anchor nor evidence of a stall.
   */
  anchors?: Partial<AnchorsClient>
  anchorRows?: readonly LoadAnchorRow[]
  anchorEvidence?: readonly AnchorEvidenceRow[]
  /**
   * V4 TASK-014: the athlete's stored prepared movement records, as Review
   * reads them. Empty by default: a user with no confirmed working sets has
   * none, and every row shows its composed prescription.
   */
  contextRows?: readonly TrainingContextRow[]
  /** Overrides for that read, for the tests about its loading and failure. */
  trainingContexts?: Partial<TrainingContextsClient>
  /** FAV-01's favorites the user already keeps, newest first. */
  favorites?: readonly SavedWorkoutRow[]
  /** FAV-02: attempts already made at those favorites, completed or not. */
  favoriteAttempts?: readonly SavedWorkoutAttemptRow[]
  /** Overrides for the favorites client, for the tests about its failures. */
  favoritesClient?: Partial<FavoritesClient>
}

export interface WorkoutDouble {
  clients: WorkoutClients
  /** Every `block_results` write the shell made, in order. */
  recorded(): BlockCompletion[]
  /** Every `exercise_set_logs` write the shell made, in order. */
  loggedSets(): SetLogEntry[]
  /** Every correction written over a stored set, in order (REQ-013). */
  correctedSets(): SetLogEntry[]
  /** Every stored set cleared, in order (REQ-013). */
  clearedSets(): SetLogEntry[]
  /** Session ids passed to `abandon` and `complete`. */
  abandoned(): string[]
  completed(): { sessionId: string; minutes?: number }[]
  /** Every `exercise_notes` write the panel made, in order (EXE-05). */
  savedNotes(): { exerciseId: string; notes: string | null }[]
  /** Every swap the shell asked for, in order (EXE-06). */
  swaps(): { workoutExerciseId: string; prescription: Prescription }[]
  /**
   * The session as the double now holds it — what a reload would read back.
   * Maintained by the double's own `swap`, not by the code under test, so a
   * test that asserts the shell agrees with it is asserting something.
   */
  stored(): SessionSnapshot | null
  /** The favorites the double now holds, newest first (FAV-01). */
  favorites(): SavedWorkoutRow[]
  /** Every attempt at a favorite, as the rows themselves (FAV-02). */
  attempts(): SavedWorkoutAttemptRow[]
}

/**
 * A library definition, as `exercise_definitions` holds one. Cues and a
 * regression by default, because that is the case the coaching panel is for;
 * a test about the empty one overrides them.
 */
export function definitionFixture(
  overrides: Partial<ExerciseDefinitionRow> = {},
): ExerciseDefinitionRow {
  return {
    id: 'back-squat',
    name: 'Back squat',
    coaching_cues: ['Brace before you descend', 'Knees track over the toes'],
    regression: 'Goblet squat',
    progression: 'Pause squat',
    ...overrides,
  }
}

function blockResultRow(completion: BlockCompletion): BlockResultRow {
  return {
    id: fixtureId('9', 1),
    block_id: completion.blockId,
    elapsed_seconds: completion.outcome.elapsedSeconds ?? null,
    completed_under_cap: completion.outcome.completedUnderCap ?? null,
    rounds_completed: completion.outcome.roundsCompleted ?? null,
    partial_round_reps: completion.outcome.partialRoundReps ?? null,
    minutes_completed: completion.outcome.minutesCompleted ?? null,
    highest_rung: completion.outcome.highestRung ?? null,
    perceived_effort: completion.perceivedEffort ?? null,
    notes: completion.outcome.notes ?? null,
    created_at: '2026-09-24T09:30:00+00:00',
    effort: completion.outcome.effort ?? null,
  }
}

/**
 * The row the database would have stored, built from the same pure mapping the
 * real client uses — so a test that asserts what came back is asserting the
 * insert rather than a second, hand-written idea of it.
 */
function storedSetLog(entry: SetLogEntry): ExerciseSetLogRow {
  const insert = setLogInsert(entry)

  return {
    ...insert,
    prescription_revision_status: 'active',
    actual_reps: insert.actual_reps ?? null,
    actual_duration_seconds: insert.actual_duration_seconds ?? null,
    actual_distance: insert.actual_distance ?? null,
    actual_distance_unit: insert.actual_distance_unit ?? null,
    weight: insert.weight ?? null,
    rpe: insert.rpe ?? null,
    is_warmup_set: insert.is_warmup_set ?? false,
    created_at: '2026-09-24T09:20:00+00:00',
    // An omitted column has no default, so the database stores NULL.
    effort: insert.effort ?? null,
    mutation_revision: insert.mutation_revision ?? 0,
    last_mutation_id: insert.last_mutation_id ?? null,
  }
}

/** Translate a canonical RPC request for the existing call-observation seam. */
function mutationEntry(
  mutation: SetObservationMutation,
  prescription: WorkoutExerciseRow | undefined,
  current?: ExerciseSetLogRow,
): SetLogEntry {
  const values = mutation.values
  return {
    id: mutation.observation_id,
    exerciseId: mutation.exercise_id,
    blockId: prescription?.block_id ?? ZERO_UUID,
    distanceUnit: values.actual_distance_unit === undefined ? (prescription?.distance_unit ?? null) : values.actual_distance_unit,
    weightUnit: values.weight_unit ?? current?.weight_unit ?? 'kg',
    performed: {
      setNumber: mutation.set_number,
      ...(typeof values.actual_reps === 'number' ? { reps: values.actual_reps } : {}),
      ...(typeof values.actual_duration_seconds === 'number'
        ? { durationSeconds: values.actual_duration_seconds } : {}),
      ...(typeof values.actual_distance === 'number' ? { distance: values.actual_distance } : {}),
      ...(typeof values.weight === 'number' ? { weight: values.weight } : {}),
      ...(values.effort === undefined || (values.effort === null && mutation.operation === 'insert')
        ? {} : { effort: values.effort }),
      ...(typeof values.rpe === 'number' ? { rpe: values.rpe } : {}),
      ...(values.is_warmup_set === true || current?.is_warmup_set === true ? { isWarmup: true } : {}),
    },
  }
}

/** The shell's clients, recording what they were asked to do. */
export function createWorkoutDouble(options: WorkoutDoubleOptions = {}): WorkoutDouble {
  const recorded: BlockCompletion[] = []
  const loggedSets: SetLogEntry[] = []
  const correctedSets: SetLogEntry[] = []
  const clearedSets: SetLogEntry[] = []
  const abandoned: string[] = []
  const completed: { sessionId: string; minutes?: number }[] = []
  const savedNotes: { exerciseId: string; notes: string | null }[] = []
  const swaps: { workoutExerciseId: string; prescription: Prescription }[] = []
  const session = options.session === undefined ? snapshotFixture() : options.session

  /**
   * The rows as the double holds them, which `swap` revises the way
   * `swap_session_exercise` does: supersede in place, append a revision in the
   * same `slot_id` with `replaces_id` set, and leave the outgoing row's set
   * logs and `execution_status` exactly as they were.
   */
  let stored = session
  let revisions = 0
  const observations = new Map(
    (session?.sections ?? []).flatMap((section) => section.blocks)
      .flatMap((block) => block.exercises)
      .flatMap((exercise) => exercise.set_logs.map((row) => [row.id, row] as const)),
  )
  const mutationReceipts = new Map<string, SetObservationAck>()
  const observationHeads = new Map<string, SetObservationAck['head']>()

  const unsupported = <T>(name: string): Promise<Result<T>> => {
    throw new Error(`The workout double was asked for ${name}, which no test wired`)
  }

  /**
   * One slot revised in the stored rows, exactly as `swap_session_exercise`
   * does it. Shared by `swap` and `swapBlock` for the reason the migration
   * shares it: a unit swap is that mechanism applied to every member of one
   * block, and a double whose two paths could disagree would prove nothing
   * about the one that does not.
   */
  const revise = (
    workoutExerciseId: string,
    prescription: Prescription,
  ): Result<SwapResult> => {
      const outgoing = prescriptionIn(stored, workoutExerciseId)
      if (outgoing === undefined || outgoing.revision_status !== 'active') {
        // What the function answers for a row that is not there, or is already
        // superseded: `not_found` and `invalid_transition` both surface as a
        // refusal rather than as a second revision of the same predecessor.
        return err(
          createError(ErrorCode.PERSISTENCE_NOT_FOUND, {
            details: { table: 'workout_exercises', exerciseId: workoutExerciseId },
          }),
        )
      }

      revisions += 1
      const superseded: WorkoutExerciseRow = {
        ...outgoing,
        revision_status: 'superseded',
        superseded_at: '2026-09-24T09:15:00+00:00',
      }
      const replacement: WorkoutExerciseRow = {
        ...outgoing,
        id: fixtureId('c', revisions),
        exercise_id: prescription.exercise_id,
        equipment_used: prescription.equipment,
        modality: prescription.modality,
        sets: prescription.sets,
        target_kind: prescription.target_kind,
        target_value: prescription.target_value,
        target_min: prescription.target_min,
        target_max: prescription.target_max,
        target_sequence: prescription.target_sequence,
        per_side: prescription.per_side,
        distance_unit: prescription.distance_unit,
        rest_seconds: prescription.rest_seconds,
        tempo: prescription.tempo,
        load_type: prescription.load_type,
        load_value: prescription.load_value,
        is_interval_exercise: prescription.is_interval_exercise,
        slot_id: outgoing.slot_id,
        replaces_id: outgoing.id,
        origin: 'revised',
        created_at: '2026-09-24T09:15:00+00:00',
        superseded_at: null,
        revision_status: 'active',
        // A replacement has not been performed. The row it replaced keeps
        // whatever it had, which is the whole of DATA_MODEL §7's split.
        execution_status: 'not_started',
      }

      stored = storedWith(stored, superseded, replacement)
      return ok({ exercise: replacement, superseded })
  }

  const sessions: SessionsClient = {
    accept: () => unsupported('accept'),
    start: () => unsupported('start'),
    asGenerated: () => unsupported('asGenerated'),
    asIntendedAtStart: () => unsupported('asIntendedAtStart'),
    async asPerformed(sessionId) {
      if (stored === null || stored.session.id !== sessionId) {
        return err(createError(ErrorCode.PERSISTENCE_NOT_FOUND))
      }
      return ok({
        reconstruction: 'performed' as const,
        as_of: stored.session.started_at,
        session: stored.session,
        state: stored.state,
        sections: stored.sections.map((section) => ({
          ...section,
          blocks: section.blocks.map((block) => {
            const result = recorded.find((row) => row.blockId === block.block.id)
            return {
              ...block,
              block_result: result === undefined ? null : blockResultRow(result),
              exercises: block.exercises.map((entry) => ({ ...entry, movement_result: null })),
            }
          }),
        })),
      })
    },
    async swap(workoutExerciseId, prescription) {
      swaps.push({ workoutExerciseId, prescription })
      return revise(workoutExerciseId, prescription)
    },
    async swapBlock(blockId, revisions) {
      // The slot check the function makes before writing anything: exactly the
      // block's active members, once each. Checked here for the same reason —
      // a payload that named three of four must leave the block untouched.
      const active = activeIn(stored, blockId)
      const targets = revisions.map((revision) => revision.workoutExerciseId)
      const named = new Set(targets)
      if (
        targets.length !== active.length ||
        named.size !== targets.length ||
        !active.every((row) => named.has(row.id))
      ) {
        return err(
          createError(ErrorCode.VALIDATION_CONSTRAINT, {
            details: { event: 'swap_block', blockId },
          }),
        )
      }

      const members: SwapResult[] = []
      for (const revision of revisions) {
        swaps.push({
          workoutExerciseId: revision.workoutExerciseId,
          prescription: revision.prescription,
        })
        const result = revise(revision.workoutExerciseId, revision.prescription)
        if (!result.ok) return result
        members.push(result.value)
      }

      return ok(members)
    },
    async snapshot() {
      return ok(stored ?? snapshotFixture())
    },
    async resume() {
      return ok(stored)
    },
    async abandon(sessionId) {
      abandoned.push(sessionId)
      return ok({
        session: { ...(session ?? snapshotFixture()).session, abandoned_at: '2026-09-24T09:40:00+00:00' },
        state: 'abandoned' as const,
      })
    },
    async complete(sessionId, minutes) {
      completed.push({ sessionId, minutes })
      return ok({
        session: { ...(session ?? snapshotFixture()).session, completed_at: '2026-09-24T09:40:00+00:00' },
        state: 'completed' as const,
      })
    },
    ...options.sessions,
  }

  const blockResults: BlockResultsClient = {
    async record(completion) {
      recorded.push(completion)
      return ok(blockResultRow(completion))
    },
    // TASK-031's writers are not called by any shipped path; a test that
    // reaches one without saying how it answers has wired something new.
    correct: () => unsupported('blockResults.correct'),
    recordMovements: () => unsupported('blockResults.recordMovements'),
    ...options.blockResults,
  }

  /**
   * A user with no history, unless a test says otherwise. Every screen that
   * reads HIST-01's page — Home is the first — would otherwise have to wire one
   * to render at all, and "nobody has trained yet" is the honest default for a
   * test that is about something else.
  */
  const history: HistoryClient = {
    async page(_userId, query = {}) {
      // The real read is a page: it answers one row more than it returns to
      // learn whether an older one exists, and the double honours that so a
      // paging assertion is about paging rather than about the double.
      const rows = [...(options.historyRows ?? [])]
      const offset = query.offset ?? 0
      const limit = query.limit ?? HISTORY_PAGE_SIZE

      return ok({
        sessions: rows.slice(offset, offset + limit),
        hasMore: rows.length > offset + limit,
      })
    },
    ...options.history,
  }

  const setLogs: SetLogsClient = {
    async log(entry) {
      loggedSets.push(entry)
      return ok(storedSetLog(entry))
    },
    async mutate(mutation) {
      const previous = mutationReceipts.get(mutation.mutation_id)
      if (previous !== undefined) {
        if (!sameSetMutation(previous.mutation, mutation)) {
          return err(createError(ErrorCode.PERSISTENCE_CONFLICT))
        }
        return ok({ ...previous, outcome: 'replayed',
          head: observationHeads.get(mutation.observation_id) ?? previous.head })
      }
      const current = observations.get(mutation.observation_id)
      const head = observationHeads.get(mutation.observation_id)
      const revision = head?.revision ?? current?.mutation_revision ?? 0
      if (revision !== mutation.expected_revision
        || (current !== undefined && (current.workout_exercise_id !== mutation.exercise_id
          || current.set_number !== mutation.set_number))) {
        return err(createError(ErrorCode.PERSISTENCE_CONFLICT))
      }
      const entry = mutationEntry(mutation, prescriptionIn(stored, mutation.exercise_id), current)
      let row: ExerciseSetLogRow | null = null
      if (mutation.operation === 'insert') {
        if (head !== undefined || [...observations.values()].some((candidate) =>
          candidate.id !== mutation.observation_id
          && candidate.workout_exercise_id === mutation.exercise_id
          && candidate.set_number === mutation.set_number)) {
          return err(createError(ErrorCode.PERSISTENCE_CONFLICT))
        }
        if (current !== undefined) {
          if (!Object.entries(mutation.values).every(([key, value]) =>
            (current as unknown as Record<string, unknown>)[key] === value)) {
            return err(createError(ErrorCode.PERSISTENCE_CONFLICT))
          }
          row = { ...current, mutation_revision: mutation.revision,
            last_mutation_id: mutation.mutation_id }
        } else {
          // Keep test-specific transport holds/refusals observable. A spread
          // wrapper's `log` override is deliberately dispatched through `this`.
          const result = await this.log(entry)
          if (!result.ok) return result
          row = { ...result.value, rpe: mutation.values.rpe ?? null,
            mutation_revision: mutation.revision, last_mutation_id: mutation.mutation_id }
        }
      } else if (mutation.operation === 'correct') {
        if (current === undefined) return err(createError(ErrorCode.PERSISTENCE_NOT_FOUND))
        correctedSets.push(entry)
        row = { ...storedSetLog(entry), rpe: current.rpe,
          is_warmup_set: current.is_warmup_set, created_at: current.created_at,
          mutation_revision: mutation.revision, last_mutation_id: mutation.mutation_id }
      } else {
        clearedSets.push(entry)
      }
      if (row === null) observations.delete(mutation.observation_id)
      else observations.set(mutation.observation_id, row)
      const ack: SetObservationAck = {
        outcome: 'applied', mutation,
        head: { revision: mutation.revision, mutation_id: mutation.mutation_id,
          cleared: row === null, row },
      }
      mutationReceipts.set(mutation.mutation_id, ack)
      observationHeads.set(mutation.observation_id, ack.head)
      return ok(ack)
    },
    ...options.setLogs,
  }

  const exercises: ExercisesClient = {
    async definition(exerciseId) {
      return ok(options.definitions?.[exerciseId] ?? null)
    },
    async saveNotes(workoutExerciseId, notes) {
      savedNotes.push({ exerciseId: workoutExerciseId, notes })

      const stored = prescriptionIn(session, workoutExerciseId)
      if (stored === undefined) {
        // What the real client answers when the update matched nothing: a note
        // on a prescription that is not in this session is not stored.
        return err(
          createError(ErrorCode.PERSISTENCE_WRITE_FAILED, {
            details: { table: 'workout_exercises', exerciseId: workoutExerciseId },
          }),
        )
      }

      return ok({ ...stored, exercise_notes: notes })
    },
    ...options.exercises,
  }

  const conditioning: ConditioningClient = {
    async history() {
      return ok([...(options.conditioningHistory ?? [])])
    },
    ...options.conditioning,
  }

  const anchors: AnchorsClient = {
    async list() {
      return ok([...(options.anchorRows ?? [])])
    },
    async evidence() {
      return ok([...(options.anchorEvidence ?? [])])
    },
    async recompute() {
      return ok([...(options.anchorRows ?? [])])
    },
    ...options.anchors,
  }

  const trainingContexts: TrainingContextsClient = {
    async movements() {
      return ok([...(options.contextRows ?? [])])
    },
    ...options.trainingContexts,
  }

  const candidates: CandidatesClient = {
    async retrieve() {
      return ok([...(options.candidateSets ?? [])])
    },
    ...options.candidates,
  }

  // FAV-01. The rows are held rather than answered from a fixture, so a test
  // that saves a favorite and then reads the list is asserting that the two
  // agree — and `recordCompletion` counts the attempts it has, which is what
  // the function it stands in for does.
  //
  // FAV-02 reads the same rows back: an attempt is a real
  // `saved_workout_completions` row here, so `completed_at` is the null that
  // distinguishes an abandonment from a completion rather than a boolean this
  // file invented.
  const favoriteRows: SavedWorkoutRow[] = [...(options.favorites ?? [])]
  const attempts: SavedWorkoutAttemptRow[] = [...(options.favoriteAttempts ?? [])]

  const favorites: FavoritesClient = {
    async list() {
      return ok([...favoriteRows])
    },
    async save(userId, draft) {
      const existing = favoriteRows.find(
        (row) => row.original_session_id === draft.original_session_id,
      )
      if (existing !== undefined) return ok(existing)

      const at = `2026-09-26T10:0${favoriteRows.length}:00+00:00`
      const row: SavedWorkoutRow = {
        id: fixtureId('7', favoriteRows.length + 1),
        user_id: userId,
        original_session_id: draft.original_session_id,
        workout_snapshot: draft.workout_snapshot,
        snapshot_contract_version: draft.snapshot_contract_version,
        title: draft.title,
        session_focus: draft.session_focus,
        intensity: draft.intensity,
        duration_mins: draft.duration_mins,
        // Favoriting from the summary screen counts that session as the first
        // completion (favorites-v2 §Resolved Decisions 1).
        times_completed: 1,
        last_completed_at: at,
        created_at: at,
        updated_at: at,
      }
      favoriteRows.unshift(row)
      attempts.push({
        id: fixtureId('c', attempts.length + 1),
        saved_workout_id: row.id,
        session_id: draft.original_session_id,
        started_at: at,
        completed_at: at,
      })
      return ok(row)
    },
    async attempt(savedWorkoutId, sessionId) {
      if (!attempts.some((entry) => entry.session_id === sessionId)) {
        attempts.push({
          id: fixtureId('c', attempts.length + 1),
          saved_workout_id: savedWorkoutId,
          session_id: sessionId,
          started_at: '2026-09-26T11:00:00+00:00',
          completed_at: null,
        })
      }
      return ok(undefined)
    },
    async attempts(savedWorkoutId) {
      return ok(
        attempts
          .filter((entry) => entry.saved_workout_id === savedWorkoutId)
          .sort((left, right) =>
            (right.completed_at ?? right.started_at).localeCompare(
              left.completed_at ?? left.started_at,
            ),
          ),
      )
    },
    async recordCompletion(sessionId) {
      const attempt = attempts.find((entry) => entry.session_id === sessionId)
      if (attempt === undefined) return ok({ outcome: 'not_a_favorite', favorite: null })

      attempt.completed_at = '2026-09-26T12:00:00+00:00'
      const index = favoriteRows.findIndex((row) => row.id === attempt.saved_workout_id)
      if (index === -1) return ok({ outcome: 'not_a_favorite', favorite: null })

      const updated: SavedWorkoutRow = {
        ...favoriteRows[index],
        times_completed: attempts.filter(
          (entry) =>
            entry.saved_workout_id === attempt.saved_workout_id &&
            entry.completed_at !== null,
        ).length,
        last_completed_at: '2026-09-26T12:00:00+00:00',
      }
      favoriteRows[index] = updated
      return ok({ outcome: 'recorded', favorite: updated })
    },
    async remove(savedWorkoutId) {
      const index = favoriteRows.findIndex((row) => row.id === savedWorkoutId)
      if (index !== -1) favoriteRows.splice(index, 1)
      return ok(undefined)
    },
    ...options.favoritesClient,
  }

  return {
    clients: {
      sessions,
      blockResults,
      history,
      setLogs,
      exercises,
      conditioning,
      candidates,
      anchors,
      trainingContexts,
      favorites,
    },
    favorites: () => [...favoriteRows],
    attempts: () => attempts.map((entry) => ({ ...entry })),
    recorded: () => [...recorded],
    loggedSets: () => [...loggedSets],
    correctedSets: () => [...correctedSets],
    clearedSets: () => [...clearedSets],
    abandoned: () => [...abandoned],
    completed: () => [...completed],
    savedNotes: () => [...savedNotes],
    swaps: () => [...swaps],
    stored: () => stored,
  }
}

/**
 * The session with one slot revised: the superseded row in place, its set logs
 * where they were, and the replacement appended to the same block.
 *
 * Written out rather than reusing `applySwap` — that is the function under
 * test in `swap.test.ts`, and a double that stored what the code under test
 * computed could never disagree with it.
 */
function storedWith(
  snapshot: SessionSnapshot | null,
  superseded: WorkoutExerciseRow,
  replacement: WorkoutExerciseRow,
): SessionSnapshot | null {
  if (snapshot === null) return null

  return {
    ...snapshot,
    sections: snapshot.sections.map((section) => ({
      ...section,
      blocks: section.blocks.map((block) => {
        if (!block.exercises.some((entry) => entry.exercise.id === superseded.id)) {
          return block
        }

        return {
          ...block,
          exercises: [
            ...block.exercises.map((entry) =>
              entry.exercise.id === superseded.id ? { ...entry, exercise: superseded } : entry,
            ),
            { exercise: replacement, set_logs: [] },
          ],
        }
      }),
    })),
  }
}

/** The prescription row a session holds under this id, if it holds one. */
/** The block's active members, in the order the block holds them. */
function activeIn(
  snapshot: SessionSnapshot | null,
  blockId: string,
): readonly WorkoutExerciseRow[] {
  return (snapshot?.sections ?? [])
    .flatMap((section) => section.blocks)
    .filter((block) => block.block.id === blockId)
    .flatMap((block) => block.exercises.map((entry) => entry.exercise))
    .filter((row) => row.revision_status === 'active')
    .sort((left, right) => left.order_index - right.order_index)
}

function prescriptionIn(
  snapshot: SessionSnapshot | null,
  exerciseId: string,
): WorkoutExerciseRow | undefined {
  return snapshot?.sections
    .flatMap((section) => section.blocks)
    .flatMap((block) => block.exercises)
    .find((entry) => entry.exercise.id === exerciseId)?.exercise
}
