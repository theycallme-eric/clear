/**
 * V4 TASK-015 (#779, REQ-015; AC-V4-015-01 … 05) — optional conditioning load
 * ranges through generation, Review, Workout and logging, shipped switched
 * off (owner decision 4, 2026-12-02: no range is emitted until the owner sets
 * `LOAD-RANGE-RULE`).
 *
 * Generation is the offline generation test double (the shipped pipelines
 * over the committed seed with recorded replies; no model is called) and
 * saving is the transcribed session functions, so a range is followed from a
 * reply, through validation, to the saved row, the logger and the evidence.
 * Where a range must exist to prove a reader, it is placed the way a
 * source-supported composition would carry it (`withThrusterRange`), and the
 * gate is exercised under a test-only rule (`TEST_RULE`); the shipped rule is
 * null and is asserted so.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { GenerationFailure, MAX_ATTEMPTS, parseCompletion } from '../../supabase/functions/_shared/claude.ts'
import { factsFromRows, type CatalogReader } from '../../supabase/functions/_shared/hydrate.ts'
import {
  createSwapComposer,
  performSwap,
  resolveSwapScope,
  swapPromptInput,
  swapValidator,
  type SwapDatabase,
} from '../../supabase/functions/_shared/swap.ts'
import { LOAD_RANGE_CHECK } from '../../supabase/functions/_shared/validate.ts'
import type { SectionCandidates } from '../data/candidates'
import { loadApplies, movementActualFromDraft } from '../data/refinement-logging-rules'
import { createSessionsClient } from '../data/sessions'
import { ok } from './errors'
import { NO_OVERRIDES, prescriptionSiteKey, type LoadOverrides } from './load-suggestions'
import { prescriptionText, targetText } from './prescription'
import { LOAD_DEFINITION_DEPENDENCIES, performedLoad, prescribedLoad } from './refinement-load-guidance'
import { distinctLoadText, reviewBriefing, targetRowLoad } from './review'
import {
  GENERATION_ERROR_ACCEPT,
  GENERATION_V4_ACCEPT,
  loadRangeSchema,
  performedEvidenceSchema,
  prescriptionSchema,
  sessionAcceptanceSchema,
  workoutExerciseRowSchema,
  type GenerationOutput,
  type LoadRange,
  type Prescription,
  type SessionAcceptance,
  type SessionSnapshot,
  type TrainingContextRow,
} from './schemas'
import { sessionDetail } from './session-detail'
import { setObservationMutation } from './set-observation-mutation'
import { compositionSlot, swapInComposition } from './swap'
import { ADVISORY_EQUIPMENT_STEPS, advisoryAttempts, equipmentStepsFor } from './v4-advisory-policy'
import { acceptTargets, acceptedTargetPrefill, preparedTargets } from './v4-accepted-target'
import { prescribedLoadTarget } from './v4-contracts'
import {
  LOAD_RANGE_RULE,
  conditioningRangeFor,
  loadRangeText,
  outputRangeViolations,
  prescribedRangeText,
  type LoadRangeRule,
  type RangeRequest,
} from './v4-load-range'
import { observationEvidence } from './v4-observation-evidence'
import { liveMovementReadings } from '../ui/refinements/movement-readings'
import {
  LANE_USER_ID,
  completion,
  createCompositionLane,
  type CompositionLane,
  type ProviderReply,
} from '../test/generation-reliability/composition-lane'
import { GUIDE_LANE, guideRequest, regeneratedAccessories, sectionReply } from '../test/v4-guide-fixtures'
import {
  ACCESSORY_INDEX,
  BURPEES,
  CONDITIONING_INDEX,
  RANGE,
  RANGES_MINUTES,
  RANGE_SOURCE_VERSION,
  THRUSTER,
  rangeWorkout,
  rangedConditioning,
  thrusterPayload,
  thrusterRecord,
  withThrusterRange,
} from '../test/v4-range-fixtures'
import { targetContextRow } from '../test/v4-target-fixtures'

const HEAVY = 30_000
const USER = LANE_USER_ID
const ROOT = resolve(import.meta.dirname, '..', '..')
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')

/** A reviewed rule, for the gate's own proofs only. The shipped rule is null. */
const TEST_RULE: LoadRangeRule = { sourceVersion: RANGE_SOURCE_VERSION }

/** Sites in `rangeWorkout()`: the thruster and the burpees, in the circuit. */
const THRUSTER_SITE = prescriptionSiteKey(CONDITIONING_INDEX, 0, 0)
const BURPEES_SITE = prescriptionSiteKey(CONDITIONING_INDEX, 0, 1)
const ROW_SITE = prescriptionSiteKey(ACCESSORY_INDEX, 0, 0)

/** Any number that reads as a weight. */
const WEIGHT = /\b\d+(\.\d+)?\s*(lb|kg)\b/
/** The midpoint of 20–25 in any spelling. */
const MIDPOINT = /22\.5|22,5/

/** The composition, generated for the V4 reader through the shipped pipeline. */
async function generated(replies: readonly ProviderReply[] = [completion(rangeWorkout())]) {
  const lane = createCompositionLane(GUIDE_LANE, replies)
  const answer = await lane.generate(guideRequest(RANGES_MINUTES), undefined, GENERATION_V4_ACCEPT)
  return { lane, answer }
}

async function accepted(): Promise<{ lane: CompositionLane; acceptance: SessionAcceptance }> {
  const { lane, answer } = await generated()
  expect(answer.status).toBe(200)
  return { lane, acceptance: sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance }
}

function sessionsOf(lane: CompositionLane) {
  return createSessionsClient({
    url: 'https://clear.test', anonKey: 'anon', accessToken: 'lane-access-token', fetch: lane.sessions.fetch,
  })
}

/** Start's two calls, then the reload's read of the running session. */
async function started(lane: CompositionLane, acceptance: SessionAcceptance): Promise<SessionSnapshot> {
  const sessions = sessionsOf(lane)
  const saved = await sessions.accept(USER, acceptance)
  if (!saved.ok) throw new Error(`accept failed: ${saved.error.code}`)
  const running = await sessions.start(saved.value.session.id)
  if (!running.ok) throw new Error(`start failed: ${running.error.code}`)
  const reloaded = await sessions.snapshot(saved.value.session.id)
  if (!reloaded.ok || reloaded.value === null) throw new Error('the reload read nothing')
  return reloaded.value
}

