/**
 * Workout V4 TASK-020 (#784) — the offline generate-workout contract check.
 * OFFLINE CONTRACT EVIDENCE: recorded fixtures, no provider call, never
 * capability or behavioural proof. The task's first check.
 *
 *   AC-V4-020-02  An offline contract check exercises the changed
 *                 generate-workout request (compact context, intensity
 *                 directive, guide and range output) and response validation
 *                 with recorded fixtures and without calling the provider; it is
 *                 labelled offline contract evidence and is never reported as
 *                 capability or behavioral proof.
 *   AC-V4-020-07  Later paid workout-quality corpus/reviewer work and live
 *                 version verification remain separately invoked stages, and
 *                 this body runs no old-prompt control, pilot reuse, paid canary
 *                 or new corpus.
 *
 * What runs: the real V4 generation client (`createGenerationClient`, the
 * Accept it names, its response validation) posting to `composition-lane.ts`,
 * which mounts the shipped `generate-workout` — the envelope and its reader
 * gate, the prepared-context lookup (answered from recorded `training_contexts`
 * rows), the prompt, the validator and its bounded correction, hydration and
 * the guide and request-meaning producers — with the provider replaced by the
 * recorded replies in `v4-generation-contract-fixtures.ts`. A global `fetch`
 * guard fails the file on any network use. What a pass shows is that the
 * contract holds over these fixtures; it says nothing about what a deployed
 * model produces or how well (TASK-021's V4-LIVE-GEN-001 is the one metered
 * behaviour proof).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createGenerationClient, type GenerationInput } from './generation'
import {
  PREPARED_CONTEXT_NONE,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  byteLength,
} from '../../supabase/functions/_shared/prompt.ts'
import { COMPOSITION_POLICY_VERSION } from '../state/composition-policy'
import {
  GENERATION_V4_ACCEPT,
  REQUEST_MEANING_VERSION,
  V4_CONTRACT_VERSION,
  generationRequestSchema,
  v4ShapesIn,
  type GenerationRequest,
  type GenerationSuccess,
  type SessionAcceptance,
} from '../state/schemas'
import { anchorRehearsalLinks } from '../state/v4-contracts'
import { PREPARED_CONTEXT_BOUND } from '../state/v4-generation-context'
import { outputRangeViolations, prescribedRangeText } from '../state/v4-load-range'
import { THEN_CURRENT_RELEASE } from '../state/v4-fallback-set'
import { LANE_USER_ID, createCompositionLane, completion } from '../test/generation-reliability/composition-lane'
import {
  CONTRACT_DATE,
  CONTRACT_PREPARED_BLOCK,
  CONTRACT_REQUEST_ID,
  OFFLINE_CONTRACT_EVIDENCE,
  contractContextRows,
  contractRequest,
  correctedReply,
  rangedReply,
} from '../test/v4-generation-contract-fixtures'
import { INTENSITY_LANE } from '../test/v4-intensity-fixtures'
import { RANGE } from '../test/v4-range-fixtures'
import { git, gitShow } from '../test/v4-then-current-release'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(REPO_ROOT, path), 'utf8')

// Nothing here may reach a network: the provider and PostgREST are doubles
// handed to the modules as their `fetch`.
const realFetch = globalThis.fetch
const reachedNetwork: string[] = []
beforeAll(() => {
  globalThis.fetch = (async (input: unknown) => {
    reachedNetwork.push(String(input))
    throw new Error(`the offline contract check reached the network: ${String(input)}`)
  }) as typeof globalThis.fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  expect(reachedNetwork).toEqual([])
})

const PROJECT = 'https://clear.test'
const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

interface Sent {
  readonly accept: string | null
  readonly body: Record<string, unknown>
}

/** The V4 client, as the app builds it, posting to whatever `answer` does. */
function v4Client(answer: (body: GenerationRequest, accept: string | null) => Promise<Response>) {
  const sent: Sent[] = []
  const client = createGenerationClient({
    auth: { getSession: async () => ({ ok: true, value: { accessToken: 'lane-access-token' } }) } as never,
    supabase: {
      url: PROJECT,
      anonKey: 'anon',
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe(`${PROJECT}/functions/v1/generate-workout`)
        const accept = new Headers(init?.headers).get('accept')
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        sent.push({ accept, body })
        return answer(body as unknown as GenerationRequest, accept)
      }) as typeof globalThis.fetch,
    },
    requestId: () => CONTRACT_REQUEST_ID,
    today: () => CONTRACT_DATE,
  })
  return { client, sent }
}

