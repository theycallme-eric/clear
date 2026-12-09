/**
 * The V4 pre-release prompt/check agreement fix (prompt 5.10.0): stand-in
 * model answers for the risky shapes (`src/test/v4-risky-shape-fixtures.ts`),
 * run through the real `validateComposition` over the committed seed's pools
 * and through the composer's one corrected retry — the mounted
 * `generate-workout` and `generate-section` pipelines of `composition-lane.ts`
 * with an injected provider double. No model, backend or network is reached.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GenerationFailure } from '../../supabase/functions/_shared/claude.ts'
import { durationCeilingMins, estimateDuration } from '../../supabase/functions/_shared/duration.ts'
import { assemblePrompt, buildUserMessage, type PromptInput } from '../../supabase/functions/_shared/prompt.ts'
import { validateComposition } from '../../supabase/functions/_shared/validate.ts'
import type { SectionCandidates } from './candidates'
import {
  GENERATION_V4_ACCEPT,
  generationSuccessSchema,
  sessionAcceptanceSchema,
  type GenerationOutput,
  type Prescription,
  type SessionAcceptance,
  type WorkoutSection,
} from '../state/schemas'
import { completion, createCompositionLane } from '../test/generation-reliability/composition-lane'
import {
  CORE_ONLY_IDS,
  FOR_TIME_CAP_SECONDS,
  RISKY_LANE,
  RISKY_MINUTES,
  alternatedEmomLadder,
  amrapBlock,
  answerOfSeconds,
  answerWith,
  cappedLadderBlock,
  coreInAccessorySection,
  coreInConditioningBlock,
  coreWithWrongEquipment,
  emomBlock,
  everyWindowEmomLadder,
  forTimeBlock,
  mixedAndOverrunAnswer,
  mixedModalityBlock,
  riskyRequest,
  seedPools,
  seedPromptInput,
  timedCarryBlock,
} from '../test/v4-risky-shape-fixtures'
import { sectionReply } from '../test/v4-guide-fixtures'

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

const LIMIT = durationCeilingMins(RISKY_MINUTES)

const without = (section: string) => (pools: SectionCandidates[]) => pools.filter((pool) => pool.section !== section)

function failure(result: ReturnType<typeof validateComposition>) {
  if (result.ok) throw new Error('the answer was accepted')
  return result.error
}

/** The full path's lane, played these replies, and the request it was sent. */
async function generate(...answers: readonly GenerationOutput[]) {
  const lane = createCompositionLane(RISKY_LANE, answers.map((answer) => completion(answer)))
  const response = await lane.generate(riskyRequest())
  return { lane, response }
}

/** What the retry was told: the user message's tail after the first attempt's. */
function correctionOf(lane: ReturnType<typeof createCompositionLane>): string {
  const [first, second] = lane.providerCalls()
  return second.user.slice(first.user.length)
}

describe('the seed-based request is the one generate-workout sends', () => {
  it('assembles, from the fixture input, the exact system prompt and user message the mounted pipeline sends', async () => {
    const { lane, response } = await generate(answerWith([emomBlock()]))
    expect(response.status).toBe(200)
    const [call] = lane.providerCalls()
    const assembled = assemblePrompt(await seedPromptInput())
    expect(call.system).toBe(assembled.system)
    expect(call.user).toBe(assembled.user)
  })
})

describe('timed structures and ladders validate against the seed pools', () => {
  it.each([
    ['an alternating EMOM', emomBlock],
    ['an AMRAP', amrapBlock],
    ['a for_time block with its cap', forTimeBlock],
    ['an every-window EMOM ladder on scheduled_starts', everyWindowEmomLadder],
    ['a capped for_time ladder', cappedLadderBlock],
  ])('accepts %s', async (_name, block) => {
    const result = validateComposition(answerWith([block()]), await seedPromptInput())
    expect(result.ok, result.ok ? '' : result.error.detail ?? '').toBe(true)
  })

  it('charges the for_time cap in full, as the prompt says ("a timed block\'s whole timer or cap")', async () => {
    const result = validateComposition(answerWith([forTimeBlock()]), await seedPromptInput())
    if (!result.ok) throw new Error(result.error.detail ?? result.error.code)
    const block = result.value.duration.blocks.find((entry) => entry.structureType === 'for_time')
    expect(block?.seconds).toBe(FOR_TIME_CAP_SECONDS)
  })

  it('refuses the every-window ladder written as a plain EMOM, naming the scheduled timing it needs', async () => {
    const refused = failure(validateComposition(answerWith([alternatedEmomLadder()]), await seedPromptInput()))
    expect(refused.code).toBe(GenerationFailure.MALFORMED)
    expect(refused.detail).toContain('ladder_timing {mode: scheduled_starts, rounds: 5, interval_seconds: 60, cap_seconds: null}')
  })
})

