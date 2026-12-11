/**
 * Workout V4 TASK-016 (#780) — REQ-008 AC-V4-008-06 (with AC-V4-008-01/02 at
 * the pipeline): a section regenerated on Review, and Review's movement swap,
 * on the same program, context and composition policy as full generation.
 *
 * The section path is the shipped `generate-section` pipeline mounted by the
 * offline generation test double (`composition-lane.ts`) with recorded model
 * replies over the committed seed's candidates; the full path is the shipped
 * `generate-workout` the same way. No model is called and nothing is metered.
 * The route proof is `e2e/v4/task-009-composition.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import { DURATION_TOLERANCE, estimateDuration } from '../../supabase/functions/_shared/duration.ts'
import { SYSTEM_PROMPT } from '../../supabase/functions/_shared/prompt.ts'
import {
  assembleSectionPrompt,
  performSectionRegeneration,
  sectionPromptInput,
  type SwapDependencies,
} from '../../supabase/functions/_shared/swap.ts'
import { assemblePrompt } from '../../supabase/functions/_shared/prompt.ts'
import { createError, ErrorCode, err, ok } from '../state/errors'
import { prescriptionSiteKey } from '../state/load-suggestions'
import {
  GENERATION_V4_ACCEPT,
  sessionAcceptanceSchema,
  type SessionAcceptance,
} from '../state/schemas'
import { isRegenerableSection, sectionRegenerationRefusal } from '../state/section-regeneration'
import { swapInComposition } from '../state/swap'
import { anchorRehearsalLinks, composedAnchor } from '../state/v4-contracts'
import {
  completion,
  createCompositionLane,
  promptCandidates,
  type ProviderReply,
} from '../test/generation-reliability/composition-lane'
import { PREPARED_CONTEXT_BLOCK, preparedContextFixture } from '../test/v4-composition-fixtures'
import {
  GUIDE_LANE,
  SHORT_MINUTES,
  anchor,
  guideRequest,
  oversizedConditioning,
  ordinaryWorkout,
  regeneratedAccessories,
  sectionReply,
  shortOverrunWorkout,
  shortWorkout,
} from '../test/v4-guide-fixtures'
import { createGenerationClient } from './generation'

const ACCESSORY = 2
const CONDITIONING = 3

/** The ordinary composition for the V4 reader, then a section request on it. */
async function reviewed(sectionReplies: readonly ProviderReply[]) {
  const lane = createCompositionLane(GUIDE_LANE, [completion(ordinaryWorkout()), ...sectionReplies])
  const generated = await lane.generate(guideRequest(45), undefined, GENERATION_V4_ACCEPT)
  expect(generated.status).toBe(200)
  const acceptance = sessionAcceptanceSchema.parse(generated.body.acceptance) as SessionAcceptance
  const regenerate = (section: number) =>
    lane.regenerateSection(
      { request_id: `req_task016_s${section}`, mode: 'section', section_index: section, acceptance },
      GENERATION_V4_ACCEPT,
    )
  return { lane, acceptance, regenerate }
}

/** One line of the REQUEST block. */
const requestLine = (user: string, key: string) => user.split('\n').find((line) => line.startsWith(`${key}:`))