async function rawPerformed(lane: CompositionLane, sessionId: string, isDeload: boolean): Promise<unknown> {
  const answer = await lane.sessions.fetch('https://clear.test/rest/v1/rpc/session_as_performed', {
    method: 'POST',
    headers: { apikey: 'anon', Authorization: 'Bearer lane-access-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_session_id: sessionId }),
  })
  expect(answer.ok).toBe(true)
  const body = await answer.json() as { session: Record<string, unknown> }
  return { ...body, session: { is_deload: isDeload, ...body.session } }
}

const exerciseAt = (acceptance: SessionAcceptance, site: string) => compositionSlot(acceptance, site)!.prescription

const savedRow = (snapshot: SessionSnapshot, exerciseId: string) =>
  snapshot.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
    .find((entry) => entry.exercise.exercise_id === exerciseId)!

/** The briefing's row for one site: what Review's target row shows. */
function reviewRow(acceptance: SessionAcceptance, site: string) {
  const [, section, , block] = site.split('-').map(Number)
  return reviewBriefing(acceptance, 'lb').sections[section].blocks[block].exercises.find((exercise) => exercise.key === site)!
}

/** Every prescription of a workout. */
const prescriptionsOf = (workout: GenerationOutput) =>
  workout.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))

const rangesIn = (workout: GenerationOutput) =>
  prescriptionsOf(workout).filter((exercise) => exercise.load_range !== null && exercise.load_range !== undefined)