/** The client input Generate hands over: the request minus what the client mints. */
function input(): GenerationInput {
  return Object.fromEntries(
    Object.entries(contractRequest()).filter(([key]) => key !== 'request_id' && key !== 'date'),
  ) as GenerationInput
}

/**
 * One Generate through the shipped function with the recorded replies: the
 * prepared-context lookup reads the recorded rows; the provider plays the
 * ranged reply, then the corrected one.
 */
async function generateOffline() {
  const lookups: string[] = []
  const lane = createCompositionLane(INTENSITY_LANE, [completion(rangedReply()), completion(correctedReply())], {
    trainingContexts: (async (url: RequestInfo | URL) => {
      lookups.push(String(url))
      return json(contractContextRows())
    }) as typeof globalThis.fetch,
  })
  let raw: Record<string, unknown> = {}
  const { client, sent } = v4Client(async (body, accept) => {
    const answer = await lane.generate(body, undefined, accept ?? undefined)
    raw = answer.body
    return json(answer.body, answer.status)
  })
  const result = await client.generate(input())
  if (!result.ok) throw new Error(`offline generation failed: ${JSON.stringify(result.error)}`)
  return { lane, lookups, sent, raw, success: result.value }
}

/** The `PREPARED CONTEXT` block of a user message, up to the next blank line. */
function preparedBlock(user: string): string {
  const start = user.indexOf('PREPARED CONTEXT')
  const end = user.indexOf('\n\n', start)
  return user.slice(start, end === -1 ? undefined : end)
}

const sectionTypes = (acceptance: SessionAcceptance) => acceptance.workout.sections.map((section) => section.section_type)

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-020-02
// ─────────────────────────────────────────────────────────────────────────────

