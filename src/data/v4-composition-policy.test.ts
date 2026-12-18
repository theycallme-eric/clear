/**
 * V4 TASK-009 (REQ-008) — one Balanced composition policy for full, section
 * and swap generation. Producer proof, offline: the shared policy text, the
 * code half of the policy (`src/state/composition-policy.ts`), the complete
 * assembled request for each path, the duration estimate and the guide
 * contract. The Review route proof is TASK-016's; no model or backend is called.
 *
 *   AC-V4-008-03  conditioning is usual; omission is supported only by prepared
 *                 multi-session context showing reliable recent substantial
 *                 conditioning (strictly over 50% of allotted time) or by an
 *                 honest short budget; accessories are never dropped because
 *                 conditioning is; missing history keeps the baseline; no
 *                 compensation engine, quota or weighting window.
 *   AC-V4-008-04  purposeful core is integrated; standalone core is lowest
 *                 priority, may rise modestly, is never a mandatory catch-up;
 *                 bracing is not a dose and missing logs create no deficit.
 *   AC-V4-008-05  duration counts preparation, cooldown, setup, transitions,
 *                 separate sides and prescribed rest; history drives recurrence
 *                 and complementary patterns without forced alternation or
 *                 quotas.
 *   AC-V4-008-07  one shared policy for full, section and swap; superseded
 *                 Goal/intensity/core instructions removed at their producers;
 *                 request/output contracts unchanged (the strict size check is
 *                 `v4-assembled-prompt-size.test.ts`).
 *   Objective     preparation guides are emitted only in TASK-002's guide
 *                 contract, and only to the 4.3.0 reader.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import type { MovementPattern, SectionCandidates, SectionType } from './candidates'
import { ErrorCode, err, ok } from '../state/errors'
import {
  ALLOCATION_PRIORITY,
  COMPOSITION_POLICY_VERSION,
  OPTIONAL_POOLS,
  PROTECTED_POOLS,
  SUBSTANTIAL_CONDITIONING_SHARE,
  compositionContextOf,
  isOptionalPool,
  isSubstantialConditioning,
  readPreparedContext,
  requiredPoolsOf,
  resolvePools,
  supportsConditioningOmission,
} from '../state/composition-policy'
import { createLogger, type LogLevel } from '../state/logger'
import {
  PROGRAM_SECTIONS,
  RECOVERY_SECTIONS,
  resolveProgram,
  resolveProgramContext,
} from '../state/program'
import {
  CONTRACT_VERSION,
  PREPARATION_GUIDE_TITLES,
  V4_CONTRACT_VERSION,
  V4_SETUP_DEFAULTS,
  generationRequestSchema,
  sessionAcceptanceSchema,
  sessionSnapshotSchema,
  v4ShapesIn,
  type GenerationOutput,
  type GenerationRequest,
  type SessionSnapshot,
  type SwapRequest,
} from '../state/schemas'
import { anchorRehearsalLinks } from '../state/v4-contracts'
import {
  SIDES_PER_SIDED_SET,
  TRANSITION_SECONDS,
  WORK_PER_SET_SECONDS,
  estimateDuration,
} from '../../supabase/functions/_shared/duration.ts'
import {
  createGenerationComposer,
  createGenerationDatabase,
  performGeneration,
} from '../../supabase/functions/_shared/generate.ts'
import { factsFromRows, type CatalogReader } from '../../supabase/functions/_shared/hydrate.ts'
import {
  preparationFor,
  preparationGuideFor,
  withPreparationGuides,
} from '../../supabase/functions/_shared/preparation-guides.ts'
import {
  BALANCED_COMPOSITION,
  OUTPUT_CONTRACT,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  assemblePrompt,
  buildUserMessage,
  type PromptInput,
} from '../../supabase/functions/_shared/prompt.ts'
import {
  assembleSwapPrompt,
  createSwapComposer,
  performSwap,
  resolveSwapScope,
  swapDirective,
  swapPromptInput,
  type SwapDatabase,
} from '../../supabase/functions/_shared/swap.ts'
import { SoftCheck, observeQuality, validateComposition } from '../../supabase/functions/_shared/validate.ts'
import { acceptanceFor } from '../../supabase/functions/_shared/persist.ts'
import { hydrate } from '../../supabase/functions/_shared/hydrate.ts'
import {
  CANDIDATE_LIBRARY,
  TODAY,
  catalogRowFixture,
  promptInput,
  sectionFixture,
} from '../test/generation-prompt-fixtures'
import { VALID_RESPONSE, claudeResponse } from '../test/generation-response-fixtures'
import { makePrescription, makeWorkoutBlock } from '../test/factories'
import {
  CONTEXT_SESSIONS,
  PREPARED_CONTEXT_BLOCK,
  preparedContextFixture,
  summaryFixture,
} from '../test/v4-composition-fixtures'
import { parseCompletion } from '../../supabase/functions/_shared/claude.ts'

const PROJECT_URL = 'https://composition.invalid'
const ANON_KEY = 'anon-key-not-a-secret'
const ACCESS_TOKEN = 'caller-access-token'
const API_KEY = 'sk-ant-api03-ThisIsNotARealKeyItIsAFixture'
const USER_ID = '00000000-0000-4000-8000-0000000000f9'
const LOCATION_ID = '00000000-0000-4000-8000-00000000009a'
const BALANCED = resolveProgram(false)
const RECOVERY = resolveProgram(true)

/** The recorded model response, parsed by the edge parser, fresh each time. */
function recorded(): GenerationOutput {
  const parsed = parseCompletion(VALID_RESPONSE)
  if (!parsed.ok) throw new Error('the valid fixture no longer parses')
  return structuredClone(parsed.value)
}

const sectionsOf = (workout: GenerationOutput) => workout.sections.map((section) => section.section_type)