describe('V4 TASK-016 section regeneration on Review (AC-V4-008-06)', () => {
  it('reuses the same program, context and composition policy: one system prompt, the request the workout was composed under, the same PREPARED CONTEXT, and only the section’s own pool', async () => {
    const { lane, regenerate } = await reviewed([completion(sectionReply(regeneratedAccessories()))])
    expect((await regenerate(ACCESSORY)).status).toBe(200)

    const [full, section] = lane.providerCalls()
    expect(section.system).toBe(full.system)
    expect(section.system).toBe(SYSTEM_PROMPT)
    expect(section.system.match(/BALANCED COMPOSITION/g)).toHaveLength(1)
    for (const key of ['program', 'recovery', 'focus', 'requested_intensity', 'duration_target_mins']) {
      expect(requestLine(section.user, key), key).toBe(requestLine(full.user, key))
    }
    expect(section.user).toContain('PREPARED CONTEXT\nnone')
    expect(full.user).toContain('PREPARED CONTEXT\nnone')
    expect(Object.keys(promptCandidates(section.user))).toEqual(['accessory'])
    expect(section.user).toContain('SECTION MODE: regenerate')
    expect(section.user).toContain('- keep its accessory role under BALANCED COMPOSITION; nothing outside the section changes')
    expect(section.user).toContain('Elsewhere in this workout (do not duplicate): cat-cow, leg-swings, rdl, farmers-carry, mountain-climbers, jump-rope, pigeon-stretch, childs-pose')
  })

  it('a prepared training context reaches the section prompt through the same reader full generation uses', async () => {
    const context = preparedContextFixture()
    const { acceptance } = await reviewed([])
    let captured: string | null = null
    const pool = {
      section: 'accessory' as const,
      relaxed: false,
      candidates: [{
        exerciseId: 'arnold-press', name: 'Arnold press', patterns: [], primaryPatterns: [], role: 'accessory',
        components: [], muscles: [], canBePrimary: false, usableEquipment: ['dumbbells'],
      }],
    }
    const deps = {
      db: {
        constraints: async () => ok([]),
        candidates: async () => ok([pool]),
        trainingContext: async () => ok(context),
      },
      catalog: async () => ok([]),
      composer: (options: { assemble: (input: never) => { user: string } }) => ({
        async compose(input: never) {
          captured = options.assemble(input).user
          return err(createError(ErrorCode.GENERATION_FAILED))
        },
      }),
      today: () => '2026-11-20',
    } as unknown as SwapDependencies
    const result = await performSectionRegeneration(
      { request_id: 'req_task016_ctx', mode: 'section', section_index: ACCESSORY, acceptance },
      { userId: 'u', requestId: 'req_task016_ctx' },
      deps,
    )
    expect(result.ok).toBe(false)
    expect(captured).toContain(PREPARED_CONTEXT_BLOCK)
    // The same block, line for line, that full generation states for that context.
    const input = sectionPromptInput(acceptance, ACCESSORY, pool as never, [], '2026-11-20', 'req_task016_ctx', context)
    expect(assembleSectionPrompt(input, acceptance, ACCESSORY).user).toContain(PREPARED_CONTEXT_BLOCK)
    expect(assemblePrompt(input).user).toContain(PREPARED_CONTEXT_BLOCK)
  })

  it('replaces the requested section with work in the same role and executable structure, preserves every other section and the anchor, and rechecks the whole session’s duration', async () => {
    const { acceptance, regenerate } = await reviewed([completion(sectionReply(regeneratedAccessories()))])
    const answer = await regenerate(ACCESSORY)
    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({ mode: 'section', section_index: ACCESSORY })
    const next = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance

    const replaced = next.workout.sections[ACCESSORY]
    expect(replaced.section_type).toBe('accessory')
    expect(replaced.blocks).toEqual(regeneratedAccessories().blocks)
    next.workout.sections.forEach((section, index) => {
      if (index !== ACCESSORY) expect(section).toEqual(acceptance.workout.sections[index])
    })
    expect(composedAnchor(next.workout)).toEqual(composedAnchor(acceptance.workout))
    expect(anchorRehearsalLinks(next.workout).map((link) => link.link)).toEqual(['linked', 'none'])
    // The whole session, rechecked with the replacement in it, under the unchanged tolerance.
    expect(next.computed_duration_mins).toBe(estimateDuration(next.workout).minutes)
    expect(next.computed_duration_mins!).toBeLessThanOrEqual(Math.round(45 * (1 + DURATION_TOLERANCE)))
    expect({ ...next, workout: null, computed_duration_mins: null }).toEqual({ ...acceptance, workout: null, computed_duration_mins: null })
  })

  it('an unmeetable request uses the existing bounded correction, then the typed error, and changes nothing', async () => {
    const { lane, regenerate } = await reviewed([
      completion(sectionReply(oversizedConditioning())),
      completion(sectionReply(oversizedConditioning())),
    ])
    const answer = await regenerate(CONDITIONING)
    expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(answer.body).toMatchObject({ code: 'GENERATION_FAILED', failure: 'generation.exhausted' })
    expect(answer.body).not.toHaveProperty('acceptance')
    const calls = lane.providerCalls()
    expect(calls).toHaveLength(3)
    expect(calls[2].user).toContain('RETRY CORRECTION')
    expect(calls[2].user).toContain('generation.duration_implausible')
    expect(calls[2].user).toContain('With this section the whole session no longer fits.')
    expect(lane.providerOverruns()).toBe(0)
  })

  it('a corrected reply after an oversized one is accepted: rest is never shortened to fit, the work is', async () => {
    const { regenerate, lane } = await reviewed([
      completion(sectionReply(oversizedConditioning())),
      completion(sectionReply(ordinaryWorkout().sections[CONDITIONING])),
    ])
    const answer = await regenerate(CONDITIONING)
    expect(answer.status).toBe(200)
    expect(lane.providerCalls()).toHaveLength(3)
    const next = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance
    expect(next.workout.sections[CONDITIONING].blocks[0].round_rest_seconds).toBe(60)
  })

  it('never silently regenerates the anchor and never regenerates preparation on its own: refused before any model call, and a reply carrying a primary or a staying movement is corrected', async () => {
    const { lane, acceptance, regenerate } = await reviewed([
      completion(sectionReply({ ...regeneratedAccessories(), blocks: [...regeneratedAccessories().blocks, ...anchor().blocks] })),
      completion(sectionReply(regeneratedAccessories())),
    ])
    expect(acceptance.workout.sections.map((_, index) => sectionRegenerationRefusal(acceptance.workout, index)))
      .toEqual(['preparation', 'anchor', null, null, 'preparation'])
    expect(isRegenerableSection(acceptance.workout, 9)).toBe(false)

    // The anchor's section, the Warm-up and Cooldown guides, and no section at all.
    for (const index of [1, 0, 4, 9]) {
      const refused = await regenerate(index)
      expect(refused.status).toBe(422)
      expect(refused.body).toMatchObject({ code: 'GENERATION_INVALID_PARAMS' })
      expect(JSON.stringify(refused.body)).not.toContain('acceptance')
    }
    expect(lane.providerCalls()).toHaveLength(1)

    const corrected = await regenerate(ACCESSORY)
    expect(corrected.status).toBe(200)
    const calls = lane.providerCalls()
    expect(calls).toHaveLength(3)
    expect(calls[2].user).toContain('rdl is elsewhere in this workout and cannot be repeated here')
    expect(calls[2].user).toContain('the anchor is not regenerated with another section; no primary prescription here')
  })
})