describe(`AC-V4-020-02 ${OFFLINE_CONTRACT_EVIDENCE.label}: the changed generate-workout request (recorded fixtures; no provider call; not capability or behavioural proof)`, () => {
  it('sends the unchanged request body naming the 4.3.0 reader, and reads the prepared context once, as the athlete', async () => {
    const { sent, lookups, lane } = await generateOffline()

    expect(sent).toHaveLength(1)
    expect(sent[0].accept).toBe(GENERATION_V4_ACCEPT)
    // The wire request is the then-current request: the same nine keys, strict.
    expect(Object.keys(sent[0].body).sort()).toEqual(Object.keys(generationRequestSchema.shape).sort())
    expect(generationRequestSchema.parse(sent[0].body)).toEqual(contractRequest())

    // One bounded, user-scoped lookup of the stored records.
    expect(lookups).toHaveLength(1)
    const lookup = new URL(lookups[0])
    expect(lookup.pathname).toBe('/rest/v1/training_contexts')
    expect(lookup.searchParams.get('user_id')).toBe(`eq.${LANE_USER_ID}`)
    expect(lookup.searchParams.get('limit')).toBe(String(PREPARED_CONTEXT_BOUND.lookupRows))
    expect(lane.databaseRequests().filter((request) => request.path === '/training_contexts')).toHaveLength(1)
  })

  it('carries the compact prepared context within its declared bound, and the versioned conditioning directive', async () => {
    const { lane } = await generateOffline()
    const [first] = lane.providerCalls()

    expect(first.system).toBe(SYSTEM_PROMPT)
    expect(first.user).toContain(`requested_intensity: 8\nconditioning_directive: v1 intensity 8 higher demand\n`)
    expect(first.user).not.toMatch(/^effective_intensity:/m)

    // The compact context: the recent summary, and the anchor's direction only.
    const block = preparedBlock(first.user)
    expect(block).toBe(CONTRACT_PREPARED_BLOCK)
    expect(byteLength(block)).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.maxBytes)
    // No load, unit or per-hand meaning reaches the model; the record it cannot use is not stated.
    expect(block).not.toMatch(/\blb\b|\bkg\b|per hand|\b55\b|\b50\b/)
    expect(block).not.toContain('bench-press')
    // The cost is measured beside the request, not folded into it.
    const resolved = lane.logs().map((log) => JSON.parse(log.line) as Record<string, unknown>)
      .find((line) => line.msg === 'generation context resolved')
    expect(resolved?.preparedContextCost).toMatchObject({
      bound: PREPARED_CONTEXT_BOUND.version,
      addedBytes: byteLength(block) - byteLength(PREPARED_CONTEXT_NONE),
      movements: 1,
    })
  })

  it('refuses a model-emitted conditioning range through the bounded correction, and accepts the corrected reply', async () => {
    const { lane, success } = await generateOffline()

    // The validator's own rule, over the two recorded replies.
    expect(outputRangeViolations(rangedReply()).map((violation) => violation.reason)).toEqual(['rule_unset'])
    expect(outputRangeViolations(correctedReply())).toEqual([])

    // Two recorded replies were played: the range was refused once, with a correction naming it.
    expect(lane.providerCalls()).toHaveLength(2)
    expect(lane.providerOverruns()).toBe(0)
    const [, retry] = lane.providerCalls()
    expect(retry.user).toContain('load_range')
    expect(retry.user).toContain('conditioning load ranges are switched off; omit load_range')

    // Nothing ranged reaches the acceptance; the carry keeps its one load guidance.
    const { acceptance } = success
    expect(v4ShapesIn(acceptance)).not.toContain('load_range')
    const carry = acceptance.workout.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((exercise) => exercise.exercise_id === 'farmers-carry')
    expect(carry).toMatchObject({ load_type: 'none', load_value: null })
    expect(carry).not.toHaveProperty('load_range')
  })

  it('answers Warm-up and Cooldown as saved guides and the request meaning, stamped 4.3.0, through the client’s response validation', async () => {
    const { success } = await generateOffline()
    const { acceptance } = success

    expect(acceptance).toMatchObject({
      prompt_version: PROMPT_VERSION,
      contract_version: V4_CONTRACT_VERSION,
      requested_intensity: 8,
      request_meaning: {
        version: REQUEST_MEANING_VERSION,
        program: 'balanced',
        program_source: 'default',
        recovery: false,
        intensity_meaning: 'conditioning_demand',
        policy_version: COMPOSITION_POLICY_VERSION,
      },
    })
    expect(sectionTypes(acceptance)).toEqual(['warmup', 'primary_lift', 'accessory', 'conditioning', 'cooldown'])
    const [warmup, , , , cooldown] = acceptance.workout.sections
    expect(warmup).toMatchObject({
      blocks: [],
      preparation_guide: {
        version: 1,
        title: 'Warm-up',
        movements: [{ exercise_id: 'cat-cow', equipment: 'bodyweight' }, { exercise_id: 'leg-swings', equipment: 'bodyweight' }],
        anchor_rehearsal: { exercise_id: 'rdl', equipment: 'dumbbells' },
      },
    })
    expect(cooldown).toMatchObject({ blocks: [], preparation_guide: { version: 1, title: 'Cooldown', anchor_rehearsal: null } })
    expect(anchorRehearsalLinks(acceptance.workout)).toEqual([{ sectionIndex: 0, link: 'linked' }, { sectionIndex: 4, link: 'none' }])
    expect(v4ShapesIn(acceptance)).toEqual(['preparation_guide', 'request_meaning'])
  })

  it('validates the response: a malformed guide or range is a typed error, a well-formed range is read without a midpoint', async () => {
    const { raw } = await generateOffline()
    const answerWith = async (edit: (acceptance: SessionAcceptance) => SessionAcceptance) => {
      const body = structuredClone(raw) as unknown as GenerationSuccess
      const { client } = v4Client(async () => json({ ...body, acceptance: edit(body.acceptance) }))
      return client.generate(input())
    }
    const withCarry = (acceptance: SessionAcceptance, carry: Record<string, unknown>): SessionAcceptance => ({
      ...acceptance,
      workout: {
        ...acceptance.workout,
        sections: acceptance.workout.sections.map((section) => ({
          ...section,
          blocks: section.blocks.map((block) => ({
            ...block,
            exercises: block.exercises.map((exercise) =>
              exercise.exercise_id === 'farmers-carry' ? ({ ...exercise, ...carry } as typeof exercise) : exercise),
          })),
        })),
      },
    })
    const withWarmup = (acceptance: SessionAcceptance, warmup: Record<string, unknown>): SessionAcceptance => ({
      ...acceptance,
      workout: {
        ...acceptance.workout,
        sections: acceptance.workout.sections.map((section) =>
          section.section_type === 'warmup' ? ({ ...section, ...warmup } as typeof section) : section),
      },
    })

    // The unedited answer is accepted.
    expect((await answerWith((acceptance) => acceptance)).ok).toBe(true)

    const refused = {
      'a guide section that also carries blocks': (acceptance: SessionAcceptance) =>
        withWarmup(acceptance, { blocks: acceptance.workout.sections[1].blocks }),
      'a guide of an unknown version': (acceptance: SessionAcceptance) =>
        withWarmup(acceptance, { preparation_guide: { ...acceptance.workout.sections[0].preparation_guide, version: 2 } }),
      'a range beside a single load': (acceptance: SessionAcceptance) =>
        withCarry(acceptance, { load_type: 'absolute', load_value: 25, load_range: RANGE }),
      'a range whose bounds are out of order': (acceptance: SessionAcceptance) =>
        withCarry(acceptance, { load_range: { ...RANGE, lower: 30, upper: 25 } }),
      'a range without its per-hand meaning': (acceptance: SessionAcceptance) =>
        withCarry(acceptance, { load_range: Object.fromEntries(Object.entries(RANGE).filter(([key]) => key !== 'per_hand')) }),
    }
    for (const [name, edit] of Object.entries(refused)) {
      const result = await answerWith(edit)
      expect(result.ok, name).toBe(false)
    }

    // Readers before range output: a stored-contract range is accepted and read as its two bounds.
    const ranged = await answerWith((acceptance) => withCarry(acceptance, { load_range: RANGE }))
    expect(ranged.ok).toBe(true)
    const carry = ranged.ok
      ? ranged.value.acceptance.workout.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
          .find((exercise) => exercise.exercise_id === 'farmers-carry')
      : undefined
    expect(carry && prescribedRangeText(carry)).toBe('20–25 lb per hand')
  })

  it('is offline contract evidence: recorded replies only, no provider or network call, labelled, never capability or behavioural proof', async () => {
    const { lane } = await generateOffline()

    // Every reply came from the recorded fixtures; the provider double was never short of one.
    expect(lane.providerCalls()).toHaveLength(2)
    expect(lane.providerOverruns()).toBe(0)
    expect(reachedNetwork).toEqual([])
    expect(OFFLINE_CONTRACT_EVIDENCE).toEqual({
      label: 'offline contract evidence',
      replies: 'recorded fixtures played back by the provider double',
      providerCalls: 0,
      capabilityProof: false,
      behaviouralProof: false,
    })
    // How the release documents it.
    const doc = read('docs/specs/V4_FALLBACK_SET.md')
    expect(doc).toContain('| Offline contract evidence | TASK-020 | `src/data/v4-generation-contract.offline.test.ts`')
    expect(doc).toContain('never reported as capability or behavioural proof')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-020-07
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-020-07 later paid quality work and live version verification stay separately invoked; no old-prompt control, pilot reuse, paid canary or new corpus', () => {
  it('documents both later stages as separately invoked and not run by this body', () => {
    const doc = read('docs/specs/V4_FALLBACK_SET.md')
    const rows = doc.split('\n').filter((line) => line.startsWith('| '))
    const stage = (name: string) => rows.find((line) => line.startsWith(`| ${name} |`)) ?? ''
    expect(stage('Paid workout-quality corpus and reviewer work')).toMatch(/\| Separately invoked stage \|.*\| Not run by this body \|$/)
    expect(stage('Live version verification')).toMatch(/\| Separately invoked stage \|.*\| Not run by this body \|$/)
    expect(stage('Metered product-behaviour proof V4-LIVE-GEN-001')).toMatch(/\| TASK-021 \|.*PRE-007.*\| The only paid call in this body; not run by TASK-020 \|$/)
    expect(doc).toMatch(/This\s+body\s+runs\s+no\s+old-prompt\s+control,\s+no\s+pilot\s+reuse,\s+no\s+paid\s+canary[\s\S]{0,120}?and\s+no\s+new\s+corpus\./)
  })

  it('adds no old-prompt control, pilot, canary or corpus to the repository, and no metered script', () => {
    const base = THEN_CURRENT_RELEASE.commit
    // Everything this body changed since its base, committed or not.
    const changed = [
      ...git('diff', '--name-only', base).split('\n'),
      ...git('ls-files', '--others', '--exclude-standard').split('\n'),
    ].filter((path) => path !== '')
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.filter((path) => /corpus|canary|pilot|old[-_]?prompt|quality[-_]?review/i.test(path))).toEqual([])

    // No npm script was added or changed to run a model, a corpus or the paid release lane.
    const scriptsAt = (source: string) => (JSON.parse(source) as { scripts: Record<string, string> }).scripts
    const before = scriptsAt(gitShow(base, 'package.json').toString('utf8'))
    const after = scriptsAt(read('package.json'))
    const touched = Object.entries(after).filter(([name, command]) => before[name] !== command)
    expect(touched.filter(([, command]) => /core-loop|corpus|canary|pilot|quality|anthropic|live/i.test(command))).toEqual([])
  })
})