describe('one modality per conditioning block', () => {
  it('refuses reps beside a timed carry and timed rope in one conditioning block', async () => {
    const refused = failure(validateComposition(answerWith([mixedModalityBlock()]), await seedPromptInput()))
    expect(refused.code).toBe(GenerationFailure.MALFORMED)
    expect(refused.detail).toContain('sections[3].blocks[0].exercises: a conditioning block prescribes one modality')
    // It fits the limit, so the correction carries no duration line.
    expect(refused.detail).not.toContain('min limit')
  })

  it('accepts the same block all in time: the carry makes it a time block', async () => {
    expect(validateComposition(answerWith([timedCarryBlock()]), await seedPromptInput()).ok).toBe(true)
  })
})

describe('purposeful core inside accessory and conditioning work', () => {
  it('offers the core-only movements only in the core group, which is what made integration fail before 5.10.0', async () => {
    const pools = await seedPools()
    const ids = (section: string) => pools.find((pool) => pool.section === section)?.candidates.map((entry) => entry.exerciseId) ?? []
    for (const id of CORE_ONLY_IDS) {
      expect(ids('core'), id).toContain(id)
      expect(ids('accessory'), id).not.toContain(id)
      expect(ids('conditioning'), id).not.toContain(id)
    }
  })

  it('accepts core-group movements in accessory blocks when the request offers the core group, and says so on its heading', async () => {
    const input = await seedPromptInput()
    const result = validateComposition(answerWith([timedCarryBlock()], coreInAccessorySection()), input)
    expect(result.ok, result.ok ? '' : result.error.detail ?? '').toBe(true)
    expect(buildUserMessage(input)).toContain('\nCANDIDATES — core (also usable in accessory and conditioning)\n')
  })

  it('carries core-group movements in accessory blocks through the whole generate-workout pipeline on the first attempt', async () => {
    const { lane, response } = await generate(answerWith([timedCarryBlock()], coreInAccessorySection()))
    expect(lane.providerCalls()).toHaveLength(1)
    expect(response.status).toBe(200)
    const { acceptance } = generationSuccessSchema.parse(response.body)
    const accessory = acceptance.workout.sections.find((section) => section.section_type === 'accessory')
    expect(accessory?.blocks.flatMap((block) => block.exercises.map((exercise) => exercise.exercise_id))).toEqual([
      'three-point-row', 'plank', 'db-incline-press', 'dead-bugs',
    ])
  })

  it('accepts a core-group hold inside a timed conditioning block', async () => {
    const result = validateComposition(answerWith([coreInConditioningBlock()]), await seedPromptInput())
    expect(result.ok, result.ok ? '' : result.error.detail ?? '').toBe(true)
  })

  it('still checks the core candidate’s own equipment', async () => {
    const refused = failure(validateComposition(answerWith([timedCarryBlock()], coreWithWrongEquipment()), await seedPromptInput()))
    expect(refused.code).toBe(GenerationFailure.INVALID_REFERENCE)
    expect(refused.detail).toMatch(/exercises\[1\]\.equipment: 'dumbbells' is not usable equipment for pallof-press/)
  })

  it('neither tells nor allows it when the core group is not offered — a section regeneration or swap is offered one group', async () => {
    const input = await seedPromptInput(without('core'))
    expect(buildUserMessage(input)).not.toContain('also usable in')
    const refused = failure(validateComposition(answerWith([timedCarryBlock()], coreInAccessorySection()), input))
    expect(refused.code).toBe(GenerationFailure.INVALID_REFERENCE)
    expect(refused.detail).toContain("'plank' is not in the accessory candidate set")
    expect(refused.detail).not.toContain('or the core set')

    // One pool, as `sectionPromptInput` and `swapPromptInput` build it.
    const accessoryOnly = await seedPromptInput((pools) => pools.filter((pool) => pool.section === 'accessory'))
    expect(buildUserMessage(accessoryOnly)).not.toContain('also usable in')
    expect(validateComposition(sectionReply(coreInAccessorySection()), accessoryOnly).ok).toBe(false)
  })
})