describe('V4 TASK-016 Review’s movement swap rechecks the whole session (AC-V4-008-06)', () => {
  it('keeps the slot’s role and prescription, preserves everything around it, and records GEN-06’s estimate of the session as it now stands', async () => {
    const { acceptance } = await reviewed([])
    const site = prescriptionSiteKey(ACCESSORY, 0, 1)
    const next = swapInComposition(acceptance, site, { exerciseId: 'arnold-press', equipment: 'dumbbells' })
    const before = acceptance.workout.sections[ACCESSORY].blocks[0].exercises[1]
    const after = next.workout.sections[ACCESSORY].blocks[0].exercises[1]
    expect({ ...after, exercise_id: before.exercise_id }).toEqual(before)
    next.workout.sections.forEach((section, index) => {
      if (index !== ACCESSORY) expect(section).toEqual(acceptance.workout.sections[index])
    })
    expect(next.computed_duration_mins).toBe(estimateDuration(next.workout).minutes)
  })
})

describe('V4 TASK-016 the shorter session drops extras first (AC-V4-008-02, pipeline)', () => {
  it('an overrun past the honest budget is refused once with the duration named, and the corrected session keeps preparation, the anchor and its rest and the first accessory grouping without a token finisher', async () => {
    const lane = createCompositionLane(GUIDE_LANE, [completion(shortOverrunWorkout()), completion(shortWorkout())])
    const answer = await lane.generate(guideRequest(SHORT_MINUTES), undefined, GENERATION_V4_ACCEPT)
    expect(answer.status).toBe(200)
    const calls = lane.providerCalls()
    expect(calls).toHaveLength(2)
    expect(calls[1].user).toContain(`against a ${SHORT_MINUTES} min target`)
    // The policy the model was given: tolerance is a check, extras drop first.
    expect(calls[0].system).toContain('BALANCED COMPOSITION')
    expect(Object.keys(promptCandidates(calls[0].user))).toEqual(expect.arrayContaining(['conditioning', 'core']))
    const accepted = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance
    expect(accepted.workout.sections.map((section) => section.section_type)).toEqual(['warmup', 'primary_lift', 'accessory', 'cooldown'])
    expect(accepted.workout.sections[1].blocks[0].exercises[0]).toMatchObject({ sets: 3, target_value: 5, rest_seconds: 150 })
    expect(accepted.computed_duration_mins!).toBeLessThanOrEqual(SHORT_MINUTES)
  })
})

describe('V4 TASK-016 the client asks generate-section for a section as the V4 reader', () => {
  it('posts the composition and the section, and answers the revised composition or the typed error', async () => {
    const { acceptance } = await reviewed([])
    const sent: { url: string; accept: string | null; body: unknown }[] = []
    let answer: unknown = { requestId: 'req_task016_client', mode: 'section', section_index: ACCESSORY, acceptance }
    let status = 200
    const client = createGenerationClient({
      auth: { getSession: async () => ok({ accessToken: 'token' } as never) },
      supabase: {
        url: 'https://clear.test',
        anonKey: 'anon',
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
          sent.push({ url: String(input), accept: new Headers(init?.headers).get('accept'), body: JSON.parse(String(init?.body)) })
          return new Response(JSON.stringify(answer), { status, headers: { 'Content-Type': 'application/json' } })
        }) as typeof fetch,
      },
      requestId: () => 'req_task016_client',
    })
    const ok200 = await client.regenerateSection({ acceptance, section_index: ACCESSORY })
    expect(ok200.ok && ok200.value.acceptance).toEqual(acceptance)
    expect(sent[0]).toMatchObject({
      url: 'https://clear.test/functions/v1/generate-section',
      accept: GENERATION_V4_ACCEPT,
      body: { request_id: 'req_task016_client', mode: 'section', section_index: ACCESSORY, acceptance },
    })

    answer = { code: 'GENERATION_FAILED', message: 'Could not generate workout. Try again.', requestId: 'req_task016_client', failure: 'generation.exhausted' }
    status = 500
    const failed = await client.regenerateSection({ acceptance, section_index: CONDITIONING })
    expect(failed.ok).toBe(false)
    if (!failed.ok) expect(failed.error).toMatchObject({ code: 'GENERATION_FAILED', failure: 'generation.exhausted' })
  })
})
