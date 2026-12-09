/**
 * The V4 pre-release prompt/check agreement fix (prompt 5.10.0) — stand-in
 * model answers for the shapes most likely to fail validation on a real
 * answer, as reusable fixtures. No model is called.
 *
 * Every id and equipment value is one the committed seed offers a Home-gym,
 * full-body Balanced request in that section (`seedPromptInput` retrieves the
 * pools through the transcribed candidate query over the seed, exactly as
 * `generate-workout` does), so each answer meets the real validator and, played
 * through `composition-lane.ts`, the real composer and its one corrected retry.
 *
 *   * the timed structures — an alternating EMOM, an AMRAP, a for_time block
 *     with its cap, and two ladders: the every-window EMOM ladder on its
 *     required `scheduled_starts` timing and a capped for_time ladder;
 *   * a conditioning block mixing reps and time, which the checker refuses;
 *   * core-pool movements inside an accessory block, accepted when the request
 *     offers the core group beside it;
 *   * a session exactly at the duration limit and one second-rounding past it;
 *   * one answer that both mixes modality and overruns, whose correction must
 *     report the two together.
 *
 * Shared by `src/data/v4-prompt-rule-coverage.test.ts` and
 * `src/data/v4-risky-shapes.test.ts`.
 */
import type { SectionCandidates } from '../data/candidates'
import { createCandidatesClient } from '../data/candidates'
import {
  resolveEffectiveRequest,
  type PromptInput,
} from '../../supabase/functions/_shared/prompt.ts'
import { estimateDuration } from '../../supabase/functions/_shared/duration.ts'
import { buildTrainingHistory } from '../../supabase/functions/_shared/training-history.ts'
import { EQUIPMENT_BY_TIER, SECTIONS_BY_GOAL } from '../state/onboarding'
import { PROGRAM_SECTIONS } from '../state/program'
import type {
  GenerationOutput,
  GenerationRequest,
  Prescription,
  WorkoutBlock,
  WorkoutSection,
} from '../state/schemas'
import { createCandidatesDouble } from './candidates-double'
import { LANE_LOCATION_ID, LANE_USER_ID, type LaneConfiguration } from './generation-reliability/composition-lane'
import { accessories, anchor, cooldown, warmup } from './v4-guide-fixtures'
import { alternatedLadder, scheduledLadder } from './v4-conditioning-fixtures'

// ─────────────────────────────────────────────────────────────────────────────
// The request: Balanced, full body, 45 minutes, Intensity 5, the six default pools
// ─────────────────────────────────────────────────────────────────────────────

/** A Home gym: dumbbells, kettlebells and bands, so carries and the core group are candidates. */
export const RISKY_LANE: LaneConfiguration = {
  enabledSections: [...SECTIONS_BY_GOAL.balanced],
  equipment: EQUIPMENT_BY_TIER.home,
}

export const RISKY_REQUEST_ID = 'req_promptchecks_20261209'
export const RISKY_DATE = '2026-12-09'
export const RISKY_MINUTES = 45
export const RISKY_INTENSITY = 5

export function riskyRequest(overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return {
    request_id: RISKY_REQUEST_ID,
    goal: 'balanced',
    date: RISKY_DATE,
    focus: 'full_body',
    requested_intensity: RISKY_INTENSITY,
    requested_duration_mins: RISKY_MINUTES,
    location_id: LANE_LOCATION_ID,
    notes: null,
    deload: false,
    ...overrides,
  }
}

const DOUBLE_URL = 'https://project.supabase.co'
const DOUBLE_ANON_KEY = 'anon-key'
const DOUBLE_TOKEN = 'user-token'

/**
 * The six Balanced pools the seed offers this athlete, retrieved through the
 * transcribed candidate query (`candidates-double.ts`) with the program's own
 * sections — the read `generate-workout` makes.
 */
export async function seedPools(): Promise<SectionCandidates[]> {
  const client = createCandidatesClient({
    url: DOUBLE_URL,
    anonKey: DOUBLE_ANON_KEY,
    accessToken: DOUBLE_TOKEN,
    fetch: createCandidatesDouble({
      url: DOUBLE_URL,
      anonKey: DOUBLE_ANON_KEY,
      users: { [DOUBLE_TOKEN]: LANE_USER_ID },
      profiles: {
        [LANE_USER_ID]: {
          goalPreset: 'balanced',
          enabledSections: RISKY_LANE.enabledSections,
          locations: [{ id: LANE_LOCATION_ID, isDefault: true, equipment: RISKY_LANE.equipment }],
        },
      },
    }).fetch,
  })
  const pools = await client.retrieve({
    userId: LANE_USER_ID,
    focus: 'full_body',
    goal: 'balanced',
    sections: PROGRAM_SECTIONS,
    locationId: LANE_LOCATION_ID,
  })
  if (!pools.ok) throw new Error(`seed retrieval failed: ${pools.error.code}`)
  return pools.value
}