describe('the duration limit, to the second', () => {
  it('accepts a session that computes to the limit and refuses one that rounds past it', async () => {
    const input = await seedPromptInput()
    const at = answerOfSeconds(LIMIT * 60 + 29)
    const over = answerOfSeconds(LIMIT * 60 + 30)
    expect(estimateDuration(at).minutes).toBe(LIMIT)
    expect(estimateDuration(over).minutes).toBe(LIMIT + 1)

    expect(validateComposition(at, input).ok).toBe(true)
    const refused = failure(validateComposition(over, input))
    expect(refused.code).toBe(GenerationFailure.DURATION_IMPLAUSIBLE)
    expect(refused.detail).toContain(`against a ${RISKY_MINUTES} min target, 1 min over the ${LIMIT} min limit`)
  })
})

describe('the correction reports a duration overrun beside the other failures', () => {
  it('reports modality and the overrun together, keeping the first failing check’s code', async () => {
    const refused = failure(validateComposition(mixedAndOverrunAnswer(), await seedPromptInput()))
    expect(refused.code).toBe(GenerationFailure.MALFORMED)
    const lines = (refused.detail ?? '').split('\n')
    expect(lines[0]).toContain('a conditioning block prescribes one modality')
    expect(lines.at(-1)).toMatch(/is the longest block at \d+ min .* over the 54 min limit\. Compose less work in that block rather than less rest\.$/)
  })

  it('tells the one retry both, through the composer, and the corrected answer reaches Review', async () => {
    const { lane, response } = await generate(mixedAndOverrunAnswer(), answerWith([timedCarryBlock()]))
    expect(lane.providerCalls()).toHaveLength(2)
    const correction = correctionOf(lane)
    expect(correction).toContain('RETRY CORRECTION')
    expect(correction).toContain(`The prior response failed: ${GenerationFailure.MALFORMED}.`)
    expect(correction).toContain('sections[3].blocks[0].exercises: a conditioning block prescribes one modality')
    expect(correction).toContain(`over the ${LIMIT} min limit`)
    expect(response.status).toBe(200)
    generationSuccessSchema.parse(response.body)
  })

  it('says nothing about duration when the answer does not parse', async () => {
    const unparsed = { ...mixedAndOverrunAnswer(), name: 'not a contract key' }
    const { lane, response } = await generate(unparsed as GenerationOutput, answerWith([timedCarryBlock()]))
    const correction = correctionOf(lane)
    expect(correction).toContain(`The prior response failed: ${GenerationFailure.MALFORMED}.`)
    expect(correction).not.toContain('min limit')
    expect(response.status).toBe(200)
  })

  it('reports the whole session’s overrun beside a regenerated section’s other failure', async () => {
    const oversized = answerWith([mixedModalityBlock(), { ...amrapBlock(), timer_seconds: 30 * 60 }]).sections[3]
    const lane = createCompositionLane(RISKY_LANE, [
      completion(answerWith([timedCarryBlock()])),
      completion(sectionReply(oversized)),
      completion(sectionReply(answerWith([timedCarryBlock()]).sections[3])),
    ])
    const generated = await lane.generate(riskyRequest(), undefined, GENERATION_V4_ACCEPT)
    expect(generated.status).toBe(200)
    const acceptance = sessionAcceptanceSchema.parse(generated.body.acceptance) as SessionAcceptance
    const regenerated = await lane.regenerateSection(
      { request_id: 'req_promptchecks_section', mode: 'section', section_index: 3, acceptance },
      GENERATION_V4_ACCEPT,
    )
    expect(regenerated.status).toBe(200)
    const [, first, second] = lane.providerCalls()
    // The section request is offered its one group: no core group, no core note.
    expect(first.user).not.toContain('CANDIDATES — core')
    expect(first.user).not.toContain('also usable in')
    const correction = second.user.slice(first.user.length)
    expect(correction).toContain('a conditioning block prescribes one modality')
    expect(correction).toContain('With this section the whole session no longer fits.')
    expect(correction).toContain(`over the ${LIMIT} min limit`)
  })
})