// ─────────────────────────────────────────────────────────────────────────────
// An offline PostgREST that answers like the candidate SQL (TASK-005's shape)
// ─────────────────────────────────────────────────────────────────────────────

/** Each pool's catalog, in the fixture library's real ids. */
const POOLS: Partial<Record<SectionType, readonly string[]>> = {
  warmup: ['90-90-stretch', 'cat-cow', 'worlds-greatest-stretch'],
  primary_lift: ['back-squat', 'deadlift', 'front-squat'],
  accessory: ['bulgarian-split-squat', 'glute-bridge', 'walking-lunges'],
  core: ['glute-bridge', 'cat-cow'],
  conditioning: ['box-jumps', 'air-squat', 'walking-lunges'],
  cooldown: ['90-90-stretch', 'cat-cow'],
}

const FULL_GYM = ['barbell', 'bodyweight', 'box', 'dumbbells']

interface Athlete {
  readonly excludedExercises?: readonly string[]
  readonly excludedPatterns?: readonly MovementPattern[]
}

function candidateRow(id: string, available: readonly string[]) {
  const candidate = CANDIDATE_LIBRARY[id]
  const usable = candidate.usableEquipment.filter((equipment) => available.includes(equipment))
  if (usable.length === 0) return null
  return {
    exercise_id: candidate.exerciseId,
    name: candidate.name,
    movement_patterns: candidate.patterns,
    primary_patterns: candidate.primaryPatterns,
    exercise_role: candidate.role,
    component_movements: candidate.components,
    muscles: candidate.muscles,
    can_be_primary: candidate.canBePrimary,
    usable_equipment: usable,
  }
}

function eligible(athlete: Athlete, section: SectionType) {
  return (POOLS[section] ?? [])
    .filter((id) => !(athlete.excludedExercises ?? []).includes(id))
    .filter((id) => !CANDIDATE_LIBRARY[id].patterns.some((pattern) => (athlete.excludedPatterns ?? []).includes(pattern)))
    .map((id) => candidateRow(id, FULL_GYM))
    .filter((row) => row !== null)
}

/** A V4 profile (the six setup-default pools) over the stubbed SQL. */
function backend(athlete: Athlete = {}) {
  const calls: { path: string; body: Record<string, unknown> | null }[] = []
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace('/rest/v1/', '')
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    calls.push({ path, body })
    switch (path) {
      case 'rpc/generation_candidate_sets_for_goal': {
        const sections = body?.p_goal === 'active_recovery' ? RECOVERY_SECTIONS : V4_SETUP_DEFAULTS.enabled_sections
        return Response.json(sections.map((section) => {
          const rows = eligible(athlete, section)
          return { section, relaxed: rows.length < Number(body?.p_floor), candidates: rows }
        }))
      }
      case 'rpc/generation_refusal_diagnostics':
        return Response.json((body?.p_sections as SectionType[]).map((section) => ({
          section, catalog_exercises: (POOLS[section] ?? []).length, equipped_exercises: (POOLS[section] ?? []).length,
        })))
      default:
        // Constraints, history, anchors and conditioning: none on record.
        return Response.json([])
    }
  }) as typeof globalThis.fetch
  return {
    calls,
    db: createGenerationDatabase({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch }),
  }
}

function requestFor(overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return generationRequestSchema.parse({
    request_id: 'req_task009_policy',
    goal: 'balanced',
    date: TODAY,
    focus: 'lower_body',
    requested_intensity: 6,
    requested_duration_mins: 45,
    location_id: LOCATION_ID,
    notes: null,
    deload: false,
    ...overrides,
  })
}

const catalog: CatalogReader = async (ids) => {
  const rows = ids.map(catalogRowFixture)
  return ok(factsFromRows(rows, new Map(rows.map((row) => [row.id, row.name]))))
}

