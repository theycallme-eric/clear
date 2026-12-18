/**
 * V4 TASK-010 (#774, REQ-009) — reps/time conditioning prescriptions, timed
 * carries and scheduled ladders, as the task's focused check.
 *
 *   AC-V4-009-01  one exercise prescription modality per new conditioning block
 *                 (reps or time) beside an independent clock or cap; carries
 *                 timed, never invented reps; no calorie modality.
 *   AC-V4-009-02  reps or time only for new prescriptions and entry from the
 *                 full, section and swap paths; distance never emitted for new
 *                 work, metres never relabelled as seconds; legacy distance
 *                 values, readers, enums and snapshots intact.
 *   AC-V4-009-03  a ladder whose work is every movement in each window uses the
 *                 supported scheduled representation; a short ladder is not held
 *                 to a longer one's total; fixed work ends when completed; a cap
 *                 is not work to fill.
 *   AC-V4-009-04  (the route proof is `e2e/v4/task-010-modality.spec.ts`) the
 *                 rows Review and Workout read state reps or seconds, and the
 *                 actual entry is the modality's own.
 *   AC-V4-009-05  V3 conditioning guidance preserved, the removed TASK-009
 *                 sentence included; loaded conditioning from supported catalog
 *                 movements, no Olympic lift required.
 *
 * The full path is the offline generation test double — the shipped
 * `generate-workout` pipeline mounted by `composition-lane.ts`, with recorded
 * model replies and the committed seed — so "rejected through the existing
 * bounded correction/error path before Review" is the real retry budget, not a
 * restatement of it. No provider, backend or network is reached.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GenerationFailure, MAX_ATTEMPTS, OMITTABLE_KEYS } from '../../supabase/functions/_shared/claude.ts'
import { factsFromRows, type CatalogReader } from '../../supabase/functions/_shared/hydrate.ts'
import {
  BALANCED_COMPOSITION,
  OUTPUT_CONTRACT,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
} from '../../supabase/functions/_shared/prompt.ts'
import {
  createSwapComposer,
  performSwap,
  resolveSwapScope,
  swapDirective,
  swapPromptInput,
  swapValidator,
  type SwapDatabase,
} from '../../supabase/functions/_shared/swap.ts'
import { MODALITY_CHECKS } from '../../supabase/functions/_shared/validate.ts'
import type { Candidate, SectionCandidates } from './candidates'
import { Constants } from './database.types'
import { movementActualFromDraft } from './refinement-logging-rules'
import {
  NEW_WORK_MODALITIES,
  TIMED_CARRY_IDS,
  alternatingTurns,
  conditioningModalityViolations,
  isTimedCarry,
  takesPrescription,
} from '../state/conditioning-modality'
import { ErrorCode, ok } from '../state/errors'
import { FOR_TIME_START, finishForTime, forTimeView, startForTime } from '../state/for-time'
import { ladderRoundReadings } from '../state/ladder'
import { prescriptionSiteKey } from '../state/load-suggestions'
import { modalityLabel, prescriptionText, targetText } from '../state/prescription'
import {
  CONTRACT_VERSION,
  GENERATION_ERROR_ACCEPT,
  SNAPSHOT_SCHEMAS,
  errorResponseSchema,
  generationOutputSchema,
  generationSuccessSchema,
  sessionAcceptanceSchema,
  sessionSnapshotSchema,
  type GenerationOutput,
  type Prescription,
  type SessionAcceptance,
  type SessionSnapshot,
  type SwapRequest,
  type WorkoutBlock,
} from '../state/schemas'
import { compositionSwapOptions, swapInComposition } from '../state/swap'
import { makeSessionAcceptance, makeStructureSpectrumWorkout } from '../test/factories'
import { TODAY } from '../test/generation-prompt-fixtures'
import {
  LANE_USER_ID,
  completion,
  createCompositionLane,
  type ProviderReply,
} from '../test/generation-reliability/composition-lane'
import { seededCatalog } from '../test/seed-catalog'
import {
  ALCHEMY_BURPEES,
  ALCHEMY_PUSH_UPS,
  CARRY_SECONDS,
  MODALITY_LANE,
  MODALITY_REQUEST_ID,
  alternatedLadder,
  conditioningWorkout,
  mixedCircuit,
  mixedModalityWorkout,
  modalityRequest,
  scheduledLadder,
  timedCircuit,
} from '../test/v4-conditioning-fixtures'

// The lane's own guarantee: nothing outside its doubles is ever reached.
const network = vi.fn(async (input: unknown) => {
  throw new Error(`a network call was attempted: ${String(input)}`)
})

beforeEach(() => {
  network.mockClear()
  vi.stubGlobal('fetch', network)
})

afterEach(() => {
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

/** The full path: the mounted `generate-workout` pipeline, played these replies. */
async function generate(replies: readonly ProviderReply[]) {
  const lane = createCompositionLane(MODALITY_LANE, replies)
  const response = await lane.generate(modalityRequest())
  return { lane, response }
}

/** The workout with one conditioning block's movements replaced. */
function withConditioning(blocks: readonly WorkoutBlock[]): GenerationOutput {
  const workout = conditioningWorkout()
  return {
    ...workout,
    sections: workout.sections.map((section) =>
      section.section_type === 'conditioning' ? { ...section, blocks: [...blocks] } : section,
    ),
  }
}

const conditioningOf = (workout: GenerationOutput) => {
  const section = workout.sections.find((candidate) => candidate.section_type === 'conditioning')
  if (section === undefined) throw new Error('the workout has no conditioning section')
  return section
}

/** A prescription with some columns changed; the result is cast as the contract's union. */
const like = (base: Prescription, change: Partial<Prescription>): Prescription => ({ ...base, ...change }) as Prescription