describe('a section regeneration refused by its scope check still reports the whole session’s overrun (repair round)', () => {
  /** A 35-minute AMRAP conditioning section: the whole session no longer fits with it. */
  const oversizedWith = (exercises: readonly Prescription[]): WorkoutSection => ({
    section_type: 'conditioning',
    section_title: 'Conditioning',
    section_notes: null,
    blocks: [{ ...amrapBlock(), timer_seconds: 35 * 60, exercises: [...exercises] }],
  })
  const burpees = amrapBlock().exercises[2]

  it.each([
    [
      'a movement repeated from elsewhere in the workout',
      oversizedWith([{ ...burpees, exercise_id: 'burpees' }, { ...burpees, exercise_id: 'three-point-row', equipment: 'dumbbells' }]),
      'three-point-row is elsewhere in this workout and cannot be repeated here',
    ],
    [
      'a primary prescription',
      oversizedWith([{ ...burpees, exercise_id: 'burpees', session_function: 'primary' }]),
      'the anchor is not regenerated with another section; no primary prescription here',
    ],
  ])('reports %s and the overrun together, and the one retry recovers', async (_case, oversized, scopeMessage) => {
    const lane = createCompositionLane(RISKY_LANE, [
      completion(answerWith([timedCarryBlock()])),
      completion(sectionReply(oversized)),
      completion(sectionReply(answerWith([timedCarryBlock()]).sections[3])),
    ])
    const generated = await lane.generate(riskyRequest(), undefined, GENERATION_V4_ACCEPT)
    expect(generated.status).toBe(200)
    const acceptance = sessionAcceptanceSchema.parse(generated.body.acceptance) as SessionAcceptance
    // The reviewer's precondition: with this section the session is past its limit.
    expect(estimateDuration({ ...acceptance.workout, sections: acceptance.workout.sections.map((section, index) =>
      index === 3 ? oversized : section) }).minutes).toBeGreaterThan(LIMIT)

    const regenerated = await lane.regenerateSection(
      { request_id: 'req_promptchecks_scope', mode: 'section', section_index: 3, acceptance },
      GENERATION_V4_ACCEPT,
    )

    // The verdict and budget are unchanged: refused once, corrected once, accepted.
    expect(lane.providerCalls()).toHaveLength(3)
    expect(regenerated.status).toBe(200)
    const [, first, second] = lane.providerCalls()
    const correction = second.user.slice(first.user.length)
    expect(correction).toContain(`The prior response failed: ${GenerationFailure.MALFORMED}.`)
    expect(correction).toContain(scopeMessage)
    expect(correction).toContain('With this section the whole session no longer fits.')
    expect(correction).toContain(`over the ${LIMIT} min limit`)
  })
})

describe('the fixtures stay seed-valid on their own', () => {
  it('validates every accepted stand-in in one composition: two conditioning blocks within the limit', async () => {
    const input: PromptInput = await seedPromptInput()
    for (const blocks of [[emomBlock(), cappedLadderBlock()], [forTimeBlock(), everyWindowEmomLadder()]]) {
      const result = validateComposition(answerWith(blocks), input)
      expect(result.ok, result.ok ? '' : result.error.detail ?? '').toBe(true)
    }
    // With core integrated into the accessories, one conditioning block still fits.
    const result = validateComposition(answerWith([emomBlock()], coreInAccessorySection()), input)
    expect(result.ok, result.ok ? '' : result.error.detail ?? '').toBe(true)
  })
})