/** One full generation over the real reader and composer; the model is a recording. */
async function generate(options: {
  readonly athlete?: Athlete
  readonly request?: GenerationRequest
  readonly context?: unknown
  readonly readerContract?: string
} = {}) {
  const server = backend(options.athlete)
  const db = options.context === undefined
    ? server.db
    : { ...server.db, trainingContext: async () => ok(options.context) }
  const inputs: PromptInput[] = []
  const messages: { system: string; user: string }[] = []
  const anthropic = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { system: string; messages: { content: string }[] }
    messages.push({ system: body.system, user: body.messages[0].content })
    return new Response(claudeResponse(VALID_RESPONSE, { input: 4000, output: 900 }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }) as typeof globalThis.fetch
  const compose = createGenerationComposer({
    apiKey: API_KEY,
    fetch: anthropic,
    assemble: (input) => {
      inputs.push(input)
      return assemblePrompt(input)
    },
  })
  const logs: { level: LogLevel; line: string }[] = []
  const logger = createLogger({ scope: 'generate-workout', sink: { write: (level, line) => void logs.push({ level, line }) } })
  const request = options.request ?? requestFor()
  const result = await performGeneration(
    request,
    { userId: USER_ID, requestId: request.request_id, now: () => 0, logger, readerContract: options.readerContract },
    { db, catalog, composer: ({ validate }) => compose({ validate }) },
  )
  return { result, calls: server.calls, inputs, messages, logs }
}

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-008-03
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-008-03 conditioning is usual; omission needs reliable substantial context or an honest short budget', () => {
  it('states the allocation priority and the conditioning rule once, in the shared policy', () => {
    expect(ALLOCATION_PRIORITY).toEqual([
      'preparation',
      'anchor',
      'first_accessory_grouping',
      'conditioning',
      'additional_accessories',
      'standalone_core',
    ])
    expect(BALANCED_COMPOSITION).toContain(
      'Allocate time by priority: relevant preparation, a meaningful\nanchor and its rest, the first useful accessory grouping, one meaningful conditioning piece, more\naccessories, then optional standalone core.',
    )
    expect(BALANCED_COMPOSITION).toContain('These are priorities, not required sections; order\nexecution to suit the session.')
    // V4 TASK-010 (REQ-009, prompt 5.7.0): conditioning may carry substantial load.
    expect(BALANCED_COMPOSITION).toContain('Include conditioning most of the time; it may be heavily loaded.')
    expect(BALANCED_COMPOSITION).toContain(
      'It may be omitted only if PREPARED\nCONTEXT marks recent substantial conditioning or no meaningful piece fits; keep accessories either\nway.',
    )
    expect(BALANCED_COMPOSITION).toContain('No context keeps this baseline; no quota or compensation.')
    // A short budget drops by reverse priority, never with a token finisher.
    expect(SYSTEM_PROMPT).toContain(
      'When short, drop by\nreverse priority: more accessories and standalone core, then conditioning, never a token finisher.',
    )
    // Conditioning is fitted to what protected work leaves, not sized as the
    // Goal-era "30-minute conditioning request".
    expect(SYSTEM_PROMPT).toContain('Fit conditioning to the time protected work leaves')
    expect(SYSTEM_PROMPT).not.toMatch(/30-minute conditioning request|15–20 minutes of conditioning/)
  })

  it('marks substantial conditioning only when completed, measured and strictly over half — 22.5 of 45 minutes does not qualify', () => {
    expect(SUBSTANTIAL_CONDITIONING_SHARE).toBe(0.5)
    const session = (completed: boolean, share: number | null) => ({ completed, conditioning_share: share })
    expect(isSubstantialConditioning(session(true, 22.5 / 45))).toBe(false)
    expect(isSubstantialConditioning(session(true, 0.5))).toBe(false)
    expect(isSubstantialConditioning(session(true, 23 / 45))).toBe(true)
    expect(isSubstantialConditioning(session(true, 0.62))).toBe(true)
    // Not completed, or never measured: not reliable, so never marked.
    expect(isSubstantialConditioning(session(false, 0.9))).toBe(false)
    expect(isSubstantialConditioning(session(true, null))).toBe(false)
  })

  it('states the prepared context as facts — dates, attendance, unknown never zero — and computes no score, quota or window', () => {
    const message = buildUserMessage(promptInput({ context: preparedContextFixture() }))
    expect(message).toContain(`\n\n${PREPARED_CONTEXT_BLOCK}\n\n`)
    // Beside the recent history it summarizes, above everything it changes.
    expect(message.indexOf('RECENT HISTORY')).toBeLessThan(message.indexOf('PREPARED CONTEXT'))
    expect(message.indexOf('PREPARED CONTEXT')).toBeLessThan(message.indexOf('TRAINING HISTORY'))
    // Exactly one row is marked, and it is the completed 62% session.
    expect(message.split('\n').filter((line) => line.includes('substantial'))).toEqual([
      '2026-11-19 | lower_body | yes | 62% substantial | yes',
    ])
    // A just-over-half share is not hidden by rounding.
    const borderline = buildUserMessage(promptInput({
      context: preparedContextFixture([{ ...CONTEXT_SESSIONS[0], conditioning_share: 0.504 }]),
    }))
    expect(borderline).toContain('| 50.4% substantial |')
    // The movement guidance in the same document is numeric filling's: its
    // demonstrated load never reaches composition.
    expect(message).not.toMatch(/102\.5|\bkg\b/)
    // No derived score, window or quota is added: the block is the rows.
    const block = message.slice(message.indexOf('PREPARED CONTEXT'), message.indexOf('\n\nTRAINING HISTORY'))
    expect(block).toBe(PREPARED_CONTEXT_BLOCK)
    expect(block).not.toMatch(/score|quota|window|weight|deficit|surplus|omit/i)
  })

  it('keeps the ordinary baseline with missing, thin or unreadable context', () => {
    const none = 'PREPARED CONTEXT\nnone'
    expect(buildUserMessage(promptInput())).toContain(`\n\n${none}\n\n`)
    expect(buildUserMessage(promptInput({ context: null }))).toContain(none)
    const noSummary = { ...preparedContextFixture(), summary: null }
    expect(buildUserMessage(promptInput({ context: noSummary }))).toContain(none)
    const empty = { ...preparedContextFixture(), summary: { ...summaryFixture([]), periods: [] } }
    expect(compositionContextOf(empty)).toBeNull()
    const unreadable = { ...preparedContextFixture(), version: 9 } as unknown as ReturnType<typeof preparedContextFixture>
    expect(compositionContextOf(unreadable)).toBeNull()
    expect(buildUserMessage(promptInput({ context: unreadable }))).toContain(none)

    // Considering an omission needs a reliable over-half session; nothing else
    // — no context, exactly 50%, an unfinished or unmeasured session — does.
    expect(supportsConditioningOmission(null)).toBe(false)
    expect(supportsConditioningOmission(compositionContextOf(preparedContextFixture()))).toBe(true)
    const withoutSubstantial = CONTEXT_SESSIONS.filter((session) => session.date !== '2026-11-19')
    expect(supportsConditioningOmission(compositionContextOf(preparedContextFixture(withoutSubstantial)))).toBe(false)
  })

  it('reads a prepared context that is absent, failed or unreadable as the baseline, never a refusal', async () => {
    expect(await readPreparedContext(undefined)).toBeNull()
    expect(await readPreparedContext(async () => ok(null))).toBeNull()
    expect(await readPreparedContext(async () => ok({ version: 9 }))).toBeNull()
    expect(await readPreparedContext(async () => err({ code: ErrorCode.NETWORK_TIMEOUT, message: 'timeout' } as never))).toBeNull()
    expect(await readPreparedContext(async () => ok(preparedContextFixture()))).toEqual(preparedContextFixture())

    // Through full generation: a failed lookup composes on the baseline.
    const failed = await generate({ context: undefined })
    expect(failed.result.ok).toBe(true)
    expect(failed.messages[0].user).toContain('PREPARED CONTEXT\nnone')
    const server = backend()
    const db = { ...server.db, trainingContext: async () => err({ code: ErrorCode.PERSISTENCE_READ_FAILED, message: 'down' } as never) }
    const run = await performGeneration(requestFor(), { userId: USER_ID, requestId: 'req_task009_failed', now: () => 0 }, {
      db,
      catalog,
      composer: ({ validate }) => createGenerationComposer({
        apiKey: API_KEY,
        fetch: (async () => new Response(claudeResponse(VALID_RESPONSE), { status: 200 })) as typeof globalThis.fetch,
      })({ validate }),
    })
    expect(run.ok).toBe(true)
  })

  it('never refuses a workout for an empty conditioning pool, and keeps the accessories offered', async () => {
    // A limitation removes every conditioning candidate. TASK-005 refused the
    // whole workout for this; the policy leaves conditioning out instead.
    const athlete = { excludedExercises: ['box-jumps', 'air-squat', 'walking-lunges'] }
    const run = await generate({ athlete })

    expect(run.result.ok).toBe(true)
    expect(run.calls.map((call) => call.path)).not.toContain('rpc/generation_refusal_diagnostics')
    expect(run.inputs[0].request.effectiveSections).toEqual(['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'])
    expect(run.messages[0].user).toContain('enabled_sections: [warmup,primary_lift,accessory,core,cooldown]')
    expect(run.messages[0].user).toContain('CANDIDATES — accessory')
    expect(run.messages[0].user).not.toContain('CANDIDATES — conditioning')
    const resolved = run.logs.find((entry) => entry.line.includes('generation context resolved'))?.line ?? ''
    expect(resolved).toContain('"omittedPools":["conditioning"]')
    expect(resolved).toContain(`"compositionPolicy":"${COMPOSITION_POLICY_VERSION}"`)
  })

  it('still refuses before any model call when a protected pool is empty, naming only that pool', async () => {
    // Every accessory and every conditioning candidate excluded: accessories
    // are protected, conditioning is not, so the refusal names accessory alone.
    const athlete = { excludedExercises: ['bulgarian-split-squat', 'glute-bridge', 'walking-lunges', 'box-jumps', 'air-squat'] }
    const run = await generate({ athlete })

    expect(run.result.ok).toBe(false)
    if (run.result.ok) return
    expect(run.result.error.code).toBe(ErrorCode.GENERATION_NO_CANDIDATES)
    expect(run.result.error.details?.sections).toEqual(['accessory'])
    expect(run.messages).toHaveLength(0)
    const diagnostics = run.calls.find((call) => call.path === 'rpc/generation_refusal_diagnostics')
    expect(diagnostics?.body?.p_sections).toEqual(['accessory'])
  })

  it('splits pools by the policy: protected ones refuse, conditioning and core are left out', () => {
    expect([...PROTECTED_POOLS, ...OPTIONAL_POOLS].sort()).toEqual([...PROGRAM_SECTIONS].sort())
    expect(requiredPoolsOf(BALANCED)).toEqual(['warmup', 'primary_lift', 'accessory', 'cooldown'])
    expect(isOptionalPool(BALANCED, 'conditioning')).toBe(true)
    expect(isOptionalPool(BALANCED, 'accessory')).toBe(false)
    // An explicit Recovery session keeps its three fixed pools, all required.
    expect(requiredPoolsOf(RECOVERY)).toEqual(RECOVERY_SECTIONS)
    expect(RECOVERY_SECTIONS.some((section) => isOptionalPool(RECOVERY, section))).toBe(false)

    const pool = (section: SectionType, ids: readonly string[]): SectionCandidates =>
      ids.length === 0 ? { section, relaxed: true, candidates: [] } : sectionFixture(section, [...ids])
    const retrieved = [
      pool('warmup', ['cat-cow']),
      pool('primary_lift', ['back-squat']),
      pool('accessory', []),
      pool('core', []),
      pool('conditioning', []),
      pool('cooldown', ['cat-cow']),
    ]
    const split = resolvePools(BALANCED, retrieved)
    expect(split.refused).toEqual(['accessory'])
    expect(split.omitted).toEqual(['core', 'conditioning'])
    expect(split.composable.map((entry) => entry.section)).toEqual(['warmup', 'primary_lift', 'cooldown'])
    expect(split.judged.map((entry) => entry.section)).toEqual(['warmup', 'primary_lift', 'accessory', 'cooldown'])
  })

  it('accepts a composition that omits conditioning, and records accessories dropped with it as outside', () => {
    const input = promptInput({
      request: { ...promptInput().request, effectiveSections: PROGRAM_SECTIONS, enabledSections: PROGRAM_SECTIONS },
    })
    // The recording composes preparation, the anchor and accessories, and no
    // conditioning or core: valid, and within the priority.
    const kept = validateComposition(recorded(), input)
    expect(kept.ok).toBe(true)
    if (!kept.ok) return
    const priority = kept.value.quality.observations.find((entry) => entry.check === SoftCheck.COMPOSITION_PRIORITY)
    expect(priority?.status).toBe('within')
    expect(priority?.detail).toEqual(['omitted:conditioning', 'omitted:core'])

    // Dropping the accessories as well is never what the policy asks for. It
    // is recorded, not rejected: a very short request may honestly have no room.
    const dropped = recorded()
    dropped.sections = dropped.sections.filter((section) => section.section_type !== 'accessory')
    const thin = validateComposition(dropped, input)
    expect(thin.ok).toBe(true)
    if (!thin.ok) return
    const noted = thin.value.quality.observations.find((entry) => entry.check === SoftCheck.COMPOSITION_PRIORITY)
    expect(noted?.status).toBe('outside')
    expect(noted?.detail).toContain('missing:accessory')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-008-04
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-008-04 purposeful core is integrated; standalone core is lowest priority and never a catch-up', () => {
  it('states integrated core, lowest-priority standalone core, no catch-up, bracing as no dose and unknown as not absent', () => {
    expect(BALANCED_COMPOSITION).toContain(
      'Integrate purposeful core into accessory or conditioning work, ladders or EMOMs where it fits.',
    )
    expect(BALANCED_COMPOSITION).toContain(
      'Standalone core is lowest priority; it may rise modestly when known purposeful core is infrequent,\nnever as catch-up.',
    )
    expect(BALANCED_COMPOSITION).toContain('Bracing is no core dose; unknown is not absent.')
    expect(ALLOCATION_PRIORITY.at(-1)).toBe('standalone_core')
    // The superseded core instruction is gone at its source.
    expect(SYSTEM_PROMPT).not.toContain('Core uses useful complementary work')
    expect(SYSTEM_PROMPT).not.toContain('Core sets: 2 at low intensity')
    expect(SYSTEM_PROMPT).toContain('standalone core 2–3 sets')
  })

  it('states known purposeful core as yes or no, and a missing log as unknown — never a deficit', () => {
    const context = compositionContextOf(preparedContextFixture())
    expect(context?.sessions.map((session) => session.purposefulCore)).toEqual([true, null, false, true, null, null])
    const rows = PREPARED_CONTEXT_BLOCK.split('\n').slice(3)
    expect(rows.map((row) => row.split(' | ').at(-1))).toEqual(['yes', 'unknown', 'no', 'yes', 'unknown', 'unknown'])
  })

  it('never requires a core section: an empty core pool is left out, and a workout with no core is valid', async () => {
    const athlete = { excludedExercises: ['glute-bridge', 'cat-cow'] }
    const server = backend(athlete)
    const pools = await server.db.candidates(resolveProgramContext(requestFor()), USER_ID)
    expect(pools.ok).toBe(true)
    if (!pools.ok) return
    expect(pools.value.map((pool) => pool.section)).toEqual(['warmup', 'primary_lift', 'accessory', 'conditioning', 'cooldown'])
    expect(server.calls.map((call) => call.path)).not.toContain('rpc/generation_refusal_diagnostics')

    const input = promptInput({ request: { ...promptInput().request, effectiveSections: PROGRAM_SECTIONS, enabledSections: PROGRAM_SECTIONS } })
    expect(sectionsOf(recorded())).not.toContain('core')
    expect(validateComposition(recorded(), input).ok).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-008-05
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-008-05 duration counts preparation, cooldown, setup, transitions, separate sides and rest', () => {
  const block = (perSide: boolean, rest: number) =>
    makeWorkoutBlock({ exercises: [makePrescription({ sets: 3, per_side: perSide, rest_seconds: rest })] })
  const workoutOf = (sections: { type: SectionType; perSide?: boolean; rest?: number }[]): GenerationOutput => ({
    title: 'Fixture',
    overview: null,
    sections: sections.map(({ type, perSide = false, rest = 60 }) => ({
      section_type: type,
      section_title: type,
      section_notes: null,
      blocks: [block(perSide, rest)],
    })),
    estimated_duration_mins: 1,
  })

  it('counts preparation and cooldown, and a setup/transition allowance per movement and per section', () => {
    const main = estimateDuration(workoutOf([{ type: 'primary_lift' }]))
    const whole = estimateDuration(workoutOf([{ type: 'warmup' }, { type: 'primary_lift' }, { type: 'cooldown' }]))
    // Each structured section: 3 × 40 s work, 2 × 60 s rest, one transition per
    // movement; one more transition per section between them.
    const section = 3 * WORK_PER_SET_SECONDS + 2 * 60 + TRANSITION_SECONDS
    expect(main.seconds).toBe(section + TRANSITION_SECONDS)
    expect(whole.seconds).toBe(3 * (section + TRANSITION_SECONDS))
  })

  it('counts separate sides: each side of a per-side set is a working set’s work', () => {
    expect(SIDES_PER_SIDED_SET).toBe(2)
    const bilateral = estimateDuration(workoutOf([{ type: 'accessory' }]))
    const perSide = estimateDuration(workoutOf([{ type: 'accessory', perSide: true }]))
    expect(perSide.seconds - bilateral.seconds).toBe(3 * WORK_PER_SET_SECONDS)
    // Rest stays as prescribed: between sets, not between the two sides.
    expect(perSide.blocks[0].restSeconds).toBe(bilateral.blocks[0].restSeconds)
  })

  it('counts prescribed rest as prescribed — never shortened to fit', () => {
    const short = estimateDuration(workoutOf([{ type: 'primary_lift', rest: 60 }]))
    const anchorRest = estimateDuration(workoutOf([{ type: 'primary_lift', rest: 150 }]))
    expect(anchorRest.seconds - short.seconds).toBe(2 * 90)
    expect(SYSTEM_PROMPT).toContain('anchor about 3×5, 2–3 min rest; accessories 2–3×8–12, 60–90s rest')
    expect(SYSTEM_PROMPT).toContain('Never shorten prescribed rest.')
  })

  it('counts a saved Warm-up or Cooldown guide by its own minutes, so preparation still counts without blocks', () => {
    const structured = workoutOf([{ type: 'warmup', perSide: true }, { type: 'primary_lift' }])
    const guided = structuredClone(structured)
    guided.sections[0] = { ...guided.sections[0], blocks: [], preparation_guide: preparationGuideFor(structured.sections[0], structured) }
    const guide = guided.sections[0].preparation_guide
    expect(guide?.approx_duration_mins).toBe(Math.round(estimateDuration({ ...structured, sections: [structured.sections[0]] }).sections[0].seconds / 60))
    expect(estimateDuration(guided).sections[0].seconds).toBe((guide?.approx_duration_mins ?? 0) * 60)
  })

  it('tells composition to count all of it, and that the tolerance is a check rather than a target', () => {
    expect(SYSTEM_PROMPT).toContain(
      'Count\npreparation, cooldown, setup, transitions, separate sides and prescribed rest.',
    )
    expect(SYSTEM_PROMPT).toContain('its tolerance is a check, never a target.')
    expect(SYSTEM_PROMPT).toContain('More time earns useful work, not filler')
  })

  it('asks history for productive recurrence and complementary patterns, with no forced alternation or quota', () => {
    expect(SYSTEM_PROMPT).toContain(
      'Use supplied history for productive recurrence, complementary patterns\nand useful variety; no forced squat/hinge alternation, biceps every upper session or novelty quota.',
    )
    expect(SYSTEM_PROMPT).toContain('Useful lifts may repeat across days; do not infer absent history.')
    expect(SYSTEM_PROMPT).not.toContain('balance squat/hinge within lower-body work')
    expect(SYSTEM_PROMPT).not.toContain('press/pull within upper-body work')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-008-07
// ─────────────────────────────────────────────────────────────────────────────

const SESSION_ID = '00000000-0000-4000-8000-0000000000e1'
const SECTION_ID = '00000000-0000-4000-8000-0000000000e2'
const BLOCK_ID = '00000000-0000-4000-8000-0000000000e3'
const SLOT_ID = '00000000-0000-4000-8000-0000000000e4'
const NOW = '2026-11-20T10:00:00+00:00'

function snapshotFor(section: 'primary_lift' | 'conditioning'): SessionSnapshot {
  const exercise = section === 'primary_lift' ? 'back-squat' : 'box-jumps'
  return sessionSnapshotSchema.parse({
    state: 'prescribed',
    session: {
      id: SESSION_ID, user_id: USER_ID, location_id: LOCATION_ID, created_at: NOW, updated_at: NOW,
      date: '2026-11-20', title: 'Lower body', overview: null, session_focus: 'lower_body',
      goal_preset: 'balanced', requested_duration_mins: 45, effective_duration_target_mins: 45,
      computed_duration_mins: 41, actual_duration_mins: null, requested_intensity: 8, effective_intensity: 8,
      adjustment_reason: null, generation_notes: null, prompt_version: PROMPT_VERSION, contract_version: CONTRACT_VERSION,
      started_at: null, completed_at: null, abandoned_at: null, mood: null, session_notes: null, counts_for_streak: true,
    },
    sections: [{
      section: {
        id: SECTION_ID, session_id: SESSION_ID, created_at: NOW, updated_at: NOW, section_type: section,
        order_index: 0, section_title: section, section_notes: null,
      },
      blocks: [{
        block: {
          id: BLOCK_ID, section_id: SECTION_ID, created_at: NOW, order_index: 0, structure_type: 'standard',
          rounds: null, timer_type: 'none', timer_seconds: null, round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
        },
        exercises: [{
          exercise: {
            id: SLOT_ID, block_id: BLOCK_ID, exercise_id: exercise, order_index: 0, modality: 'reps', sets: 3,
            target_kind: 'fixed', target_value: 5, target_min: null, target_max: null, target_sequence: null,
            per_side: false, distance_unit: null, rest_seconds: 150, tempo: null, load_type: 'rir', load_value: 2,
            equipment_used: section === 'primary_lift' ? 'barbell' : 'box', is_interval_exercise: false,
            slot_id: SLOT_ID, replaces_id: null, origin: 'generated', created_at: NOW, superseded_at: null,
            revision_status: 'active', execution_status: 'not_started', exercise_notes: null,
          },
          set_logs: [],
        }],
      }],
    }],
  })
}

const swapRequest: SwapRequest = {
  request_id: 'req_task009_swap',
  session_id: SESSION_ID,
  mode: 'single',
  workout_exercise_id: SLOT_ID,
}

function scopeFor(section: 'primary_lift' | 'conditioning') {
  const scope = resolveSwapScope(snapshotFor(section), swapRequest)
  if (!scope.ok) throw new Error('the swap fixture no longer resolves')
  return scope.value
}

describe('AC-V4-008-07 one shared composition policy for full, section and swap, with path-specific context', () => {
  it('composes full and swap requests under the one system prompt, which carries the policy exactly once', async () => {
    expect(SYSTEM_PROMPT.split(BALANCED_COMPOSITION)).toHaveLength(2)
    expect(SYSTEM_PROMPT.match(/^BALANCED COMPOSITION$/gm)).toEqual(['BALANCED COMPOSITION'])
    expect(BALANCED_COMPOSITION).toContain('Full, section and swap requests share this policy.')

    const full = await generate({ context: preparedContextFixture() })
    expect(full.result.ok).toBe(true)
    expect(full.messages[0].system).toBe(SYSTEM_PROMPT)

    const scope = scopeFor('primary_lift')
    const swap = assembleSwapPrompt(
      swapPromptInput(scope, sectionFixture('primary_lift', ['back-squat', 'deadlift', 'front-squat']), [], TODAY, 'req_task009_swap', preparedContextFixture()),
      scope,
    )
    expect(swap.system).toBe(SYSTEM_PROMPT)
  })

  it('gives each path its own context: the full request, or the slot directive — both with the same prepared context', async () => {
    const full = await generate({ context: preparedContextFixture() })
    expect(full.inputs[0].context).toEqual(preparedContextFixture())
    expect(full.messages[0].user).toContain(PREPARED_CONTEXT_BLOCK)
    expect(full.messages[0].user).not.toContain('SWAP MODE')

    const scope = scopeFor('primary_lift')
    const input = swapPromptInput(scope, sectionFixture('primary_lift', ['back-squat', 'deadlift', 'front-squat']), [], TODAY, 'req_task009_swap', preparedContextFixture())
    const swap = assembleSwapPrompt(input, scope)
    expect(swap.user).toContain(PREPARED_CONTEXT_BLOCK)
    expect(swap.user.endsWith(swapDirective(scope))).toBe(true)
    expect(swapDirective(scope)).toContain('- keep its primary_lift role under BALANCED COMPOSITION; nothing outside the slot changes')
    // Without a lookup the swap, like the full request, is the baseline.
    expect(assembleSwapPrompt(swapPromptInput(scope, sectionFixture('primary_lift', ['back-squat']), [], TODAY, 'req_task009_swap'), scope).user)
      .toContain('PREPARED CONTEXT\nnone')
  })

  it('reads the swap’s prepared context through the same reader, and keeps the bounded correction path', async () => {
    const messages: { system: string; user: string }[] = []
    const anthropic = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { system: string; messages: { content: string }[] }
      messages.push({ system: body.system, user: body.messages[0].content })
      // A whole workout where one slot was asked for: refused, retried once.
      return new Response(claudeResponse(VALID_RESPONSE), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof globalThis.fetch
    const db: SwapDatabase = {
      snapshot: async () => ok(snapshotFor('conditioning')),
      constraints: async () => ok([]),
      candidates: async () => ok([sectionFixture('conditioning', ['box-jumps', 'air-squat', 'walking-lunges'])]),
      swapExercise: async () => { throw new Error('nothing is written') },
      swapBlock: async () => { throw new Error('nothing is written') },
      trainingContext: async () => ok(preparedContextFixture()),
    }
    const result = await performSwap(swapRequest, { userId: USER_ID, requestId: 'req_task009_swap' }, {
      db, catalog, composer: createSwapComposer({ apiKey: API_KEY, fetch: anthropic }), today: () => TODAY,
    })

    expect(result.ok).toBe(false)
    expect(messages).toHaveLength(2)
    expect(messages[0].system).toBe(SYSTEM_PROMPT)
    expect(messages[0].user).toContain(PREPARED_CONTEXT_BLOCK)
    // V4 TASK-007: the conditioning slot meets the REQUEST block's versioned
    // directive, which full generation states with the same line.
    expect(messages[0].user).toContain('conditioning_directive: v1 intensity 8 higher demand')
    expect(messages[0].user).toContain('- meet the REQUEST conditioning_directive')
    expect(messages[1].user).toContain('RETRY CORRECTION')
  })

  it('removes the superseded Goal, intensity and core instructions at the prompt, the swap directive and the validator', () => {
    for (const superseded of [
      /^PROGRAM$/m,
      'The program is balanced: coherent strength plus conditioning',
      'Standard reps by effective_intensity',
      'Primary sets: intensity',
      'Accessory sets: intensity',
      'Core sets: 2 at low intensity',
      'Core uses useful complementary work',
      /At intensity\s+1–3 omit loaded prep/,
      /- 1–2: bodyweight or very light/,
      'roughly 80–90%+',
      'Short sessions prioritize',
      'balance squat/hinge within lower-body work',
      '30-minute conditioning request',
      /goal|hypertrophy|experience/i,
    ]) {
      if (typeof superseded === 'string') expect(SYSTEM_PROMPT).not.toContain(superseded)
      else expect(SYSTEM_PROMPT).not.toMatch(superseded)
    }
    // Lifting follows the accepted ordinary bands whatever the intensity; only
    // conditioning demand reads it.
    expect(SYSTEM_PROMPT).toContain('- Lifting ignores intensity:')
    expect(SYSTEM_PROMPT).toContain('Lifting load ignores intensity, even without conditioning:')
    expect(SYSTEM_PROMPT).toContain('4. Focus relevance and conditioning intensity')
    expect(SYSTEM_PROMPT).toContain('Conditioning reps by intensity:')
    // The swap directive tells only a conditioning slot about intensity — V4
    // TASK-007: by pointing at the REQUEST's versioned conditioning directive,
    // never by restating a number.
    expect(swapDirective(scopeFor('primary_lift'))).not.toMatch(/intensity|conditioning_directive/)
    expect(swapDirective(scopeFor('conditioning'))).toContain('- meet the REQUEST conditioning_directive')
    expect(swapDirective(scopeFor('conditioning'))).not.toMatch(/intensity \d/)
  })

  it('observes the same set ceiling at every intensity, because lifting no longer scales with it', () => {
    const heavy = recorded()
    heavy.sections[1].blocks[0].exercises[0].sets = 4
    const deload = (requested: number) => observeQuality(heavy, promptInput({
      request: { ...promptInput().request, requestedIntensity: requested, effectiveIntensity: requested },
      training: { ...promptInput().training, directive: 'deload' },
    })).observations.find((entry) => entry.check === SoftCheck.DIRECTIVE_COMPLIANCE)?.detail
    const answers = [1, 5, 8, 10].map(deload)
    expect(new Set(answers.map((detail) => JSON.stringify(detail))).size).toBe(1)
    expect(answers[0]).toContain('sets:back-squat:4')
  })

  it('leaves the request and output contracts as they were: contract 4.2.0, the same output contract, the same request keys', () => {
    // V4 TASK-010 (REQ-009) moved the prompt to 5.7.0, V4 TASK-007 (REQ-007) to
    // 5.8.0, V4 TASK-013 (REQ-013) to 5.9.0 and the pre-release prompt/check
    // agreement fix to 5.10.0 and the compact answer to 5.11.0; the contract
    // version and request keys did not move.
    expect(PROMPT_VERSION).toBe('5.11.0')
    expect(CONTRACT_VERSION).toBe('4.2.0')
    // The output contract text, byte for byte. 5.10.0 narrowed its wording
    // (modality reps|time; distance_unit, overview and section_notes null) with
    // the same keys and the same parsed 4.2.0 schema; 5.11.0 asks for compact
    // JSON, drops those three keys and marks the left-out ones omit, with the
    // parsed schema unchanged (the server restores them, OMITTABLE_KEYS). The
    // 5.5.0–5.9.0 hash was
    // 882d4349e74319675f13f561df76ff8ff35e70350d525507a954d629e4e036fc and the
    // 5.10.0 hash 0ab8dfeb2d5d0306448b18c1193ad4453095475efc3a6de05bc104071d68d469.
    expect(createHash('sha256').update(OUTPUT_CONTRACT).digest('hex')).toBe(
      '124092b8ba334a3caba63979168575c2769973daa26580a564fc6f0ece53d099',
    )
    expect(Object.keys(generationRequestSchema.shape).sort()).toEqual([
      'date', 'deload', 'focus', 'goal', 'location_id', 'notes', 'request_id', 'requested_duration_mins', 'requested_intensity',
    ])
    // The complete request still ends with the unchanged output contract.
    expect(assemblePrompt(promptInput({ context: preparedContextFixture() })).user.endsWith(
      `OUTPUT CONTRACT\n${OUTPUT_CONTRACT}`,
    )).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Objective — preparation guides only in TASK-002's guide contract
// ─────────────────────────────────────────────────────────────────────────────

describe('preparation is emitted only in the TASK-002 guide contract, and only to the 4.3.0 reader', () => {
  async function acceptance() {
    const input = promptInput({ request: { ...promptInput().request, durationTargetMins: 45 } })
    const validated = validateComposition(recorded(), input)
    if (!validated.ok) throw new Error('the recording no longer validates')
    const hydrated = await hydrate(validated.value, catalog)
    if (!hydrated.ok) throw new Error('the recording no longer hydrates')
    const built = acceptanceFor(hydrated.value, input, {
      date: TODAY, locationId: LOCATION_ID, computedDurationMins: validated.value.duration.minutes,
    })
    if (!built.ok) throw new Error('the recording no longer builds an acceptance')
    return built.value
  }

  it('builds the Warm-up guide: its label, the composed movements by reference, GEN-06’s minutes and the anchor rehearsal', async () => {
    const accepted = await acceptance()
    const warmup = accepted.workout.sections[0]
    const guide = preparationGuideFor(warmup, accepted.workout)

    expect(guide).toEqual({
      version: 1,
      title: PREPARATION_GUIDE_TITLES.warmup,
      approx_duration_mins: 6,
      movements: [
        { exercise_id: 'cat-cow', equipment: 'bodyweight' },
        { exercise_id: 'worlds-greatest-stretch', equipment: 'bodyweight' },
      ],
      anchor_rehearsal: { exercise_id: 'back-squat', equipment: 'barbell' },
    })
    // No per-movement prescription, and nothing for a non-preparation section.
    expect(JSON.stringify(guide)).not.toMatch(/sets|target|load|rest|tempo/)
    expect(preparationGuideFor(accepted.workout.sections[1], accepted.workout)).toBeNull()
  })

  it('emits guide sections with no blocks, linked to the actual anchor, stamped 4.3.0 — and counted for the same minutes', async () => {
    const accepted = await acceptance()
    const guided = withPreparationGuides(accepted)
    expect(guided.ok).toBe(true)
    if (!guided.ok) return

    expect(sessionAcceptanceSchema.safeParse(guided.value).success).toBe(true)
    expect(guided.value.contract_version).toBe(V4_CONTRACT_VERSION)
    expect(v4ShapesIn(guided.value)).toEqual(['preparation_guide'])
    expect(guided.value.workout.sections[0].blocks).toEqual([])
    expect(anchorRehearsalLinks(guided.value.workout)).toEqual([{ sectionIndex: 0, link: 'linked' }])
    // Everything else is exactly as composed.
    expect(guided.value.workout.sections.slice(1)).toEqual(accepted.workout.sections.slice(1))
    expect(Math.abs(estimateDuration(guided.value.workout).minutes - estimateDuration(accepted.workout).minutes)).toBeLessThanOrEqual(1)
  })

  it('sends the 4.2.0 acceptance unchanged to every other reader', async () => {
    const accepted = await acceptance()
    const legacy = preparationFor(accepted, CONTRACT_VERSION)
    expect(legacy.ok && legacy.value).toBe(accepted)
    const v4 = preparationFor(accepted, V4_CONTRACT_VERSION)
    expect(v4.ok && v4ShapesIn(v4.value)).toEqual(['preparation_guide'])
  })

  it('does so end to end: full generation emits guides for the 4.3.0 reader and none otherwise', async () => {
    const current = await generate()
    expect(current.result.ok).toBe(true)
    if (!current.result.ok) return
    expect(v4ShapesIn(current.result.value.acceptance)).toEqual([])
    expect(current.result.value.acceptance.contract_version).toBe(CONTRACT_VERSION)

    const reader = await generate({ readerContract: V4_CONTRACT_VERSION })
    expect(reader.result.ok).toBe(true)
    if (!reader.result.ok) return
    const { acceptance: delivered } = reader.result.value
    expect(delivered.contract_version).toBe(V4_CONTRACT_VERSION)
    expect(delivered.workout.sections[0].preparation_guide?.anchor_rehearsal).toEqual({ exercise_id: 'back-squat', equipment: 'barbell' })
    expect(delivered.workout.sections[0].blocks).toEqual([])
    expect(delivered.computed_duration_mins).toBe(current.result.value.acceptance.computed_duration_mins)
  })
})