const rulesOf = (workout: GenerationOutput) =>
  conditioningModalityViolations(workout).map((violation) => violation.rule)

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-009-01
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-009-01 one modality per new conditioning block, timed carries, no calorie modality', () => {
  it('names the catalog’s carries exactly: every seeded exercise in the carries section, and no other', () => {
    const seeded = seededCatalog()
      .filter((exercise) => exercise.sections.includes('carries'))
      .map((exercise) => exercise.id)
      .sort()
    expect(seeded.length).toBeGreaterThan(0)
    expect([...TIMED_CARRY_IDS].sort()).toEqual(seeded)
    expect(isTimedCarry('farmers-carry')).toBe(true)
    expect(isTimedCarry('sled-push')).toBe(false)
  })

  it('accepts a conditioning block whose every movement is timed, the carry included, under its own clock', () => {
    expect(conditioningModalityViolations(withConditioning([timedCircuit()]))).toEqual([])
    // The block's clock or cap is a separate fact: a 12-minute AMRAP of rep
    // targets and a capped For Time of seconds are each one modality.
    const amrap: WorkoutBlock = {
      ...timedCircuit(), structure_type: 'amrap', rounds: null, timer_type: 'countdown',
      timer_seconds: 720, round_rest_seconds: null,
      exercises: [
        like(timedCircuit().exercises[1], { modality: 'reps', target_value: 12 }),
        like(timedCircuit().exercises[2], { exercise_id: 'burpees', modality: 'reps', target_value: 8 }),
      ],
    }
    const forTime: WorkoutBlock = { ...timedCircuit(), structure_type: 'for_time', rounds: 3, timer_type: 'countdown', timer_seconds: 900 }
    expect(conditioningModalityViolations(withConditioning([amrap, forTime]))).toEqual([])
  })

  it('refuses a conditioning block that mixes reps and time, naming every movement', () => {
    const mixed: WorkoutBlock = {
      ...timedCircuit(),
      exercises: [timedCircuit().exercises[0], like(timedCircuit().exercises[1], { exercise_id: 'burpees', modality: 'reps', target_value: 10 })],
    }
    const violations = conditioningModalityViolations(withConditioning([mixed]))
    expect(violations).toEqual([{
      rule: 'one_modality',
      path: 'sections[3].blocks[0].exercises',
      message: expect.stringContaining('this block mixes time, reps (farmers-carry time, burpees reps)'),
    }])
    expect(violations[0].message).toContain('its clock or cap is separate')
  })

  it('keeps a carry timed wherever it sits, and never gives it reps', () => {
    const repsCarry: WorkoutBlock = {
      ...timedCircuit(),
      exercises: timedCircuit().exercises.map((exercise) => like(exercise, { modality: 'reps', target_value: 12 })),
    }
    const violations = conditioningModalityViolations(withConditioning([repsCarry]))
    expect(violations.map((violation) => violation.rule)).toEqual(['timed_carry'])
    expect(violations[0].path).toBe('sections[3].blocks[0].exercises[0].modality')
    expect(violations[0].message).toContain('carries are timed')

    // An accessory carry beside rep work is a coherent accessory role, but it
    // is still a timed carry: seconds pass, reps do not.
    const workout = conditioningWorkout()
    const accessory = workout.sections[2].blocks[0]
    const suitcase = (modality: Prescription['modality']) => ({
      ...accessory.exercises[0], exercise_id: 'suitcase-carry', modality, target_value: modality === 'time' ? 40 : 10,
    }) as Prescription
    workout.sections[2].blocks[0] = { ...accessory, exercises: [accessory.exercises[0], suitcase('time')] }
    expect(conditioningModalityViolations(workout)).toEqual([])
    workout.sections[2].blocks[0] = { ...accessory, exercises: [accessory.exercises[0], suitcase('reps')] }
    expect(rulesOf(workout)).toEqual(['timed_carry'])
  })

  it('has no calorie modality to produce: new work is reps or time, and the vocabulary did not grow', () => {
    expect(NEW_WORK_MODALITIES).toEqual(['reps', 'time'])
    expect(Constants.public.Enums.prescription_modality).toEqual(['reps', 'time', 'distance'])
    expect(JSON.stringify(Constants.public.Enums)).not.toMatch(/calor/i)
    expect(SYSTEM_PROMPT).toContain('Never distance or calories.')
  })

  it('refuses a mixed block through the bounded correction, and the corrected workout reaches acceptance one modality per block', async () => {
    const { lane, response } = await generate([completion(mixedModalityWorkout()), completion(conditioningWorkout())])

    expect(lane.providerCalls()).toHaveLength(2)
    const correction = lane.providerCalls()[1].user.slice(lane.providerCalls()[0].user.length)
    expect(correction).toContain('RETRY CORRECTION')
    expect(correction).toContain(`The prior response failed: ${GenerationFailure.MALFORMED}.`)
    expect(correction).toContain('sections[3].blocks[0].exercises: a conditioning block prescribes one modality')

    expect(response.status).toBe(200)
    const accepted = generationSuccessSchema.parse(response.body).acceptance
    for (const block of conditioningOf(accepted.workout).blocks) {
      expect(new Set(block.exercises.map((exercise) => exercise.modality)).size).toBe(1)
    }
    const carry = conditioningOf(accepted.workout).blocks[0].exercises[0]
    expect(carry).toMatchObject({ exercise_id: 'farmers-carry', modality: 'time', target_value: CARRY_SECONDS, distance_unit: null })
    expect(conditioningOf(accepted.workout).blocks[0]).toMatchObject({ structure_type: 'circuit', rounds: 3, round_rest_seconds: 60 })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-009-02
// ─────────────────────────────────────────────────────────────────────────────

const SESSION_ID = '00000000-0000-4000-8000-0000000010e1'
const SECTION_ID = '00000000-0000-4000-8000-0000000010e2'
const BLOCK_ID = '00000000-0000-4000-8000-0000000010e3'
const USER_ID = '00000000-0000-4000-8000-0000000010f9'
const LOCATION_ID = '00000000-0000-4000-8000-00000000109a'
const NOW = '2026-12-07T10:00:00+00:00'
const API_KEY = 'sk-ant-api03-ThisIsNotARealKeyItIsAFixture'
const slotId = (index: number) => `00000000-0000-4000-8000-00000000105${index}`

/** A stored, not yet started session whose one conditioning block is `members`. */
function storedConditioning(
  members: readonly Pick<Prescription, 'exercise_id' | 'modality' | 'target_value' | 'distance_unit' | 'equipment'>[],
): SessionSnapshot {
  return sessionSnapshotSchema.parse({
    state: 'prescribed',
    session: {
      id: SESSION_ID, user_id: USER_ID, location_id: LOCATION_ID, created_at: NOW, updated_at: NOW,
      date: TODAY, title: 'Full body', overview: null, session_focus: 'full_body',
      goal_preset: 'balanced', requested_duration_mins: 45, effective_duration_target_mins: 45,
      computed_duration_mins: 41, actual_duration_mins: null, requested_intensity: 7, effective_intensity: 7,
      adjustment_reason: null, generation_notes: null, prompt_version: PROMPT_VERSION, contract_version: CONTRACT_VERSION,
      started_at: null, completed_at: null, abandoned_at: null, mood: null, session_notes: null, counts_for_streak: true,
    },
    sections: [{
      section: {
        id: SECTION_ID, session_id: SESSION_ID, created_at: NOW, updated_at: NOW, section_type: 'conditioning',
        order_index: 0, section_title: 'Conditioning', section_notes: null,
      },
      blocks: [{
        block: {
          id: BLOCK_ID, section_id: SECTION_ID, created_at: NOW, order_index: 0, structure_type: 'circuit',
          rounds: 3, timer_type: 'none', timer_seconds: null, round_rest_seconds: 60, rep_scheme: 'fixed', block_notes: null,
        },
        exercises: members.map((member, index) => ({
          exercise: {
            id: slotId(index), block_id: BLOCK_ID, exercise_id: member.exercise_id, order_index: index,
            modality: member.modality, sets: null, target_kind: 'fixed', target_value: member.target_value,
            target_min: null, target_max: null, target_sequence: null, per_side: false,
            distance_unit: member.distance_unit, rest_seconds: null, tempo: null, load_type: 'none', load_value: null,
            equipment_used: member.equipment, is_interval_exercise: false, slot_id: slotId(index), replaces_id: null,
            origin: 'generated', created_at: NOW, superseded_at: null, revision_status: 'active',
            execution_status: 'not_started', exercise_notes: null,
          },
          set_logs: [],
        })),
      }],
    }],
  })
}

const TIMED_MEMBERS = timedCircuit().exercises
const singleSwap = (index: number): SwapRequest => ({
  request_id: 'req_task010_swap', session_id: SESSION_ID, mode: 'single', workout_exercise_id: slotId(index),
})
const unitSwap: SwapRequest = { request_id: 'req_task010_swap', session_id: SESSION_ID, mode: 'unit', block_id: BLOCK_ID }

function candidate(exerciseId: string, equipment: readonly string[] = ['bodyweight']): Candidate {
  return {
    exerciseId, name: exerciseId, patterns: [], primaryPatterns: [], role: 'conditioning',
    components: [], muscles: [], canBePrimary: false, usableEquipment: [...equipment],
  }
}

const CONDITIONING_POOL: SectionCandidates = {
  section: 'conditioning',
  relaxed: false,
  candidates: [
    candidate('farmers-carry', ['dumbbells', 'kettlebells']),
    candidate('suitcase-carry', ['dumbbells', 'kettlebells']),
    candidate('mountain-climbers'),
    candidate('jump-rope'),
    candidate('burpees'),
    candidate('push-ups'),
    candidate('swing', ['kettlebells']),
    candidate('rowing-machine', ['rowing_machine']),
  ],
}

/** The swap's own answer: one section, one block holding the replacements. */
function swapReply(snapshot: SessionSnapshot, replacements: readonly Prescription[]): GenerationOutput {
  const { block } = snapshot.sections[0].blocks[0]
  return {
    title: 'Replacement',
    overview: null,
    sections: [{
      section_type: 'conditioning',
      section_title: 'Conditioning',
      section_notes: null,
      blocks: [{
        structure_type: block.structure_type, rounds: block.rounds, timer_type: block.timer_type,
        timer_seconds: block.timer_seconds, round_rest_seconds: block.round_rest_seconds,
        rep_scheme: block.rep_scheme, block_notes: null, exercises: [...replacements],
      }],
    }],
    estimated_duration_mins: 45,
  }
}

function swapVerdict(snapshot: SessionSnapshot, request: SwapRequest, replacements: readonly Prescription[]) {
  const scope = resolveSwapScope(snapshot, request)
  if (!scope.ok) throw new Error('the swap fixture no longer resolves')
  const input = swapPromptInput(scope.value, CONDITIONING_POOL, [], TODAY, request.request_id)
  return swapValidator(scope.value)(swapReply(snapshot, replacements), input)
}

const replacement = (exerciseId: string, modality: Prescription['modality'], value: number, unit: Prescription['distance_unit'] = null) =>
  ({ ...TIMED_MEMBERS[1], exercise_id: exerciseId, modality, target_value: value, distance_unit: unit }) as Prescription

describe('AC-V4-009-02 reps or time only for new work on every path; legacy distance untouched', () => {
  it('full path: refuses distance anywhere in new work and asks for a target of its own, never rewriting it', () => {
    const workout = conditioningWorkout()
    // A rowing piece in metres in the warm-up, outside the conditioning block rules.
    workout.sections[0].blocks[0].exercises[1] = like(workout.sections[0].blocks[0].exercises[1], {
      exercise_id: 'cat-cow', modality: 'distance', distance_unit: 'm', target_value: 500,
    })
    const before = structuredClone(workout)
    const violations = conditioningModalityViolations(workout)
    expect(violations).toEqual([{
      rule: 'distance',
      path: 'sections[0].blocks[0].exercises[1].modality',
      message: expect.stringContaining('new work is prescribed in reps or time, never distance'),
    }])
    expect(violations[0].message).toContain('a reps or time target of its own (metres are not seconds)')
    // Refused, not converted: the workout is exactly what it was.
    expect(workout).toEqual(before)
    expect(MODALITY_CHECKS).toEqual({ distance: 5, timed_carry: 5, one_modality: 5, scheduled_ladder: 6 })
  })

  it('full path: a metred carry is refused through the bounded correction, twice is a typed error and nothing reaches Review', async () => {
    const { lane, response } = await generate([
      completion(mixedModalityWorkout()), completion(mixedModalityWorkout()), completion(conditioningWorkout()),
    ])

    expect(lane.providerCalls()).toHaveLength(MAX_ATTEMPTS)
    expect(lane.providerOverruns()).toBe(0)
    expect(response.status).toBe(500)
    const error = errorResponseSchema.parse(response.body)
    expect(error.code).toBe(ErrorCode.GENERATION_FAILED)
    expect(error.requestId).toBe(MODALITY_REQUEST_ID)
    expect(response.body).not.toHaveProperty('acceptance')
    expect(lane.sessions.store().sessions).toEqual([])
    expect(lane.catalogReads()).toEqual([])

    const correction = lane.providerCalls()[1].user.slice(lane.providerCalls()[0].user.length)
    expect(correction).toContain('sections[3].blocks[0].exercises[0].modality: farmers-carry is a carry, and carries are timed')
    expect(correction).toContain('never distance')
  })

  it('full path: what it accepts and saves is reps or time throughout', async () => {
    const { lane, response } = await generate([completion(conditioningWorkout())])
    expect(response.status).toBe(200)
    const accepted = generationSuccessSchema.parse(response.body).acceptance
    const modalities = accepted.workout.sections.flatMap((section) =>
      section.blocks.flatMap((block) => block.exercises.map((exercise) => exercise.modality)))
    expect(new Set(modalities)).toEqual(new Set(['reps', 'time']))
    expect(accepted.workout.sections.flatMap((section) => section.blocks.flatMap((block) =>
      block.exercises.map((exercise) => exercise.distance_unit)))).toEqual(modalities.map(() => null))

    // Start persists it through the transcribed persist_session; the rows keep it.
    const stored = await lane.writer(LANE_USER_ID, accepted)
    expect(stored.ok).toBe(true)
    expect(new Set(lane.sessions.store().exercises.map((row) => row.modality))).toEqual(new Set(['reps', 'time']))
  })

  it('section path: a unit swap that mixes modalities or prescribes distance is refused', () => {
    const snapshot = storedConditioning(TIMED_MEMBERS)
    const mixed = swapVerdict(snapshot, unitSwap, [
      replacement('burpees', 'reps', 10), replacement('push-ups', 'time', 30),
      { ...replacement('swing', 'time', 30), equipment: 'kettlebells' },
    ])
    expect(mixed.ok).toBe(false)
    if (!mixed.ok) {
      expect(mixed.error.code).toBe(GenerationFailure.MALFORMED)
      expect(mixed.error.detail).toContain('a conditioning block prescribes one modality')
    }
    const metres = swapVerdict(snapshot, unitSwap, [
      replacement('burpees', 'time', 30), replacement('push-ups', 'time', 30), replacement('rowing-machine', 'distance', 250, 'm'),
    ])
    expect(metres.ok).toBe(false)
    if (!metres.ok) expect(metres.error.detail).toContain('never distance')

    // `rowing-machine` with rowing_machine equipment: one modality, no distance.
    const timed = swapVerdict(snapshot, unitSwap, [
      replacement('burpees', 'time', 30), replacement('push-ups', 'time', 30),
      { ...replacement('rowing-machine', 'time', 45), equipment: 'rowing_machine' },
    ])
    expect(timed.ok).toBe(true)
  })

  it('swap path: a single replacement takes its block’s modality, is never distance, and a carry never takes reps', () => {
    const timedBlock = storedConditioning(TIMED_MEMBERS)
    const reps = swapVerdict(timedBlock, singleSwap(1), [replacement('burpees', 'reps', 10)])
    expect(reps.ok).toBe(false)
    if (!reps.ok) {
      expect(reps.error.code).toBe(GenerationFailure.MALFORMED)
      expect(reps.error.detail).toContain('the movements staying in this conditioning block prescribe time')
    }
    expect(swapVerdict(timedBlock, singleSwap(1), [replacement('burpees', 'time', 30)]).ok).toBe(true)
    const metres = swapVerdict(timedBlock, singleSwap(1), [
      { ...replacement('rowing-machine', 'distance', 200, 'm'), equipment: 'rowing_machine' },
    ])
    expect(metres.ok).toBe(false)

    const repsBlock = storedConditioning([
      { exercise_id: 'burpees', modality: 'reps', target_value: 10, distance_unit: null, equipment: 'bodyweight' },
      { exercise_id: 'push-ups', modality: 'reps', target_value: 12, distance_unit: null, equipment: 'bodyweight' },
    ])
    // A carry offered reps is refused as a carry; offered seconds, it breaks the block's reps.
    const repsCarry = swapVerdict(repsBlock, singleSwap(0), [{ ...replacement('farmers-carry', 'reps', 10), equipment: 'dumbbells' }])
    expect(repsCarry.ok).toBe(false)
    if (!repsCarry.ok) expect(repsCarry.error.detail).toContain('farmers-carry is a carry, and carries are timed')
    const timedCarry = swapVerdict(repsBlock, singleSwap(0), [{ ...replacement('farmers-carry', 'time', 40), equipment: 'dumbbells' }])
    expect(timedCarry.ok).toBe(false)
    if (!timedCarry.ok) {
      expect(timedCarry.error.detail).toContain('must prescribe reps too, not time (a carry is timed, so choose another movement)')
    }
    expect(swapVerdict(repsBlock, singleSwap(0), [replacement('mountain-climbers', 'reps', 20)]).ok).toBe(true)
  })

  it('swap path: the directive states the block’s modality, and a refused answer costs exactly one retry', async () => {
    const snapshot = storedConditioning(TIMED_MEMBERS)
    const scope = resolveSwapScope(snapshot, singleSwap(1))
    if (!scope.ok) throw new Error('the swap fixture no longer resolves')
    expect(swapDirective(scope.value)).toContain('- prescribe time, as the movements staying in this block do; carries are timed')
    const unit = resolveSwapScope(snapshot, unitSwap)
    if (!unit.ok) throw new Error('the unit swap fixture no longer resolves')
    expect(swapDirective(unit.value)).toContain('- prescribe one modality, reps or time, for every movement of the block; carries are timed')

    const messages: string[] = []
    const anthropic = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] }
      messages.push(body.messages[0].content)
      return new Response(JSON.stringify({
        id: 'msg_01FixtureNotARealMessageId', type: 'message', role: 'assistant', stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(swapReply(snapshot, [replacement('burpees', 'reps', 10)])) }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof globalThis.fetch
    const db: SwapDatabase = {
      snapshot: async () => ok(snapshot),
      constraints: async () => ok([]),
      candidates: async () => ok([CONDITIONING_POOL]),
      swapExercise: async () => { throw new Error('nothing is written') },
      swapBlock: async () => { throw new Error('nothing is written') },
    }
    const catalog: CatalogReader = async () => ok(factsFromRows([], new Map()))
    const result = await performSwap(singleSwap(1), { userId: USER_ID, requestId: 'req_task010_swap' }, {
      db, catalog, composer: createSwapComposer({ apiKey: API_KEY, fetch: anthropic }), today: () => TODAY,
    })

    expect(result.ok).toBe(false)
    expect(messages).toHaveLength(MAX_ATTEMPTS)
    expect(messages[1]).toContain('RETRY CORRECTION')
    expect(messages[1]).toContain('the movements staying in this conditioning block prescribe time')
  })

  it('Review swap: a carry is offered only for a timed slot, and a legacy distance slot takes no replacement', async () => {
    const { response } = await generate([completion(conditioningWorkout())])
    const acceptance = generationSuccessSchema.parse(response.body).acceptance
    const pools = [{ ...CONDITIONING_POOL, candidates: CONDITIONING_POOL.candidates.filter((entry) => entry.exerciseId !== 'rowing-machine') }]
    const conditioningIndex = acceptance.workout.sections.findIndex((section) => section.section_type === 'conditioning')
    const ids = (site: string, target: SessionAcceptance = acceptance) =>
      compositionSwapOptions(pools, target, site).map((option) => option.exerciseId)

    // The timed circuit's mountain climbers: a timed carry may take that slot.
    const timedSite = prescriptionSiteKey(conditioningIndex, 0, 1)
    expect(ids(timedSite)).toContain('suitcase-carry')
    const swapped = swapInComposition(acceptance, timedSite, { exerciseId: 'suitcase-carry', equipment: 'dumbbells' })
    expect(conditioningOf(swapped.workout).blocks[0].exercises[1]).toMatchObject({
      exercise_id: 'suitcase-carry', modality: 'time', target_value: 30,
    })

    // The ladder's burpees are reps: no carry is offered, so none is given invented reps.
    const repsSite = prescriptionSiteKey(conditioningIndex, 1, 0)
    expect(ids(repsSite)).not.toContain('suitcase-carry')
    expect(ids(repsSite)).not.toContain('farmers-carry')
    expect(ids(repsSite)).toContain('swing')

    // A restarted legacy session holding a metred row: no replacement can be
    // prescribed in distance, and the metres are not turned into seconds.
    const legacy = structuredClone(acceptance)
    conditioningOf(legacy.workout).blocks[0].exercises[0] = like(conditioningOf(legacy.workout).blocks[0].exercises[0], {
      modality: 'distance', distance_unit: 'm', target_value: 400,
    })
    expect(ids(prescriptionSiteKey(conditioningIndex, 0, 0), legacy)).toEqual([])
    expect(takesPrescription('distance', 'burpees')).toBe(false)
    expect(takesPrescription('time', 'farmers-carry')).toBe(true)
    expect(takesPrescription('reps', 'farmers-carry')).toBe(false)
  })

  it('entry follows the modality: seconds for timed work, reps for rep work, and nothing new asks for distance', () => {
    const accepted = conditioningWorkout()
    const [carry] = timedCircuit().exercises
    const [burpees] = scheduledLadder().exercises
    expect(modalityLabel(carry)).toBe('Seconds')
    expect(modalityLabel(burpees)).toBe('Reps')
    const entry = (prescription: Prescription) => movementActualFromDraft({
      id: 'b0000000-0000-4000-8000-000000000001', workoutExerciseId: 'b0000000-0000-4000-8000-000000000002',
      prescription: { ...prescription, equipment_used: prescription.equipment },
      partialRound: 1, weightUnit: 'kg', draft: { amount: '35', weight: '' },
    }, 'ladder')
    const timed = entry(carry)
    expect(timed.ok && timed.value).toMatchObject({ actual_duration_seconds: 35, actual_reps: null, actual_distance: null })
    const counted = entry({ ...burpees, target_kind: 'fixed', target_value: 40, target_sequence: null } as Prescription)
    expect(counted.ok && counted.value).toMatchObject({ actual_reps: 35, actual_duration_seconds: null, actual_distance: null })
    for (const section of accepted.sections) {
      for (const block of section.blocks) {
        for (const exercise of block.exercises) expect(modalityLabel(exercise)).not.toMatch(/Distance/)
      }
    }
  })

  it('keeps legacy distance readable: the enums, the snapshot readers, the display and the entry are unchanged', () => {
    expect(Constants.public.Enums.distance_unit).toEqual(['m', 'km', 'ft', 'mi'])
    // A saved legacy acceptance with a 400 m row still parses under every snapshot reader.
    const legacy = makeSessionAcceptance({ workout: makeStructureSpectrumWorkout() })
    const row = legacy.workout.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((exercise) => exercise.modality === 'distance')
    expect(row).toMatchObject({ modality: 'distance', distance_unit: 'm', target_value: 400 })
    expect(sessionAcceptanceSchema.safeParse(legacy).success).toBe(true)
    const { date: _date, ...snapshot } = legacy
    void _date
    for (const version of ['4.1.0', '4.2.0', '4.3.0']) {
      expect(SNAPSHOT_SCHEMAS[version].safeParse(snapshot).success, version).toBe(true)
    }
    expect(generationOutputSchema.safeParse(legacy.workout).success).toBe(true)
    if (row === undefined) throw new Error('the legacy fixture lost its distance row')
    expect(targetText(row)).toBe('400 m')
    expect(modalityLabel(row)).toBe('Distance (m)')
    const metres = movementActualFromDraft({
      id: 'b0000000-0000-4000-8000-000000000003', workoutExerciseId: 'b0000000-0000-4000-8000-000000000004',
      prescription: { ...row, equipment_used: row.equipment }, partialRound: 1, weightUnit: 'kg', draft: { amount: '380', weight: '' },
    }, 'for_time')
    expect(metres.ok && metres.value).toMatchObject({ actual_distance: 380, actual_distance_unit: 'm', actual_duration_seconds: null })
    // Prompt 5.10.0: the output contract the model is asked to fill offers only
    // new work's reps or time; since 5.11.0 it no longer lists distance_unit,
    // which the server writes as null before the strict schema that still
    // requires it — while the enum, every reader above and the parsed schema
    // keep distance for legacy rows. The client still sends the same Accept.
    expect(OUTPUT_CONTRACT).toContain(`"modality": "${NEW_WORK_MODALITIES.join('|')}",`)
    expect(OUTPUT_CONTRACT).not.toMatch(/distance/)
    expect(OMITTABLE_KEYS.exercise).toContain('distance_unit')
    expect(generationOutputSchema.safeParse(legacy.workout).success).toBe(true)
    expect(GENERATION_ERROR_ACCEPT).toBeTruthy()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-009-03
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-009-03 scheduled ladders, short ladders, fixed work and caps', () => {
  it('counts an alternating EMOM’s minutes the way the EMOM screen assigns them', () => {
    // emom.ts: minute m performs movement (m − 1) % size.
    expect([0, 1].map((index) => alternatingTurns(5, 2, index))).toEqual([3, 2])
    expect([0, 1, 2].map((index) => alternatingTurns(10, 3, index))).toEqual([4, 3, 3])
    expect(alternatingTurns(1, 2, 1)).toBe(0)
  })

  it('refuses both movements of each window written as a plain, alternating EMOM, and says how to schedule it', () => {
    const violations = conditioningModalityViolations(withConditioning([alternatedLadder()]))
    expect(violations).toHaveLength(1)
    expect(violations[0]).toMatchObject({ rule: 'scheduled_ladder', path: 'sections[3].blocks[0].ladder_timing' })
    expect(violations[0].message).toContain('the 5-rung burpees ladder gets 3 of the 5 minutes')
    expect(violations[0].message).toContain(
      'ladder_timing {mode: scheduled_starts, rounds: 5, interval_seconds: 60, cap_seconds: null} with timer_seconds 300',
    )
  })

  it('accepts the scheduled ladder, which puts both movements in every round', () => {
    const block = scheduledLadder()
    expect(generationOutputSchema.safeParse(withConditioning([block])).success).toBe(true)
    expect(conditioningModalityViolations(withConditioning([block]))).toEqual([])

    const rounds = ladderRoundReadings(block.exercises.map((prescription) => ({ prescription })), block.ladder_timing?.rounds ?? null)
    expect(rounds).toHaveLength(ALCHEMY_BURPEES.length)
    expect(rounds.map((round) => round.entries.map((entry) => entry.text))).toEqual(
      ALCHEMY_BURPEES.map((burpees, index) => [`${burpees} × burpees`, `${ALCHEMY_PUSH_UPS[index]} × push ups`]),
    )
  })

  it('leaves a true alternating EMOM alone: each movement’s ladder fits the minutes it is given', () => {
    const alternating: WorkoutBlock = {
      ...alternatedLadder(),
      timer_seconds: 600,
      rep_scheme: 'ladder_up',
      exercises: [
        like(alternatedLadder().exercises[0], { target_sequence: [2, 3, 4, 5, 6] }),
        like(alternatedLadder().exercises[1], { target_sequence: [4, 6, 8, 10, 12] }),
      ],
    }
    expect(conditioningModalityViolations(withConditioning([alternating]))).toEqual([])
    // One rung more than its five minutes is a rung the alternation never reaches.
    const overlong: WorkoutBlock = {
      ...alternating,
      exercises: [like(alternating.exercises[0], { target_sequence: [2, 3, 4, 5, 6, 7] }), alternating.exercises[1]],
    }
    expect(rulesOf(withConditioning([overlong]))).toEqual(['scheduled_ladder'])
  })

  it('holds a short ladder to no longer ladder’s total: fifteen reps each is a whole, valid ladder', async () => {
    const total = (rungs: readonly number[]) => rungs.reduce((sum, rung) => sum + rung, 0)
    expect(total(ALCHEMY_BURPEES)).toBe(15)
    expect(total(ALCHEMY_PUSH_UPS)).toBe(15)
    // The guidance scales with the ladder's own clock rather than setting a floor.
    expect(SYSTEM_PROMPT).toContain(
      'Main two-movement ladders without companions should start around 50–60 total reps each, shorter ones fewer, adjusted for difficulty;',
    )
    expect(SYSTEM_PROMPT).not.toContain('Two-movement ladders without companions should start around 50–60 total reps each, adjusted')
    expect(SYSTEM_PROMPT).toContain('When both movements share each window, use scheduled_starts, whose hardest rung should occupy roughly half its window.')

    // And the shipped pipeline accepts it as composed.
    const { response } = await generate([completion(conditioningWorkout())])
    expect(response.status).toBe(200)
    const ladder = conditioningOf(generationSuccessSchema.parse(response.body).acceptance.workout).blocks[1]
    expect(ladder).toMatchObject({
      structure_type: 'emom', rep_scheme: 'inverse', timer_seconds: 300,
      ladder_timing: { mode: 'scheduled_starts', rounds: 5, interval_seconds: 60, cap_seconds: null },
    })
    expect(ladder.exercises.map((exercise) => exercise.target_sequence)).toEqual([[...ALCHEMY_BURPEES], [...ALCHEMY_PUSH_UPS]])
  })

  it('ends fixed work when it is completed and treats a cap as a limit, not as work to fill', () => {
    // A For Time block finished at 8 minutes under a 15-minute cap is finished
    // at 8 minutes: the remaining 7 are not asked for.
    const started = startForTime(FOR_TIME_START, Date.parse('2026-12-07T10:00:00Z'))
    const finished = finishForTime(started, Date.parse('2026-12-07T10:08:00Z'))
    const view = forTimeView(finished, { capSeconds: 900, size: 3 }, 9_999)
    expect(view).toMatchObject({ phase: 'finished', elapsedSeconds: 480, remainingSeconds: 420, completedUnderCap: true })

    // Validation asks fixed work to fill nothing: three short rounds under a long cap are valid.
    const capped: WorkoutBlock = { ...timedCircuit(), structure_type: 'for_time', timer_type: 'countdown', timer_seconds: 900 }
    expect(conditioningModalityViolations(withConditioning([capped]))).toEqual([])
    expect(SYSTEM_PROMPT).toContain('The cap is a stopping limit, not work to fill after finishing.')
    expect(SYSTEM_PROMPT).toContain('- for_time: fixed work with a timer cap.')
    expect(SYSTEM_PROMPT).toContain('- capped_window (for_time|amrap): cap_seconds bounds the whole ladder and equals timer_seconds.')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-009-04 (unit half; the route proof is the e2e spec)
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-009-04 the rows Review and Workout read state reps or seconds', () => {
  it('states the timed circuit in seconds, the carry included, and the ladder in reps', () => {
    const [carry, climbers, rope] = timedCircuit().exercises
    expect([carry, climbers, rope].map((exercise) => prescriptionText(exercise))).toEqual([
      `1 × ${CARRY_SECONDS} sec`, '1 × 30 sec', '1 × 40 sec',
    ])
    expect(scheduledLadder().exercises.map((exercise) => targetText(exercise))).toEqual([
      '1-2-3-4-5 reps', '5-4-3-2-1 reps',
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-009-05
// ─────────────────────────────────────────────────────────────────────────────

/**
 * V3's reviewed conditioning guidance (prompt 5.4.0, owner-approved), clause by
 * clause, as it read before V4. Kept verbatim unless listed in REPLACED.
 */
const V3_CONDITIONING = [
  'Use these as flexible guides within the existing request, recovery directives and candidate boundary; never force volume to satisfy a quota.',
  'At intensity 5+, include a suitable high-demand movement when available: burpees, db-thruster, swing, snatch, box-jumps, squat-jumps, rowing-machine, assault-bike, sled-push, sled-pull, battle-ropes, high-pulls.',
  'Push-ups, step-ups and jump rope can share demand; air squats, crawls, climbers, runners and carries complement it.',
  'Sustained jump rope may drive a bodyweight block; otherwise use suitable volume when harder candidates do not fit.',
  'Size fixed work from the sum across all rounds/rungs, not the pattern alone.',
  'For a typical 30-minute conditioning request, about 15–20 minutes of conditioning in one or two blocks is a guide; allow 60–90s between blocks.',
  'Adapt to shorter requests and other work.',
  'For an ordinary fixed-work main block, roughly 10–15 minutes of work with a cap about 1.3 times expected work is a starting point.',
  'Estimate simple reps, swings, jumps and step-ups at 2–3s; burpees/thrusters/snatches at 4–5s; rows of 150/200m at 35/45s; transitions at 10–15s.',
  'Adjust for movement quality and fatigue.',
  'The cap is a stopping limit, not work to fill after finishing.',
  'Two-movement ladders without companions should start around 50–60 total reps each, adjusted for difficulty; fixed companions can supply demand.',
  'In supported scheduled ladders, the hardest rung should occupy roughly half its window.',
  'Use only supported timing fields, never prose as a substitute.',
  'EMOMs: roughly 25–40s work per minute at intensity 5–7, 35–45s at 8–10, adapted for technique, recovery and power quality.',
  'A demanding minute may alternate with filler; avoid filler-only higher-intensity blocks.',
  'Conditioning rep bands are starting points, not ceilings.',
  'Carries use time, usually 30–45s, including suitcase carries for grip; no carry distances or invented weights.',
] as const

/** Each V3 clause V4 changed: what replaced it, and the V3 guidance that survives in it. */
const REPLACED: Readonly<Record<string, { readonly now: string; readonly keeps: string }>> = {
  // TASK-009: a Goal-era session allocation, not total-work sizing.
  [V3_CONDITIONING[5]]: { now: 'Fit conditioning to the time protected work leaves; allow 60–90s between blocks.', keeps: 'allow 60–90s between blocks' },
  [V3_CONDITIONING[6]]: { now: 'When short, drop by\nreverse priority', keeps: 'reverse priority' },
  // TASK-010: rowing by metres implied a distance prescription.
  [V3_CONDITIONING[8]]: {
    now: 'Estimate simple reps, swings, jumps and step-ups at 2–3s; burpees/thrusters/snatches at 4–5s; transitions at 10–15s.',
    keeps: 'transitions at 10–15s',
  },
  [V3_CONDITIONING[11]]: {
    now: 'Main two-movement ladders without companions should start around 50–60 total reps each, shorter ones fewer, adjusted for difficulty; fixed companions can supply demand.',
    keeps: '50–60 total reps each',
  },
  [V3_CONDITIONING[12]]: {
    now: 'When both movements share each window, use scheduled_starts, whose hardest rung should occupy roughly half its window.',
    keeps: 'hardest rung should occupy roughly half its window',
  },
  // The prompt/check agreement fix (prompt 5.10.0): the same twelve, split by how
  // each is prescribed, so a time-only one is never paired with rep work.
  [V3_CONDITIONING[1]]: {
    now: 'At intensity 5+, include a suitable high-demand movement when available: burpees, db-thruster, swing, snatch, box-jumps, squat-jumps, high-pulls; time-only rowing-machine, assault-bike, sled-push, sled-pull, battle-ropes.',
    keeps: 'include a suitable high-demand movement when available',
  },
  [V3_CONDITIONING[17]]: {
    now: 'Carries use time, usually 30–45s, including suitcase carries for grip; no carry reps or invented weights.',
    keeps: 'Carries use time, usually 30–45s',
  },
}

const OLYMPIC_LIFTS = ['hang-clean', 'power-clean', 'squat-clean', 'hang-snatch', 'push-jerk', 'split-jerk', 'clean-pull', 'snatch-grip-deadlift']

describe('AC-V4-009-05 V3 conditioning guidance preserved; loaded conditioning without Olympic lifts', () => {
  const conditioningSection = SYSTEM_PROMPT.slice(
    SYSTEM_PROMPT.indexOf('CONDITIONING COMPOSITION'),
    SYSTEM_PROMPT.indexOf('\n\nHISTORY AND VARIETY'),
  )

  it.each(V3_CONDITIONING.filter((clause) => !(clause in REPLACED)))('keeps V3’s “%s”', (clause) => {
    expect(conditioningSection).toContain(clause)
  })

  it.each(Object.entries(REPLACED))('replaces V3’s “%s” and keeps what it guided', (clause, { now, keeps }) => {
    expect(SYSTEM_PROMPT).not.toContain(clause)
    expect(SYSTEM_PROMPT).toContain(now)
    expect(now).toContain(keeps)
  })

  it('keeps V3’s total-work sizing after TASK-009 removed the 30-minute allocation sentence', () => {
    expect(SYSTEM_PROMPT).not.toContain('30-minute conditioning request')
    for (const sizing of [
      'Size fixed work from the sum across all rounds/rungs, not the pattern alone.',
      'roughly 10–15 minutes of work with a cap about 1.3 times expected work is a starting point.',
      'Estimate simple reps, swings, jumps and step-ups at 2–3s; burpees/thrusters/snatches at 4–5s;',
      'Adjust for movement quality and fatigue.',
    ]) {
      expect(conditioningSection).toContain(sizing)
    }
  })

  it('keeps demanding and supporting roles, transitions, EMOM recovery, ladder timing, cap semantics and timed carries', () => {
    expect(conditioningSection).toContain('include a suitable high-demand movement when available')
    expect(conditioningSection).toContain('can share demand; air squats, crawls, climbers, runners and carries complement it.')
    expect(SYSTEM_PROMPT).toContain('Arrange smooth\n  transitions; keep repeated equipment adjacent and avoid repeated floor/standing changes.')
    expect(conditioningSection).toContain('EMOMs: roughly 25–40s work per minute')
    expect(SYSTEM_PROMPT).toContain('- scheduled_starts (emom|for_time): round k starts at (k − 1) × interval_seconds;')
    expect(conditioningSection).toContain('The cap is a stopping limit, not work to fill after finishing.')
    expect(conditioningSection).toContain('Carries use time, usually 30–45s')
    expect(SYSTEM_PROMPT).toContain('- Conditioning uses two to four movements per block, all reps or all time, with sustainable flow and practical setup.')
  })

  it('allows substantial loaded conditioning from supported catalog movements, and requires no Olympic lift', async () => {
    expect(BALANCED_COMPOSITION).toContain('Include conditioning most of the time; it may be heavily loaded.')
    const catalog = new Map(seededCatalog().map((exercise) => [exercise.id, exercise]))
    const demanding = /available: ([^.]+)\./.exec(conditioningSection)?.[1].split(/, |; time-only /) ?? []
    expect(demanding.length).toBe(12)
    for (const id of demanding) expect(catalog.get(id)?.sections, id).toContain('conditioning')
    // Loaded among them: catalog movements performed with dumbbells or kettlebells.
    const loaded = demanding.filter((id) => catalog.get(id)?.equipmentOptions.some((item) => ['dumbbells', 'kettlebells'].includes(item)))
    expect(loaded).toEqual(['db-thruster', 'swing', 'snatch', 'high-pulls'])
    // No Olympic lift is in the conditioning pool, named by the guidance, or needed by a valid workout.
    for (const id of OLYMPIC_LIFTS) {
      expect(catalog.get(id)?.sections ?? [], id).not.toContain('conditioning')
      expect(SYSTEM_PROMPT).not.toContain(id)
    }
    expect(SYSTEM_PROMPT).not.toMatch(/olympic/i)

    const heavy: WorkoutBlock = {
      ...timedCircuit(),
      exercises: [
        like(timedCircuit().exercises[0], { exercise_id: 'db-thruster', modality: 'reps', target_value: 10, load_type: 'none' }),
        like(timedCircuit().exercises[0], { exercise_id: 'swing', equipment: 'kettlebells', modality: 'reps', target_value: 15, load_type: 'none' }),
        like(timedCircuit().exercises[1], { exercise_id: 'burpees', modality: 'reps', target_value: 8 }),
      ],
    }
    const { response } = await generate([completion(withConditioning([heavy, scheduledLadder()]))])
    expect(response.status).toBe(200)
  })

  it('refuses through validation what the prompt asks for, with the prompt and contracts versioned', () => {
    // 5.7.0 was this task's; V4 TASK-007 (REQ-007) moved the request block to 5.8.0,
    // V4 TASK-013 (REQ-013) to 5.9.0 and the prompt/check agreement fix to 5.10.0.
    expect(PROMPT_VERSION).toBe('5.11.0')
    expect(CONTRACT_VERSION).toBe('4.2.0')
    const workout = mixedModalityWorkout()
    expect(rulesOf(workout)).toEqual(['timed_carry', 'one_modality', 'scheduled_ladder'])
    expect(conditioningOf(workout).blocks[0]).toEqual(mixedCircuit())
  })
})