/**
 * The prompt input `generate-workout` composes this request from: the seed's
 * six pools, no history, constraints or notes, no anchors and no prepared
 * context. `sections` narrows the offered pools — a request that does not offer
 * the core group, as a section regeneration or swap never does.
 */
export async function seedPromptInput(
  sections?: (pools: SectionCandidates[]) => SectionCandidates[],
): Promise<PromptInput> {
  const all = await seedPools()
  const offered = sections ? sections(all) : all
  return {
    request: resolveEffectiveRequest({
      requestId: RISKY_REQUEST_ID,
      goal: 'balanced',
      focus: 'full_body',
      requestedIntensity: RISKY_INTENSITY,
      durationTargetMins: RISKY_MINUTES,
      enabledSections: offered.map((pool) => pool.section),
    }),
    sections: offered,
    history: { focuses: [], patterns: [], exerciseIds: [] },
    preferences: { constraints: [], notes: null },
    training: buildTrainingHistory({ anchors: [], today: RISKY_DATE }),
    context: null,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Prescriptions
// ─────────────────────────────────────────────────────────────────────────────

const base = {
  anchor_relationship: 'complementary',
  per_side: false,
  distance_unit: null,
  rest_seconds: null,
  tempo: null,
  load_type: 'bodyweight',
  load_value: null,
  is_interval_exercise: false,
} as const

function fixed(
  exerciseId: string,
  modality: Prescription['modality'],
  value: number,
  overrides: Partial<Prescription> = {},
): Prescription {
  return {
    ...base,
    exercise_id: exerciseId,
    equipment: 'bodyweight',
    session_function: 'conditioning',
    modality,
    sets: null,
    target_kind: 'fixed',
    target_value: value,
    target_min: null,
    target_max: null,
    target_sequence: null,
    ...overrides,
  } as Prescription
}

function sequence(exerciseId: string, rungs: readonly number[], overrides: Partial<Prescription> = {}): Prescription {
  return {
    ...base,
    exercise_id: exerciseId,
    equipment: 'bodyweight',
    session_function: 'conditioning',
    modality: 'reps',
    sets: null,
    target_kind: 'sequence',
    target_value: null,
    target_min: null,
    target_max: null,
    target_sequence: [...rungs],
    ...overrides,
  } as Prescription
}

/** A kettlebell swing as conditioning work: its load is filled later, never stated. */
const swing = (reps: number) => fixed('swing', 'reps', reps, { equipment: 'kettlebells', load_type: 'none' })
const thruster = (reps: number) => fixed('db-thruster', 'reps', reps, { equipment: 'dumbbells', load_type: 'none' })

// ─────────────────────────────────────────────────────────────────────────────
// Conditioning blocks
// ─────────────────────────────────────────────────────────────────────────────

/** Twelve minutes alternating burpees and swings by minute, both in reps. */
export function emomBlock(): WorkoutBlock {
  return {
    structure_type: 'emom', rounds: null, timer_type: 'per_minute', timer_seconds: 12 * 60,
    round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
    exercises: [fixed('burpees', 'reps', 8), swing(15)],
  }
}

/** Twelve minutes as many rounds as possible: thrusters, push-ups, air squats, all reps. */
export function amrapBlock(): WorkoutBlock {
  return {
    structure_type: 'amrap', rounds: null, timer_type: 'countdown', timer_seconds: 12 * 60,
    round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
    exercises: [thruster(10), fixed('push-ups', 'reps', 10), fixed('air-squat', 'reps', 15)],
  }
}

/** The for_time cap: fixed work of three rounds, its cap charged in full by the duration check. */
export const FOR_TIME_CAP_SECONDS = 15 * 60

/** Three rounds for time under a fifteen-minute cap, all reps. */
export function forTimeBlock(): WorkoutBlock {
  return {
    structure_type: 'for_time', rounds: 3, timer_type: 'count_up', timer_seconds: FOR_TIME_CAP_SECONDS,
    round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
    exercises: [fixed('squat-jumps', 'reps', 10), fixed('push-ups', 'reps', 10), swing(15)],
  }
}

/**
 * Both movements in every minute: the short burpee/push-up ladder on the
 * required `scheduled_starts` timing (`v4-conditioning-fixtures.ts`).
 */
export const everyWindowEmomLadder = scheduledLadder

/** The same ladder written as a plain EMOM, which the checker refuses. */
export const alternatedEmomLadder = alternatedLadder

/** A 21-15-9 thruster/burpee ladder for time inside one ten-minute capped window. */
export function cappedLadderBlock(): WorkoutBlock {
  return {
    structure_type: 'for_time', rounds: null, timer_type: 'count_up', timer_seconds: 10 * 60,
    round_rest_seconds: null, rep_scheme: 'ladder_down', block_notes: null,
    exercises: [
      sequence('db-thruster', [21, 15, 9], { equipment: 'dumbbells', load_type: 'none' }),
      sequence('burpees', [21, 15, 9]),
    ],
    ladder_timing: { mode: 'capped_window', rounds: 3, interval_seconds: null, cap_seconds: 10 * 60 },
  }
}

/**
 * Reps beside time in one conditioning block — burpees for reps with a timed
 * carry and timed rope: what the old guidance's "carries complement it" read
 * as, and what the checker refuses (one modality per conditioning block).
 */
export function mixedModalityBlock(): WorkoutBlock {
  return {
    structure_type: 'circuit', rounds: 3, timer_type: 'none', timer_seconds: null,
    round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
    exercises: [
      fixed('burpees', 'reps', 10),
      fixed('farmers-carry', 'time', 40, { equipment: 'dumbbells', load_type: 'none' }),
      fixed('jump-rope', 'time', 40),
    ],
  }
}

/** The same block, all time: the carry makes it a time block. */
export function timedCarryBlock(): WorkoutBlock {
  return {
    ...mixedModalityBlock(),
    exercises: [
      fixed('burpees', 'time', 30),
      fixed('farmers-carry', 'time', 40, { equipment: 'dumbbells', load_type: 'none' }),
      fixed('jump-rope', 'time', 40),
    ],
  }
}

/** The all-time carry block with a core-group plank hold integrated into it. */
export function coreInConditioningBlock(): WorkoutBlock {
  const block = timedCarryBlock()
  return { ...block, exercises: [...block.exercises, fixed('plank', 'time', 40, { session_function: 'core' })] }
}

// ─────────────────────────────────────────────────────────────────────────────
// Core inside accessory work
// ─────────────────────────────────────────────────────────────────────────────

/** Core-group movements the seed offers only in the core group (not accessory or conditioning). */
export const CORE_ONLY_IDS = ['plank', 'dead-bugs', 'side-plank', 'pallof-press'] as const

/**
 * A row paired with a plank hold, then a press paired with dead bugs: purposeful
 * core integrated into accessory supersets, shared rest on the block.
 */
export function coreInAccessorySection(): WorkoutSection {
  const accessory = (exerciseId: string) =>
    fixed(exerciseId, 'reps', 10, {
      equipment: 'dumbbells', session_function: 'accessory', rest_seconds: 0, load_type: 'rir', load_value: 2,
    })
  const pair = (first: Prescription, second: Prescription): WorkoutBlock => ({
    structure_type: 'superset', rounds: 3, timer_type: 'none', timer_seconds: null,
    round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null, exercises: [first, second],
  })
  return {
    section_type: 'accessory',
    section_title: 'Accessories with core',
    section_notes: null,
    blocks: [
      pair(accessory('three-point-row'), fixed('plank', 'time', 40, { session_function: 'core', rest_seconds: 0 })),
      pair(
        accessory('db-incline-press'),
        fixed('dead-bugs', 'reps', 8, { session_function: 'core', per_side: true, rest_seconds: 0 }),
      ),
    ],
  }
}

/** A core movement with equipment its candidate cannot use: check 2 still refuses it. */
export function coreWithWrongEquipment(): WorkoutSection {
  const section = coreInAccessorySection()
  const [first, second] = section.blocks
  return {
    ...section,
    blocks: [
      first,
      {
        ...second,
        exercises: [
          second.exercises[0],
          fixed('pallof-press', 'reps', 10, { equipment: 'dumbbells', session_function: 'core', rest_seconds: 0 }),
        ],
      },
    ],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Whole answers
// ─────────────────────────────────────────────────────────────────────────────

export const RISKY_TITLE = 'Prompt/check agreement stand-in'

function conditioningSection(blocks: readonly WorkoutBlock[]): WorkoutSection {
  return { section_type: 'conditioning', section_title: 'Conditioning', section_notes: null, blocks: [...blocks] }
}

/** The protected work (warm-up, anchor, first accessories, cooldown) around one conditioning section. */
export function answerWith(
  blocks: readonly WorkoutBlock[],
  accessory: WorkoutSection = accessories(),
): GenerationOutput {
  return {
    title: RISKY_TITLE,
    overview: null,
    sections: [warmup(), anchor(), accessory, conditioningSection(blocks), cooldown()],
    estimated_duration_mins: RISKY_MINUTES,
  }
}

/**
 * An answer that computes to exactly `seconds`: the conditioning section is one
 * reps AMRAP whose clock takes up what the protected work and the transitions
 * leave, so the edge of the limit can be stated to the second.
 */
export function answerOfSeconds(seconds: number): GenerationOutput {
  const withClock = (timer: number) => answerWith([{ ...amrapBlock(), timer_seconds: timer }])
  const rest = estimateDuration(withClock(1)).seconds - 1
  const timer = seconds - rest
  if (timer <= 0) throw new Error(`${seconds} s is shorter than the protected work (${rest} s)`)
  return withClock(timer)
}

/** One answer that mixes modality in a conditioning block and runs past the limit. */
export function mixedAndOverrunAnswer(): GenerationOutput {
  return answerWith([mixedModalityBlock(), { ...amrapBlock(), timer_seconds: 30 * 60 }])
}