/** The thruster's gate request, as a fully supported case, before each change. */
function supported(overrides: Partial<RangeRequest> = {}): RangeRequest {
  return {
    sectionType: 'conditioning',
    structureType: 'circuit',
    exerciseId: THRUSTER.exerciseId,
    equipment: THRUSTER.equipment,
    loadType: 'none',
    equipmentAvailable: true,
    steps: equipmentStepsFor(ADVISORY_EQUIPMENT_STEPS, 'dumbbells', 'lb'),
    unit: 'lb',
    record: thrusterRecord(USER),
    ...overrides,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-015-01 — a range only from the reviewed same-context source
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-015-01 a numeric range is emitted only when the reviewed same-context source supports it; never invented', () => {
  it('ships switched off: LOAD-RANGE-RULE is unset, TASK-036 still records it open, and the gate omits even a fully supported case', () => {
    expect(LOAD_RANGE_RULE).toBeNull()
    expect(LOAD_DEFINITION_DEPENDENCIES.map((dependency) => dependency.id)).toContain('LOAD-RANGE-RULE')
    expect(conditioningRangeFor(supported())).toEqual({ kind: 'omitted', reason: 'rule_unset' })
    // The same case under a reviewed rule is supported — so the omission is the switch.
    expect(conditioningRangeFor(supported(), TEST_RULE)).toEqual({ kind: 'range', range: RANGE })
  })

  it('the shipped full pipeline emits no range for the loaded, the bodyweight or any other movement', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    expect(lane.providerCalls()).toHaveLength(1)
    expect(rangesIn(acceptance.workout)).toEqual([])
    expect(exerciseAt(acceptance, THRUSTER_SITE)).toMatchObject({ exercise_id: THRUSTER.exerciseId, load_type: 'none', load_value: null })
    expect(exerciseAt(acceptance, THRUSTER_SITE)).not.toHaveProperty('load_range')
    // No range → the row shows no number: the no-guidance variant.
    const row = reviewRow(acceptance, THRUSTER_SITE)
    expect(row).toMatchObject({ roundTarget: '8 reps', load: null })
    expect(distinctLoadText(reviewRow(acceptance, BURPEES_SITE).load, reviewRow(acceptance, BURPEES_SITE).equipment)).toBeNull()
  })

  it('under a reviewed rule, returns exactly the source’s own stored range for the same movement, equipment and format, from confirmed history on available equipment', () => {
    const decision = conditioningRangeFor(supported(), TEST_RULE)
    expect(decision).toEqual({ kind: 'range', range: RANGE })
    // Copied, not computed: the very bounds, unit, per-hand meaning and version stored.
    if (decision.kind !== 'range') throw new Error('unsupported')
    expect(loadRangeSchema.parse(decision.range)).toEqual(RANGE)
    expect(loadRangeText(decision.range)).toBe('20–25 lb per hand')
  })

  it.each<[string, Partial<RangeRequest>, string]>([
    ['bodyweight equipment (burpees)', { exerciseId: BURPEES.exerciseId, equipment: 'bodyweight', record: thrusterRecord(USER, { exercise_id: BURPEES.exerciseId, equipment_used: 'bodyweight' }) }, 'bodyweight'],
    ['bodyweight load guidance', { loadType: 'bodyweight' }, 'bodyweight'],
    ['an explicit weight already prescribed', { loadType: 'absolute' }, 'stated_load'],
    ['a percentage already prescribed', { loadType: 'percent_1rm' }, 'stated_load'],
    ['resistance work (an accessory)', { sectionType: 'accessory' }, 'not_conditioning'],
    ['an implement the athlete does not have here', { equipmentAvailable: false }, 'equipment_unavailable'],
    ['an implement with no configured steps', { equipment: 'sandbag', steps: null, record: thrusterRecord(USER, { equipment_used: 'sandbag' }) }, 'equipment_unavailable'],
    ['an unknown unit', { unit: null }, 'unit_unknown'],
    ['no stored record', { record: null }, 'no_source'],
    ['a record for another movement', { record: thrusterRecord(USER, { exercise_id: 'swing' }) }, 'no_source'],
    ['a record for other equipment', { record: thrusterRecord(USER, { equipment_used: 'kettlebells' }) }, 'no_source'],
    ['a record for another format (EMOM)', { structureType: 'emom' }, 'no_source'],
    ['a resistance-role record', { record: thrusterRecord(USER, { payload: thrusterPayload({ role: 'accessory' }) }) }, 'no_source'],
    ['a pending record', { record: thrusterRecord(USER, { status: 'pending', payload: null, processed_at: null }) }, 'no_source'],
    ['a failed record', { record: thrusterRecord(USER, { status: 'failed', error_code: 'refresh_failed' }) }, 'no_source'],
    ['an invalidated record', { record: thrusterRecord(USER, { status: 'invalidated' }) }, 'no_source'],
    ['an unreadable payload', { record: thrusterRecord(USER, { payload: { ...thrusterPayload(), version: 2 } }) }, 'no_source'],
    ['ungrounded history (no confirmed observation)', { record: thrusterRecord(USER, { payload: thrusterPayload({ evidence: { first_date: null, last_date: null, session_count: 0, complete_attempt_count: 0, observation_count: 0 } }) }) }, 'ungrounded'],
    ['a record with no range', { record: thrusterRecord(USER, { payload: thrusterPayload({ conditioning_range: null }) }) }, 'unsupported'],
    ['a range from another source version', { record: thrusterRecord(USER, { payload: thrusterPayload({ conditioning_range: { ...RANGE, source_version: 'unreviewed.1' } }) }) }, 'unsupported'],
    ['a range in another unit than the athlete’s', { unit: 'kg', steps: equipmentStepsFor(ADVISORY_EQUIPMENT_STEPS, 'dumbbells', 'kg') }, 'inconsistent'],
    ['a range whose per-hand meaning is not the implement’s', { record: thrusterRecord(USER, { payload: thrusterPayload({ conditioning_range: { ...RANGE, per_hand: false } }) }) }, 'inconsistent'],
  ])('emits no numeric range for %s', (_case, change, reason) => {
    expect(conditioningRangeFor(supported(change), TEST_RULE)).toEqual({ kind: 'omitted', reason })
  })

  it('invents no endpoint, formula, maximum or percentage: a reference load, a decision or a 1RM never becomes a range', () => {
    // A demonstrated 25 lb per hand and a hold decision, but no reviewed range: nothing.
    const decided = thrusterRecord(USER, {
      payload: thrusterPayload({
        conditioning_range: null,
        decision: {
          rule_version: 'v4-advisory-load.1', kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true },
          evidence: { context_key: 'movement|db-thruster|dumbbells|conditioning|circuit|lb|fixed:8', source_revision: 2, digest: null },
        },
      }),
    })
    expect(conditioningRangeFor(supported({ record: decided }), TEST_RULE)).toEqual({ kind: 'omitted', reason: 'unsupported' })
    expect(conditioningRangeFor(supported({ loadType: 'percent_1rm' }), TEST_RULE)).toEqual({ kind: 'omitted', reason: 'stated_load' })
    // The module computes no bound: no arithmetic on a load anywhere in it.
    const source = read('src/state/v4-load-range.ts').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    expect(source).not.toMatch(/Math\.|[*/]\s*\d|\+\s*\d|-\s*\d(?!\d*\])/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-015-02 — full, section and swap; validated; corrected; readers first
// ─────────────────────────────────────────────────────────────────────────────

/** A conditioning pool for the swap path: the circuit's movements and a few others. */
const CONDITIONING_POOL: SectionCandidates = {
  section: 'conditioning',
  relaxed: false,
  candidates: [
    ['db-thruster', ['dumbbells']], ['burpees', ['bodyweight']], ['push-ups', ['bodyweight']], ['swing', ['kettlebells']],
  ].map(([exerciseId, equipment]) => ({
    exerciseId: exerciseId as string, name: exerciseId as string, patterns: [], primaryPatterns: [], role: 'conditioning',
    components: [], muscles: [], canBePrimary: false, usableEquipment: [...equipment as string[]],
  })),
}

function swapReply(replacement: Prescription): GenerationOutput {
  return {
    title: 'Replacement', overview: null, estimated_duration_mins: 45,
    sections: [{ ...rangedConditioning(), blocks: [{ ...rangedConditioning().blocks[0], exercises: [replacement] }] }],
  }
}

describe('AC-V4-015-02 full, section and swap outputs carry the range for the resulting movement; bounds validated; malformed output corrected; readers first', () => {
  it('a full-generation reply carrying a range is refused through the existing bounded correction; the corrected workout carries none', { timeout: HEAVY }, async () => {
    const { lane, answer } = await generated([completion(rangeWorkout(RANGE)), completion(rangeWorkout())])
    expect(answer.status).toBe(200)
    const calls = lane.providerCalls()
    expect(calls).toHaveLength(2)
    const correction = calls[1].user.slice(calls[0].user.length)
    expect(correction).toContain('RETRY CORRECTION')
    expect(correction).toContain(`The prior response failed: ${GenerationFailure.MALFORMED}.`)
    expect(correction).toContain(`sections[${CONDITIONING_INDEX}].blocks[0].exercises[0].load_range: conditioning load ranges are switched off`)
    const acceptance = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance
    expect(rangesIn(acceptance.workout)).toEqual([])
    expect(LOAD_RANGE_CHECK).toBe(7)
  })

  it('a range in both replies ends in the typed GENERATION_FAILED after exactly two calls, and nothing is saved', { timeout: HEAVY }, async () => {
    const { lane, answer } = await generated([completion(rangeWorkout(RANGE)), completion(rangeWorkout(RANGE))])
    expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(answer.body).toMatchObject({ code: 'GENERATION_FAILED' })
    expect(answer.body).not.toHaveProperty('acceptance')
    expect(lane.providerCalls()).toHaveLength(MAX_ATTEMPTS)
    expect(lane.providerOverruns()).toBe(0)
    expect(lane.sessions.store().sessions).toEqual([])
  })

  it('validates bounds finite, positive and ordered, with one unit and a stated per-hand meaning, and never beside a scalar load', () => {
    for (const bad of [
      { ...RANGE, lower: Number.NaN }, { ...RANGE, upper: Number.POSITIVE_INFINITY }, { ...RANGE, lower: 0 },
      { ...RANGE, lower: -5 }, { ...RANGE, lower: 30, upper: 25 }, { ...RANGE, unit: 'stone' },
      { ...RANGE, per_hand: null }, { ...RANGE, source_version: ' ' }, { ...RANGE, version: 2 }, { ...RANGE, midpoint: 22.5 },
    ]) {
      expect(loadRangeSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
    expect(loadRangeSchema.safeParse({ ...RANGE, lower: 25, upper: 25 }).success).toBe(true)
    const ranged = thruster(RANGE)
    expect(prescriptionSchema.safeParse(ranged).success).toBe(true)
    expect(prescriptionSchema.safeParse({ ...ranged, load_type: 'absolute', load_value: 25 }).success).toBe(false)
    expect(prescriptionSchema.safeParse({ ...ranged, load_type: 'rir', load_value: 2 }).success).toBe(false)

    // A reply's malformed bounds fail the output parse: the same bounded correction (MALFORMED, by path).
    const text = JSON.stringify(rangeWorkout({ ...RANGE, lower: 30 }))
    const unordered = parseCompletion(text)
    expect(unordered.ok).toBe(false)
    if (unordered.ok) throw new Error('parsed')
    expect(unordered.error.code).toBe(GenerationFailure.MALFORMED)
    expect(unordered.error.detail).toContain(`sections[${CONDITIONING_INDEX}].blocks[0].exercises[0].load_range.upper: upper must not be below lower`)
    // A non-finite bound as the model would write it (1e999 → Infinity).
    const infinite = parseCompletion(text.replace('"lower":30', '"lower":1e999'))
    expect(infinite.ok).toBe(false)
    // A unit or per-hand meaning that is not this context's is omitted by the gate.
    expect(conditioningRangeFor(supported({ unit: 'kg' }), TEST_RULE)).toMatchObject({ reason: 'inconsistent' })
  })

  it('a malformed range in a reply is corrected once, then accepted without one', { timeout: HEAVY }, async () => {
    const malformed = JSON.stringify(rangeWorkout({ ...RANGE, lower: 30 }))
    const { lane, answer } = await generated([completion(malformed), completion(rangeWorkout())])
    expect(answer.status).toBe(200)
    expect(lane.providerCalls()).toHaveLength(2)
    expect(lane.providerCalls()[1].user).toContain('load_range.upper: upper must not be below lower')
    expect(rangesIn((sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance).workout)).toEqual([])
  })

  it('section regeneration keeps the staying conditioning range exactly, and a regenerated conditioning section carries none unless supported', { timeout: HEAVY }, async () => {
    const lane = createCompositionLane(GUIDE_LANE, [
      completion(rangeWorkout()),
      completion(sectionReply(regeneratedAccessories())),
      completion(sectionReply(rangedConditioning(RANGE))),
      completion(sectionReply(rangedConditioning())),
    ])
    const generatedAnswer = await lane.generate(guideRequest(RANGES_MINUTES), undefined, GENERATION_V4_ACCEPT)
    const composition = withThrusterRange(sessionAcceptanceSchema.parse(generatedAnswer.body.acceptance) as SessionAcceptance)
    const regenerate = (section: number, acceptance: SessionAcceptance, accept = GENERATION_V4_ACCEPT) =>
      lane.regenerateSection({ request_id: `req_task015_s${section}`, mode: 'section', section_index: section, acceptance }, accept)

    // The accessory section regenerated: the conditioning range stays, unchanged.
    const accessory = await regenerate(ACCESSORY_INDEX, composition)
    expect(accessory.status).toBe(200)
    const next = sessionAcceptanceSchema.parse(accessory.body.acceptance) as SessionAcceptance
    expect(exerciseAt(next, THRUSTER_SITE).load_range).toEqual(RANGE)
    expect(next.workout.sections[CONDITIONING_INDEX]).toEqual(composition.workout.sections[CONDITIONING_INDEX])

    // The conditioning section regenerated: a reply's own range is corrected; the result carries none.
    const conditioning = await regenerate(CONDITIONING_INDEX, next)
    expect(conditioning.status).toBe(200)
    const calls = lane.providerCalls()
    expect(calls).toHaveLength(4)
    expect(calls[3].user).toContain('load_range: conditioning load ranges are switched off')
    const after = sessionAcceptanceSchema.parse(conditioning.body.acceptance) as SessionAcceptance
    expect(rangesIn(after.workout)).toEqual([])
  })

  it('a swap reply carrying a range is refused (single and unit), and a refused swap writes nothing', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    const snapshot = await started(lane, withThrusterRange(acceptance))
    const thrusterRow = savedRow(snapshot, THRUSTER.exerciseId).exercise
    const burpeesRow = savedRow(snapshot, BURPEES.exerciseId).exercise
    expect(thrusterRow.load_range).toEqual(RANGE)
    const single = { request_id: 'req_task015_swap', session_id: snapshot.session.id, mode: 'single' as const, workout_exercise_id: burpeesRow.id }
    const scope = resolveSwapScope(snapshot, single)
    if (!scope.ok) throw new Error('the swap no longer resolves')
    const input = swapPromptInput(scope.value, CONDITIONING_POOL, [], acceptance.date, single.request_id)
    const pushUps = { ...burpees(), exercise_id: 'push-ups' } as Prescription

    const refused = swapValidator(scope.value)(swapReply({ ...pushUps, load_type: 'none', load_range: RANGE } as Prescription), input)
    expect(refused.ok).toBe(false)
    if (refused.ok) throw new Error('accepted')
    expect(refused.error.code).toBe(GenerationFailure.MALFORMED)
    expect(refused.error.detail).toContain('sections[0].blocks[0].exercises[0].load_range')
    expect(swapValidator(scope.value)(swapReply(pushUps), input).ok).toBe(true)

    const messages: string[] = []
    const provider = (async (_url: string | URL | Request, init?: RequestInit) => {
      messages.push((JSON.parse(String(init?.body)) as { messages: { content: string }[] }).messages[0].content)
      return new Response(JSON.stringify({
        id: 'msg_01FixtureNotARealMessageId', type: 'message', role: 'assistant', stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(swapReply({ ...pushUps, load_type: 'none', load_range: RANGE } as Prescription)) }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof globalThis.fetch
    let writes = 0
    const db: SwapDatabase = {
      snapshot: async () => ok(snapshot),
      constraints: async () => ok([]),
      candidates: async () => ok([CONDITIONING_POOL]),
      swapExercise: async () => { writes += 1; throw new Error('nothing is written') },
      swapBlock: async () => { writes += 1; throw new Error('nothing is written') },
    }
    const catalog: CatalogReader = async () => ok(factsFromRows([], new Map()))
    const result = await performSwap(single, { userId: USER, requestId: single.request_id }, {
      db, catalog, composer: createSwapComposer({ apiKey: 'sk-ant-api03-ThisIsNotARealKeyItIsAFixture', fetch: provider }), today: () => acceptance.date,
    })
    expect(result.ok).toBe(false)
    expect(messages).toHaveLength(MAX_ATTEMPTS)
    expect(messages[1]).toContain('RETRY CORRECTION')
    expect(messages[1]).toContain('load_range')
    expect(writes).toBe(0)

    // The unit swap of the whole circuit goes through the same validator.
    const unit = resolveSwapScope(snapshot, { request_id: 'req_task015_unit', session_id: snapshot.session.id, mode: 'unit', block_id: snapshot.sections[CONDITIONING_INDEX].blocks[0].block.id })
    if (!unit.ok) throw new Error('the unit swap no longer resolves')
    const unitInput = swapPromptInput(unit.value, CONDITIONING_POOL, [], acceptance.date, 'req_task015_unit')
    const unitReply: GenerationOutput = { ...swapReply(pushUps), sections: [rangedConditioning(RANGE)] }
    unitReply.sections[0].blocks[0].exercises[0] = { ...thruster(RANGE), exercise_id: 'swing', equipment: 'kettlebells' } as Prescription
    unitReply.sections[0].blocks[0].exercises[1] = { ...burpees(), exercise_id: 'push-ups' } as Prescription
    const unitVerdict = swapValidator(unit.value)(unitReply, unitInput)
    expect(unitVerdict.ok).toBe(false)
    if (unitVerdict.ok) throw new Error('accepted')
    expect(unitVerdict.error.detail).toContain('exercises[0].load_range')
  })

  it('Review’s swap carries a range only for the movement it was composed for: a replacement shows none, an undo restores it', () => {
    const composition = withThrusterRange(sessionAcceptanceSchema.parse({ ...baseAcceptance(), workout: rangeWorkout() }) as SessionAcceptance)
    const swapped = swapInComposition(composition, THRUSTER_SITE, { exerciseId: 'swing', equipment: 'kettlebells' }, composition)
    expect(exerciseAt(swapped, THRUSTER_SITE)).toMatchObject({ exercise_id: 'swing', load_type: 'none', load_value: null })
    expect(exerciseAt(swapped, THRUSTER_SITE)).not.toHaveProperty('load_range')
    expect(reviewRow(swapped, THRUSTER_SITE).load).toBeNull()
    expect(sessionAcceptanceSchema.safeParse(swapped).success).toBe(true)
    // The other equipment variant of the same movement is another context too.
    expect(exerciseAt(swapInComposition(composition, THRUSTER_SITE, { exerciseId: THRUSTER.exerciseId, equipment: 'kettlebells' }, composition), THRUSTER_SITE))
      .not.toHaveProperty('load_range')
    // Undo: back to the composed movement, with its composed range.
    const undone = swapInComposition(swapped, THRUSTER_SITE, { exerciseId: THRUSTER.exerciseId, equipment: THRUSTER.equipment }, composition)
    expect(exerciseAt(undone, THRUSTER_SITE).load_range).toEqual(RANGE)
    expect(reviewRow(undone, THRUSTER_SITE).load).toBe('20–25 lb per hand')
    // Another slot's swap leaves the thruster's range alone.
    expect(exerciseAt(swapInComposition(composition, BURPEES_SITE, { exerciseId: 'push-ups', equipment: 'bodyweight' }, composition), THRUSTER_SITE).load_range).toEqual(RANGE)
    // Review's provider passes what generation composed on both paths.
    const provider = read('src/state/swap-provider.tsx')
    expect(provider).toContain('swapInComposition(composition, site, option, original)')
    expect(provider).toMatch(/swapInComposition\(composition, site, \{\s*exerciseId: previous\.exercise_id,\s*equipment: previous\.equipment,\s*\}, original\)/)
  })

  it('no range reaches a reader that cannot read it: a 4.2.0 caller is refused, never sent one, and a pre-V4 row reader shows no number', { timeout: HEAVY }, async () => {
    const lane = createCompositionLane(GUIDE_LANE, [
      completion(rangeWorkout()), completion(sectionReply(regeneratedAccessories())), completion(sectionReply(regeneratedAccessories())),
    ])
    const generatedAnswer = await lane.generate(guideRequest(RANGES_MINUTES), undefined, GENERATION_V4_ACCEPT)
    const composition = withThrusterRange(sessionAcceptanceSchema.parse(generatedAnswer.body.acceptance) as SessionAcceptance)
    const section = (accept: string) => lane.regenerateSection(
      { request_id: 'req_task015_old', mode: 'section', section_index: ACCESSORY_INDEX, acceptance: composition },
      accept,
    )
    // The 4.2.0 reader: the composed answer still carries the range, so the envelope refuses it.
    const old = await section(GENERATION_ERROR_ACCEPT)
    expect(old.status).toBeGreaterThanOrEqual(500)
    expect(old.body).toMatchObject({ code: 'GENERATION_FAILED' })
    expect(JSON.stringify(old.body)).not.toContain('load_range')
    // The 4.3.0 reader receives the same answer: the refusal above is the reader gate's.
    expect(lane.providerCalls()).toHaveLength(2)
    const current = await section(GENERATION_V4_ACCEPT)
    expect(current.status).toBe(200)
    expect(exerciseAt(sessionAcceptanceSchema.parse(current.body.acceptance) as SessionAcceptance, THRUSTER_SITE).load_range).toEqual(RANGE)

    // Rollback: an older row reader drops the document and reads `none`, never a midpoint.
    const { lane: saving, acceptance } = await accepted()
    const snapshot = await started(saving, withThrusterRange(acceptance))
    const preV4 = workoutExerciseRowSchema.omit({ load_range: true, load_recommendation: true })
    const legacyRead = preV4.parse(savedRow(snapshot, THRUSTER.exerciseId).exercise)
    expect(targetRowLoad(legacyRead, 'lb')).toBeNull()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-015-03 — the ordinary target row on Review and Workout
// ─────────────────────────────────────────────────────────────────────────────

function baseAcceptance(): Omit<SessionAcceptance, 'workout'> {
  return {
    date: '2026-12-07',
    location_id: 'd0000001-0000-4000-8000-000000000000',
    session_focus: 'full_body',
    goal_preset: 'balanced',
    requested_duration_mins: RANGES_MINUTES,
    effective_duration_target_mins: RANGES_MINUTES,
    computed_duration_mins: RANGES_MINUTES,
    requested_intensity: 5,
    effective_intensity: 5,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.9.0',
    contract_version: '4.2.0',
    is_deload: false,
  } as Omit<SessionAcceptance, 'workout'>
}

describe('AC-V4-015-03 a supported range sits in the ordinary conditioning target row on Review and Workout; no weight action, no picker; Start, reload and resume keep it', () => {
  it('Review: Thruster 8 reps · 20–25 lb per hand in the circuit’s ordinary row; the bodyweight movement and the no-range variant show nothing', { timeout: HEAVY }, async () => {
    const { acceptance } = await accepted()
    const ranged = withThrusterRange(acceptance)
    expect(reviewRow(ranged, THRUSTER_SITE)).toMatchObject({ name: THRUSTER.name, roundTarget: '8 reps', load: '20–25 lb per hand' })
    const body = reviewRow(ranged, BURPEES_SITE)
    expect(distinctLoadText(body.load, body.equipment)).toBeNull()
    expect(reviewRow(acceptance, THRUSTER_SITE).load).toBeNull()
    // A range that only a newer build reads shows no number either.
    const unreadable = withThrusterRange(acceptance, { ...RANGE, version: 2 } as unknown as LoadRange)
    expect(reviewRow(unreadable, THRUSTER_SITE).load).toBeNull()
  })

  it('offers no Review weight change for the circuit and no range picker: no prepared target, even with a stored record for the movement', () => {
    const composition = withThrusterRange(sessionAcceptanceSchema.parse({ ...baseAcceptance(), workout: rangeWorkout() }) as SessionAcceptance)
    const contexts: TrainingContextRow[] = [thrusterRecord(USER, {
      payload: thrusterPayload({
        decision: {
          rule_version: 'v4-advisory-load.1', kind: 'increase', suggested: { value: 30, unit: 'lb', per_hand: true },
          evidence: { context_key: 'movement|db-thruster|dumbbells|conditioning|circuit|lb|fixed:8', source_revision: 2, digest: null },
        },
      }),
    }), targetContextRow(USER)]
    const targets = preparedTargets({ acceptance: composition, contexts, weightUnit: 'lb' })
    expect(targets.has(THRUSTER_SITE)).toBe(false)
    expect(targets.has(ROW_SITE)).toBe(true)
    const shown = acceptTargets(composition, targets, NO_OVERRIDES)
    expect(exerciseAt(shown, THRUSTER_SITE)).toEqual(exerciseAt(composition, THRUSTER_SITE))
    expect(reviewRow(shown, THRUSTER_SITE).load).toBe('20–25 lb per hand')
    // The row's only other control is the swap; the load slot is text, never a field.
    const row = read('src/ui/review-exercise-row.tsx')
    expect(row).toMatch(/suggestion !== null && \(/)
    expect(row).not.toMatch(/<input|spinbutton|Select\b|RangeSlider/i)
  })

  it('Workout reads the same row from the saved prescription in every format: circuit, standard and the timed live views', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    const snapshot = await started(lane, withThrusterRange(acceptance))
    const row = savedRow(snapshot, THRUSTER.exerciseId).exercise
    expect(row).toMatchObject({ load_type: 'none', load_value: null, load_range: RANGE })
    // The circuit and set loggers' slot (`targetRowLoad`), and the timed views' (`liveMovementReadings`).
    expect(targetRowLoad(row, 'lb')).toBe('20–25 lb per hand')
    expect(targetText(row)).toBe('8 reps')
    expect(liveMovementReadings(row, 'lb')).toMatchObject({ name: THRUSTER.name, load: '20–25 lb per hand' })
    expect(prescribedLoad(row, 'lb')).toMatchObject({ text: '20–25 lb per hand', range: RANGE, amount: null, unit: null, rangeDependency: 'LOAD-RANGE-RULE' })
    // A range in kg reads in kg; per hand only when it says so.
    expect(loadRangeText({ ...RANGE, unit: 'kg', lower: 10, upper: 12.5, per_hand: false })).toBe('10–12.5 kg')
    // The UI's three consumers read through the one reader.
    for (const file of ['src/ui/set-logger.tsx', 'src/ui/circuit-block.tsx']) {
      expect(read(file), file).toMatch(/targetRowLoad\(prescription, weightUnit\)/)
    }
    expect(read('src/state/review.ts')).toMatch(/load: targetRowLoad\(exercise, weightUnit\)/)
  })

  it('Start, reload and resume keep the saved range: never a midpoint, never a freshly calculated suggestion; History shows it as guidance', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    const ranged = withThrusterRange(acceptance)
    const shown = reviewRow(ranged, THRUSTER_SITE).load
    const snapshot = await started(lane, ranged)
    const sessions = sessionsOf(lane)
    for (let read = 0; read < 2; read += 1) {
      const resumed = await sessions.snapshot(snapshot.session.id)
      if (!resumed.ok || resumed.value === null) throw new Error('resume read nothing')
      const row = savedRow(resumed.value, THRUSTER.exerciseId).exercise
      expect(row.load_range).toEqual(RANGE)
      expect(targetRowLoad(row, 'lb')).toBe(shown)
      expect(targetRowLoad(row, 'lb')).not.toMatch(MIDPOINT)
      expect(acceptedTargetPrefill(row)).toBeNull()
    }
    // A later stored record for the movement (an increase and another range) never replaces it.
    const later = [thrusterRecord(USER, { source_revision: 5, payload: thrusterPayload({ conditioning_range: { ...RANGE, lower: 30, upper: 35 } }) })]
    expect(preparedTargets({ acceptance: ranged, contexts: later, weightUnit: 'lb' }).has(THRUSTER_SITE)).toBe(false)
    const again = await sessions.snapshot(snapshot.session.id)
    if (!again.ok || again.value === null) throw new Error('reload read nothing')
    expect(targetRowLoad(savedRow(again.value, THRUSTER.exerciseId).exercise, 'lb')).toBe('20–25 lb per hand')

    const completed = await sessions.complete(snapshot.session.id, 40)
    expect(completed.ok).toBe(true)
    const performed = await sessions.asPerformed(snapshot.session.id)
    if (!performed.ok || performed.value === null) throw new Error('history read nothing')
    const exercises = sessionDetail(performed.value).sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
    expect(exercises.find((exercise) => exercise.name === THRUSTER.name)?.target).toBe('20–25 lb per hand')
    // V4 TASK-018: the burpees' own saved guidance, as Review and /workout state it — never a number.
    expect(exercises.find((exercise) => exercise.name === BURPEES.name)?.target).toBe('Bodyweight')
    expect(exercises.find((exercise) => exercise.name === BURPEES.name)?.target ?? '').not.toMatch(WEIGHT)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-015-04 — actuals stay one optional scalar weight
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-015-04 the logged actual stays one optional scalar weight; no fabricated measurement; bounds never performed weight; rep and weight ranges separate', () => {
  it('starts the actual weight blank, keeps 30 lb (outside 20–25) as the set’s one actual, and the row keeps its range — saved, reloaded and in History', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    const snapshot = await started(lane, withThrusterRange(acceptance))
    const row = savedRow(snapshot, THRUSTER.exerciseId).exercise
    expect(acceptedTargetPrefill(row)).toBeNull()
    lane.sessions.logSet({ workout_exercise_id: row.id, set_number: 1, actual_reps: 8, weight: 30, weight_unit: 'lb', effort: 'about_right', mutation_revision: 1 })

    const sessions = sessionsOf(lane)
    const reloaded = await sessions.snapshot(snapshot.session.id)
    if (!reloaded.ok || reloaded.value === null) throw new Error('reload read nothing')
    const after = savedRow(reloaded.value, THRUSTER.exerciseId)
    expect(after.exercise).toMatchObject({ load_type: 'none', load_value: null, load_range: RANGE })
    expect(after.set_logs.map(performedLoad)).toEqual([{ role: 'performed', weight: 30, unit: 'lb' }])
    expect(targetRowLoad(after.exercise, 'lb')).toBe('20–25 lb per hand')

    const completed = await sessions.complete(snapshot.session.id, 40)
    expect(completed.ok).toBe(true)
    const performed = await sessions.asPerformed(snapshot.session.id)
    if (!performed.ok || performed.value === null) throw new Error('history read nothing')
    const shown = sessionDetail(performed.value).sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((exercise) => exercise.name === THRUSTER.name)!
    expect(shown.target).toBe('20–25 lb per hand')
    expect(shown.sets.map((set) => set.weight)).toEqual(['30 lb'])
  })

  it('the evidence reads 30 lb as performed and the range as prescribed; adaptation excludes the ranged attempt; no bound or midpoint is ever a performed weight', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    const snapshot = await started(lane, withThrusterRange(acceptance))
    const row = savedRow(snapshot, THRUSTER.exerciseId).exercise
    lane.sessions.logSet({ workout_exercise_id: row.id, set_number: 1, actual_reps: 8, weight: 30, weight_unit: 'lb', effort: 'about_right', mutation_revision: 1 })
    // Set 2 logged with no weight: not recorded — never filled from a bound.
    lane.sessions.logSet({ workout_exercise_id: row.id, set_number: 2, actual_reps: 8, weight: null, weight_unit: 'lb', effort: null, mutation_revision: 1 })
    const sessions = sessionsOf(lane)
    expect((await sessions.complete(snapshot.session.id, 40)).ok).toBe(true)

    const evidence = observationEvidence({
      userId: USER,
      window: { offset: 0, limit: 30, sessionsRead: 1, hasMore: false },
      reconstructions: [performedEvidenceSchema.parse(await rawPerformed(lane, snapshot.session.id, acceptance.is_deload))],
      restDays: [],
    })
    const prescription = evidence.sessions[0].blocks.flatMap((block) => block.prescriptions).find((entry) => entry.exerciseId === THRUSTER.exerciseId)!
    expect(prescription.load).toEqual({ kind: 'range', range: RANGE })
    expect(prescription.sets.map((set) => set.load)).toEqual([{ value: 30, unit: 'lb' }, null])
    const { attempts, excluded } = advisoryAttempts(evidence)
    expect(attempts.find((attempt) => attempt.context.exerciseId === THRUSTER.exerciseId)).toBeUndefined()
    expect(excluded.find((entry) => entry.exerciseId === THRUSTER.exerciseId)?.exclusions).toContain('conditioning_range')
    const loads = JSON.stringify({ attempts, sets: prescription.sets.map((set) => set.load) })
    expect(loads).not.toMatch(/"value":(20|22\.5|25)\b/)
    expect(prescribedLoadTarget(row)).toEqual({ kind: 'range', range: RANGE })
  })

  it('formats that collect no individual load gain no fabricated measurement; a timed movement’s weight is only what was typed', () => {
    // The bodyweight movement has no load field and refuses a weight.
    expect(loadApplies({ equipment_used: BURPEES.equipment })).toBe(false)
    const columns = { ...thruster(RANGE), equipment_used: THRUSTER.equipment }
    const bodyweight = { ...burpees(), equipment_used: BURPEES.equipment }
    expect(movementActualFromDraft({ id: 'a', workoutExerciseId: 'w', prescription: bodyweight, partialRound: null, weightUnit: 'lb', draft: { amount: '', weight: '20' } }, 'amrap').ok).toBe(false)
    // The ranged thruster's timed entry: blank is not recorded; a typed 30 is the one weight.
    expect(movementActualFromDraft({ id: 'a', workoutExerciseId: 'w', prescription: columns, partialRound: null, weightUnit: 'lb', draft: { amount: '', weight: '' } }, 'amrap')).toEqual(ok(null))
    const typed = movementActualFromDraft({ id: 'a', workoutExerciseId: 'w', prescription: columns, partialRound: null, weightUnit: 'lb', draft: { amount: '', weight: '30' } }, 'amrap')
    expect(typed).toMatchObject({ ok: true, value: { weight: 30, weight_unit: 'lb', actual_reps: null } })
  })

  it('keeps rep-range and weight-range bounds separate: 3 × 8–12 reps · 20–25 lb per hand', () => {
    const both = prescriptionSchema.parse({
      ...thruster(RANGE), sets: 3, target_kind: 'range', target_value: null, target_min: 8, target_max: 12,
    })
    expect(both).toMatchObject({ target_min: 8, target_max: 12, load_range: { lower: 20, upper: 25 } })
    expect(prescriptionText(both)).toBe('3 × 8–12 reps')
    expect(targetRowLoad(both, 'lb')).toBe('20–25 lb per hand')
    expect(prescribedLoadTarget(both)).toEqual({ kind: 'range', range: RANGE })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-015-05 — overrides, legacy, offline, corrections, fallback
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-015-05 overrides keep one meaning; legacy single-weight, offline pending, correction lineage and unsupported-client fallback stay covered', () => {
  it('an explicit override keeps its one accepted meaning, and a ranged movement can carry none', () => {
    const composition = withThrusterRange(sessionAcceptanceSchema.parse({ ...baseAcceptance(), workout: rangeWorkout() }) as SessionAcceptance)
    const targets = preparedTargets({ acceptance: composition, contexts: [targetContextRow(USER), thrusterRecord(USER)], weightUnit: 'lb' })
    const overrides: LoadOverrides = new Map([
      [ROW_SITE, { weight: 30, unit: 'lb' as const }],
      [THRUSTER_SITE, { weight: 40, unit: 'lb' as const }],
    ])
    const shown = acceptTargets(composition, targets, overrides)
    expect(exerciseAt(shown, ROW_SITE)).toMatchObject({
      load_type: 'absolute', load_value: 30,
      load_recommendation: { accepted: { source: 'override', load: { value: 30, unit: 'lb', per_hand: true } } },
    })
    expect(exerciseAt(shown, THRUSTER_SITE)).toEqual(exerciseAt(composition, THRUSTER_SITE))
    // The contract refuses a range beside an accepted target: two meanings are never stored.
    expect(prescriptionSchema.safeParse({
      ...exerciseAt(shown, ROW_SITE), load_range: RANGE,
    }).success).toBe(false)
  })

  it('a legacy single-weight record reads exactly as before: one number, no range, no prefill', () => {
    const legacy = { load_type: 'absolute' as const, load_value: 25, equipment_used: 'dumbbells' }
    expect(targetRowLoad(legacy, 'lb')).toBe('25 lb')
    expect(prescribedRangeText({ ...legacy, load_range: null })).toBeNull()
    expect(prescribedLoadTarget(legacy)).toEqual({ kind: 'scalar', loadType: 'absolute', value: 25 })
    expect(prescribedLoad(legacy, 'lb')).toMatchObject({ text: '25 lb', range: null })
    expect(acceptedTargetPrefill(legacy)).toBeNull()
  })

  it('an offline pending observation on the ranged movement is one scalar weight, and nothing of the range', () => {
    const mutation = setObservationMutation({
      id: '00000000-0000-4000-8000-0000000015a1', exerciseId: '00000000-0000-4000-8000-0000000015a2', blockId: 'b',
      distanceUnit: null, weightUnit: 'lb',
      performed: { setNumber: 1, reps: 8, weight: 30, effort: 'about_right' } as never,
    })
    expect(mutation.values).toMatchObject({ weight: 30, weight_unit: 'lb', actual_reps: 8 })
    expect(JSON.stringify(mutation)).not.toMatch(/range|lower|upper|22\.5/)
  })

  it('correction lineage: a corrected set is read at its final revision with its own weight; the range never moves', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await accepted()
    const snapshot = await started(lane, withThrusterRange(acceptance))
    const row = savedRow(snapshot, THRUSTER.exerciseId).exercise
    lane.sessions.logSet({ workout_exercise_id: row.id, set_number: 1, actual_reps: 8, weight: 35, weight_unit: 'lb', effort: 'too_hard', mutation_revision: 2, last_mutation_id: '00000000-0000-4000-8000-0000000015c2' })
    expect((await sessionsOf(lane).complete(snapshot.session.id, 40)).ok).toBe(true)
    const evidence = observationEvidence({
      userId: USER,
      window: { offset: 0, limit: 30, sessionsRead: 1, hasMore: false },
      reconstructions: [performedEvidenceSchema.parse(await rawPerformed(lane, snapshot.session.id, acceptance.is_deload))],
      restDays: [],
    })
    const prescription = evidence.sessions[0].blocks.flatMap((block) => block.prescriptions).find((entry) => entry.exerciseId === THRUSTER.exerciseId)!
    expect(prescription.sets).toHaveLength(1)
    expect(prescription.sets[0]).toMatchObject({ revision: 2, corrected: true, load: { value: 35, unit: 'lb' } })
    expect(prescription.load).toEqual({ kind: 'range', range: RANGE })
  })

  it('unsupported-client fallback: the shipped readers name the gate and the rollback reader, and the client is the 4.3.0 reader', () => {
    // The envelope refuses a 4.2.0 caller (proved through the lane under AC-V4-015-02);
    // the client that reads ranges is the one that says it does.
    expect(read('src/data/generation.ts')).toContain('accept: GENERATION_V4_ACCEPT')
    expect(read('supabase/functions/_shared/envelope.ts')).toContain('shapesUnreadableBy(result.value.acceptance, capability.readerContract)')
    // The validator refuses ranges on every composing path: full, swap and section all call it.
    expect(read('supabase/functions/_shared/validate.ts')).toMatch(/for \(const violation of outputRangeViolations\(workout\)\)/)
    expect(outputRangeViolations(rangeWorkout(RANGE))).toEqual([{
      path: `sections[${CONDITIONING_INDEX}].blocks[0].exercises[0].load_range`,
      reason: 'rule_unset',
      message: 'conditioning load ranges are switched off; omit load_range and keep one load guidance',
    }])
    expect(outputRangeViolations(rangeWorkout())).toEqual([])
    // Under a reviewed rule a reply is still never the source.
    const underRule = outputRangeViolations(rangeWorkout(RANGE), TEST_RULE)
    expect(underRule).toHaveLength(1)
    expect(underRule[0].reason).not.toBe('rule_unset')
    expect(underRule[0].message).toBe('a load range comes only from the reviewed range source, never from the composition; omit load_range')
    expect(WEIGHT.test(prescribedRangeText({ load_range: { ...RANGE, version: 2 } }) ?? '')).toBe(false)
  })
})

/** The fixtures' thruster and burpees, re-exported here for the swap replies. */
function thruster(range: LoadRange | null = null): Prescription {
  return rangedConditioning(range).blocks[0].exercises[0]
}
function burpees(): Prescription {
  return rangedConditioning().blocks[0].exercises[1]
}
