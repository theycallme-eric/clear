/**
 * V4 TASK-005 (REQ-005) — one effective Balanced program, and no Experience,
 * across full, section and swap generation.
 *
 *   AC-V4-005-01  one resolved program from place, time, focus and Recovery; a
 *                 hidden legacy Goal or section toggle cannot contradict it, and
 *                 the legacy values stay stored and readable.
 *   AC-V4-005-02  Experience is never sent or used: otherwise-identical requests
 *                 with different stored `experience_level` give identical
 *                 candidate sets and request payloads; no level is invented.
 *   AC-V4-005-03  equipment, explicit limitations and movement eligibility stay
 *                 enforced independently in full, section and swap output.
 *   AC-V4-005-04  the superseded Goal-shaped and Experience-dependent
 *                 instructions are gone at their producers — prompt assembly,
 *                 candidate selection and numeric filling — not overridden.
 *
 * The backend is the real generation and swap readers over a stubbed PostgREST
 * that answers like the candidate SQL: a profile's stored toggles decide what
 * the goal-scoped set read returns, `generation_candidates` filters one pool by
 * the equipment it is given and the athlete's exclusions. Offline; no model or
 * database call is made.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { createCandidatesClient, type MovementPattern, type SectionType } from './candidates'
import type { Enums } from './database.types'
import { ErrorCode, ok } from '../state/errors'
import {
  initialDraft,
  requestFrom,
  resolveGeneration,
  withAnchor,
  withRecovery,
  type GenerationContext,
} from '../state/generation-form'
import { quickStartPlan } from '../state/home'
import { prescriptionSiteKey } from '../state/load-suggestions'
import { preparedTargets } from '../state/v4-accepted-target'
import { ADVISORY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { rowPayload, targetContextRow } from '../test/v4-target-fixtures'
import { sessionRead } from '../state/progression'
import {
  BALANCED_PROGRAM,
  PROGRAM_SECTIONS,
  RECOVERY_SECTIONS,
  programFromGoal,
  programGoalOf,
  programOfSession,
  programSourceOf,
  requestMeaningFor,
  resolveProgramContext,
  sessionProgramContext,
} from '../state/program'
import {
  CONTRACT_VERSION,
  V4_SETUP_DEFAULTS,
  generationRequestSchema,
  profileSchema,
  requestMeaningSchema,
  type GenerationOutput,
  type GenerationRequest,
  type Prescription,
  type SessionAcceptance,
} from '../state/schemas'
import { compositionSwapOptions } from '../state/swap'
import { requestMeaningOf } from '../state/v4-contracts'
import {
  createGenerationComposer,
  createGenerationDatabase,
  performGeneration,
} from '../../supabase/functions/_shared/generate.ts'
import { factsFromRows, type CatalogReader } from '../../supabase/functions/_shared/hydrate.ts'
import {
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  assemblePrompt,
  buildUserMessage,
  resolveEffectiveRequest,
  type PromptInput,
} from '../../supabase/functions/_shared/prompt.ts'
import {
  assembleSwapPrompt,
  createSwapDatabase,
  swapEffectiveRequest,
  swapPromptInput,
  swapValidator,
  type SwapScope,
} from '../../supabase/functions/_shared/swap.ts'
import { checkReferences, observeQuality } from '../../supabase/functions/_shared/validate.ts'
import { fillSuggestedLoads } from '../../supabase/functions/_shared/weight-fill.ts'
import {
  CANDIDATE_LIBRARY,
  catalogRowFixture,
  promptInput,
  TODAY,
} from '../test/generation-prompt-fixtures'
import { claudeResponse, VALID_RESPONSE } from '../test/generation-response-fixtures'
import { evidenceRows, suggestionAcceptance } from '../test/load-suggestion-fixtures'

type Goal = Enums<'goal_preset'>
type Experience = Enums<'experience_level'>

const repoRoot = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf-8')

const PROJECT_URL = 'https://program.invalid'
const ANON_KEY = 'anon-key-not-a-secret'
const ACCESS_TOKEN = 'caller-access-token'
const USER_ID = '00000000-0000-4000-8000-0000000000f5'
const LOCATION_ID = '00000000-0000-4000-8000-00000000005a'
const SESSION_ID = '00000000-0000-4000-8000-0000000000c5'
const RECOVERY = ['warmup', 'mobility', 'cooldown'] as const satisfies readonly SectionType[]
const LEGACY_GOALS: readonly Goal[] = ['strength', 'hypertrophy', 'conditioning', 'balanced']
const EXPERIENCE: readonly (Experience | null)[] = ['new', 'some', 'confident', null]

// ─────────────────────────────────────────────────────────────────────────────
// A PostgREST that answers like the candidate SQL
// ─────────────────────────────────────────────────────────────────────────────

/** Each pool's catalog, in the fixture library's real ids. */
const POOLS: Partial<Record<SectionType, readonly string[]>> = {
  warmup: ['90-90-stretch', 'cat-cow', 'worlds-greatest-stretch'],
  mobility: ['90-90-stretch', 'worlds-greatest-stretch'],
  primary_lift: ['back-squat', 'deadlift', 'front-squat'],
  accessory: ['bulgarian-split-squat', 'glute-bridge', 'walking-lunges'],
  skill_power: ['box-jumps'],
  core: ['glute-bridge', 'cat-cow'],
  conditioning: ['box-jumps', 'air-squat', 'walking-lunges'],
  cooldown: ['90-90-stretch', 'cat-cow'],
}

/** What a profile stores. Only the toggles and the place reach the SQL. */
interface StoredProfile {
  readonly goal_preset: Goal | null
  readonly enabled_sections: readonly SectionType[]
  readonly experience_level: Experience | null
  readonly program_defaults_version: string | null
  readonly equipment: readonly string[]
  readonly excludedPatterns?: readonly MovementPattern[]
  readonly excludedExercises?: readonly string[]
}

const FULL_GYM = ['barbell', 'bodyweight', 'box', 'dumbbells']

const profile = (overrides: Partial<StoredProfile> = {}): StoredProfile => ({
  goal_preset: 'balanced',
  enabled_sections: V4_SETUP_DEFAULTS.enabled_sections,
  experience_level: null,
  program_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
  equipment: FULL_GYM,
  ...overrides,
})

/** The three legacy shapes a hidden preference can take, beside a V4 setup. */
const PROFILES = {
  v4Setup: profile(),
  legacyStrength: profile({
    goal_preset: 'strength',
    enabled_sections: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
    experience_level: 'confident',
    program_defaults_version: null,
  }),
  legacyConditioning: profile({
    goal_preset: 'conditioning',
    enabled_sections: ['warmup', 'conditioning', 'core', 'cooldown'],
    experience_level: 'new',
    program_defaults_version: null,
  }),
  legacyRecoveryGoal: profile({
    goal_preset: 'active_recovery',
    enabled_sections: ['warmup', 'mobility', 'skill_power', 'cooldown'],
    experience_level: 'some',
    program_defaults_version: null,
  }),
} satisfies Record<string, StoredProfile>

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

/** `generation_candidates` for one pool: equipment, then the athlete's exclusions. */
function eligible(stored: StoredProfile, section: SectionType, available: readonly string[]) {
  return (POOLS[section] ?? [])
    .filter((id) => !(stored.excludedExercises ?? []).includes(id))
    .filter((id) => !CANDIDATE_LIBRARY[id].patterns.some((pattern) => (stored.excludedPatterns ?? []).includes(pattern)))
    .map((id) => candidateRow(id, available))
    .filter((row) => row !== null)
}

interface Call {
  readonly method: string
  readonly path: string
  readonly body: Record<string, unknown> | null
}

function backend(stored: StoredProfile) {
  const calls: Call[] = []
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/rest/v1/', '')
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    calls.push({ method: init?.method ?? 'GET', path, body })
    const available = [...stored.equipment].sort()

    switch (path) {
      case 'rpc/generation_candidate_sets_for_goal': {
        const sections = body?.p_goal === 'active_recovery' ? RECOVERY : stored.enabled_sections
        return Response.json(sections.map((section) => {
          const rows = eligible(stored, section, available)
          return { section, relaxed: rows.length < Number(body?.p_floor), candidates: rows }
        }))
      }
      case 'rpc/generation_equipment':
        return Response.json(available)
      case 'rpc/generation_candidates':
        return Response.json(eligible(
          stored, body?.p_section as SectionType, body?.p_available_equipment as string[],
        ))
      case 'rpc/generation_refusal_diagnostics':
        return Response.json((body?.p_sections as SectionType[]).map((section) => ({
          section, catalog_exercises: (POOLS[section] ?? []).length, equipped_exercises: 0,
        })))
      case 'profiles':
        // Present so a read of it would be seen; nothing here may ask.
        return Response.json([{ ...stored }])
      default:
        // Constraints, history, anchors and conditioning: none on record.
        return Response.json([])
    }
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

const generationDb = (stored: StoredProfile) => {
  const server = backend(stored)
  return {
    ...server,
    db: createGenerationDatabase({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch: server.fetch }),
  }
}

function requestFor(goal: Goal, overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return generationRequestSchema.parse({
    request_id: 'req_task005_program',
    goal,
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

/** One full generation over the real reader and composer; the model is a stub. */
async function generate(stored: StoredProfile, request: GenerationRequest) {
  const server = generationDb(stored)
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
    apiKey: 'sk-ant-api03-ThisIsNotARealKeyItIsAFixture',
    fetch: anthropic,
    assemble: (input) => {
      inputs.push(input)
      return assemblePrompt(input)
    },
  })
  const result = await performGeneration(
    request,
    { userId: USER_ID, requestId: request.request_id, now: () => 0 },
    { db: server.db, catalog, composer: ({ validate }) => compose({ validate }) },
  )
  return { result, calls: server.calls, inputs, messages }
}

const sectionsOf = (pools: readonly { section: SectionType }[]) => pools.map((pool) => pool.section)
const idsOf = (pools: readonly { candidates: readonly { exerciseId: string }[] }[]) =>
  pools.flatMap((pool) => pool.candidates.map((candidate) => candidate.exerciseId))

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-005-01
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-005-01 one effective Balanced program for full, section and swap generation', () => {
  it('resolves the program from the request’s Recovery, place, time and focus — never a Goal', () => {
    for (const goal of LEGACY_GOALS) {
      expect(resolveProgramContext(requestFor(goal, { focus: 'upper_body', requested_duration_mins: 30 }))).toEqual({
        program: BALANCED_PROGRAM,
        recovery: false,
        locationId: LOCATION_ID,
        focus: 'upper_body',
        requestedIntensity: 6,
        durationTargetMins: 30,
        sections: PROGRAM_SECTIONS,
      })
    }
    expect(resolveProgramContext(requestFor('active_recovery'))).toMatchObject({
      program: BALANCED_PROGRAM, recovery: true, sections: RECOVERY_SECTIONS,
    })
    expect(PROGRAM_SECTIONS).toEqual(V4_SETUP_DEFAULTS.enabled_sections)
    expect(RECOVERY_SECTIONS).toEqual(RECOVERY)
  })

  it('reads exactly the program’s pools whatever toggles a legacy profile stored', async () => {
    const answers = []
    for (const stored of Object.values(PROFILES)) {
      const { db, calls } = generationDb(stored)
      for (const goal of LEGACY_GOALS) {
        const pools = await db.candidates(resolveProgramContext(requestFor(goal)), USER_ID)
        expect(pools.ok).toBe(true)
        if (!pools.ok) return
        expect(sectionsOf(pools.value)).toEqual(PROGRAM_SECTIONS)
        answers.push(pools.value)
      }
      // The set read is asked for the program, never the stored or sent Goal.
      const setReads = calls.filter((call) => call.path === 'rpc/generation_candidate_sets_for_goal')
      expect(setReads.map((call) => call.body?.p_goal)).toEqual(LEGACY_GOALS.map(() => 'balanced'))
    }
    // A strength preset's missing conditioning, a conditioning preset's missing
    // anchor and a stored mobility or skill pool all resolve to the same answer.
    for (const answer of answers) expect(answer).toEqual(answers[0])
  })

  it('tops up a pool the toggles omit with the same SQL, and drops a pool the program does not use', async () => {
    const { db, calls } = generationDb(PROFILES.legacyStrength)
    const pools = await db.candidates(resolveProgramContext(requestFor('strength')), USER_ID)
    expect(pools.ok && sectionsOf(pools.value)).toEqual(PROGRAM_SECTIONS)
    expect(calls.map((call) => call.path)).toEqual([
      'rpc/generation_candidate_sets_for_goal',
      'rpc/generation_equipment',
      'rpc/generation_candidates',
      'rpc/generation_candidates',
    ])
    expect(calls[1].body).toEqual({ p_user_id: USER_ID, p_location_id: LOCATION_ID })
    // Strict, then relaxed under the floor — the set read's own rule.
    expect(calls.slice(2).map((call) => call.body)).toEqual([false, true].map((relax) => ({
      p_user_id: USER_ID,
      p_focus: 'lower_body',
      p_section: 'conditioning',
      p_available_equipment: [...FULL_GYM].sort(),
      p_session_id: null,
      p_relax_patterns: relax,
    })))

    const mobility = generationDb(PROFILES.legacyRecoveryGoal)
    const narrowed = await mobility.db.candidates(resolveProgramContext(requestFor('balanced')), USER_ID)
    expect(narrowed.ok && sectionsOf(narrowed.value)).toEqual(PROGRAM_SECTIONS)
    expect(narrowed.ok && sectionsOf(narrowed.value)).not.toContain('mobility')
    expect(narrowed.ok && sectionsOf(narrowed.value)).not.toContain('skill_power')
  })

  it('keeps an explicit Recovery session’s fixed pools, and no stored Goal turns one on', async () => {
    for (const stored of Object.values(PROFILES)) {
      const { db } = generationDb(stored)
      const recovery = await db.candidates(resolveProgramContext(requestFor('active_recovery')), USER_ID)
      expect(recovery.ok && sectionsOf(recovery.value)).toEqual(RECOVERY)
    }
    // A profile that stored `active_recovery` as its Goal still composes Balanced.
    const run = await generate(PROFILES.legacyRecoveryGoal, requestFor('balanced'))
    expect(run.inputs[0].request).toMatchObject({ program: 'balanced', recovery: false })
    expect(run.messages[0].user).toContain('program: balanced\nrecovery: false')
  })

  it('composes a full workout under the same program whatever Goal the request or profile carries', async () => {
    const runs = []
    for (const stored of [PROFILES.v4Setup, PROFILES.legacyStrength, PROFILES.legacyConditioning]) {
      for (const goal of LEGACY_GOALS) runs.push(await generate(stored, requestFor(goal)))
    }
    for (const run of runs) {
      expect(run.result.ok).toBe(true)
      if (!run.result.ok) return
      expect(run.result.value.acceptance.goal_preset).toBe('balanced')
      expect(run.messages[0].user).toBe(runs[0].messages[0].user)
      expect(run.result.value.acceptance).toEqual(runs[0].result.ok && runs[0].result.value.acceptance)
    }
    const recovery = await generate(PROFILES.legacyStrength, requestFor('active_recovery', { focus: 'full_body' }))
    expect(recovery.inputs[0].request).toMatchObject({ program: 'balanced', recovery: true, effectiveIntensity: 3 })
  })

  it('resolves a swap inside a session to that session’s program, from its pool alone', async () => {
    const session = (goal: Goal | null, request_meaning: unknown = null) => ({
      goal_preset: goal,
      request_meaning,
      location_id: LOCATION_ID,
      session_focus: 'lower_body' as const,
      requested_intensity: 6,
      effective_intensity: 6,
      effective_duration_target_mins: 45,
    })
    const scope = (row: ReturnType<typeof session>) =>
      ({ session: row, section: { section_type: 'conditioning' } }) as unknown as SwapScope

    for (const goal of [...LEGACY_GOALS, null]) {
      expect(swapEffectiveRequest(scope(session(goal)), 'req_swap')).toMatchObject({
        program: 'balanced', recovery: false, effectiveSections: ['conditioning'],
      })
      expect(swapEffectiveRequest(scope(session(goal)), 'req_swap')).not.toHaveProperty('goal')
    }
    expect(swapEffectiveRequest(scope(session('active_recovery')), 'req_swap').recovery).toBe(true)
    const meaning = requestMeaningFor({ program: 'balanced', recovery: true }, 'default', PROMPT_VERSION)
    expect(programOfSession(session('balanced', meaning))).toEqual({ program: 'balanced', recovery: true })

    // The section/swap reader: a pool the stored toggles omit is still answered.
    const server = backend(PROFILES.legacyStrength)
    const swapDb = createSwapDatabase({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch: server.fetch })
    const pools = await swapDb.candidates({
      userId: USER_ID,
      program: sessionProgramContext(session('strength'), 'conditioning'),
      sessionId: SESSION_ID,
    })
    expect(pools.ok && sectionsOf(pools.value)).toEqual(['conditioning'])
    expect(server.calls[0].body).toMatchObject({ p_goal: 'balanced', p_session_id: SESSION_ID })

    // Review's own swap reads the same way, for the slot's pool only.
    const browser = backend(PROFILES.legacyStrength)
    const client = createCandidatesClient({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch: browser.fetch })
    const review = await client.retrieve({
      userId: USER_ID, focus: 'lower_body', locationId: LOCATION_ID, goal: 'balanced', sections: ['conditioning'],
    })
    expect(review.ok && sectionsOf(review.value)).toEqual(['conditioning'])
  })

  it('sends the program from Generate and Quick Start with no stored Goal to stop or change it', () => {
    const context: GenerationContext = { history: { status: 'no-completed-history' } }
    const draft = withAnchor(initialDraft(LOCATION_ID), 'upper_body')
    expect(resolveGeneration(initialDraft(LOCATION_ID), context)).toMatchObject({
      status: 'needs-focus', goal: 'balanced', program: { program: 'balanced', recovery: false },
    })
    const normal = requestFrom(draft, context, 'req_generate_normal', false, TODAY)
    const recovery = requestFrom(withRecovery(draft, true), context, 'req_generate_recovery', false, TODAY)
    expect(normal.ok && normal.value.goal).toBe('balanced')
    expect(recovery.ok && recovery.value.goal).toBe('active_recovery')

    const completed = {
      id: SESSION_ID, user_id: USER_ID, location_id: LOCATION_ID, created_at: '2026-09-20T10:00:00.000Z',
      updated_at: '2026-09-20T11:00:00.000Z', date: '2026-09-20', title: 'Pull day', overview: null,
      session_focus: 'upper_body' as const, goal_preset: 'hypertrophy' as const, requested_duration_mins: 40,
      effective_duration_target_mins: 40, computed_duration_mins: null, actual_duration_mins: 41,
      requested_intensity: 9, effective_intensity: 9, adjustment_reason: null, generation_notes: null,
      prompt_version: '5.4.0', contract_version: '4.2.0', started_at: '2026-09-20T10:00:00.000Z',
      completed_at: '2026-09-20T11:00:00.000Z', abandoned_at: null, mood: null, session_notes: null,
      counts_for_streak: true,
    }
    const plan = quickStartPlan([completed], { now: new Date('2026-09-25T12:00:00Z'), timeZone: 'UTC' })
    expect(plan?.input).toMatchObject({ goal: 'balanced', focus: 'upper_body', requested_intensity: 9 })
    expect(plan?.goalLabel).toBe('Balanced')
  })

  it('leaves the legacy Goal, toggles and Experience stored and readable', async () => {
    const stored = profileSchema.parse({
      id: USER_ID, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
      display_name: null, onboarded_at: '2026-01-01T00:00:00.000Z', weight_unit: 'kg',
      experience_level: 'confident', goal_preset: 'hypertrophy',
      enabled_sections: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
    })
    expect(stored).toMatchObject({ experience_level: 'confident', goal_preset: 'hypertrophy', program_defaults_version: null })
    expect(stored.enabled_sections).toEqual(['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'])

    // A legacy session keeps its own Goal on read; nothing is converted.
    expect(requestMeaningOf({ goal_preset: 'strength', requested_intensity: 8 })).toMatchObject({
      kind: 'legacy', goalPreset: 'strength', recovery: false,
    })

    // Generation reads no profile and writes nothing but the RPCs it reads with.
    const run = await generate(PROFILES.legacyStrength, requestFor('strength'))
    expect(run.calls.some((call) => call.path === 'profiles')).toBe(false)
    expect(run.calls.every((call) => call.path.startsWith('rpc/') || call.method === 'GET')).toBe(true)
  })

  it('maps the resolved program onto the TASK-002 request-meaning contract, provenance included', () => {
    const meaning = requestMeaningFor(programFromGoal('strength'), programSourceOf(PROFILES.legacyStrength), PROMPT_VERSION)
    expect(requestMeaningSchema.parse(meaning)).toEqual({
      version: 1, program: 'balanced', program_source: 'default', recovery: false,
      intensity_meaning: 'conditioning_demand', policy_version: PROMPT_VERSION,
    })
    expect(programSourceOf(PROFILES.v4Setup)).toBe('default')
    expect(programSourceOf({ goal_preset: 'balanced', program_defaults_version: null })).toBe('profile')
    expect(programSourceOf({ goal_preset: null, program_defaults_version: null })).toBe('default')
    expect(programSourceOf(null)).toBe('default')
    expect(requestMeaningFor(programFromGoal('active_recovery'), 'profile', PROMPT_VERSION).recovery).toBe(true)
    expect(programGoalOf(programFromGoal('conditioning'))).toBe('balanced')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-005-02
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-005-02 Experience is not sent and decides nothing', () => {
  const withExperience = (base: StoredProfile) =>
    EXPERIENCE.map((experience_level) => ({ ...base, experience_level }))

  it('gives identical candidate sets and request payloads for every stored experience_level', async () => {
    for (const base of [PROFILES.v4Setup, PROFILES.legacyStrength]) {
      for (const goal of ['balanced', 'active_recovery'] as const) {
        const runs = []
        for (const stored of withExperience(base)) runs.push(await generate(stored, requestFor(goal, { focus: 'full_body' })))
        for (const run of runs) {
          // The stub model answers a Balanced workout, which a Recovery session's
          // three pools refuse: either way every run ends the same.
          expect(run.result.ok).toBe(goal === 'balanced')
          expect(run.result).toEqual(runs[0].result)
          // What crossed PostgREST, what the model was sent, what composition read.
          expect(run.calls).toEqual(runs[0].calls)
          expect(run.messages).toEqual(runs[0].messages)
          expect(run.inputs).toEqual(runs[0].inputs)
          expect(idsOf(run.inputs[0].sections)).toEqual(idsOf(runs[0].inputs[0].sections))
        }
      }
    }
  })

  it('never reads, sends or invents an athlete level', async () => {
    const { db } = generationDb(PROFILES.legacyStrength)
    expect('experience' in db).toBe(false)

    const run = await generate({ ...PROFILES.legacyStrength, experience_level: 'confident' }, requestFor('strength'))
    const everything = JSON.stringify({ calls: run.calls, messages: run.messages, inputs: run.inputs })
    expect(everything).not.toMatch(/experience|beginner|advanced|novice|confident/i)
    expect(run.inputs[0]).not.toHaveProperty('experience')
    expect(run.result.ok && Object.keys(run.result.value.acceptance)).not.toContain('experience_level')

    // The swap prompt has nothing to carry either.
    const scope = {
      session: { goal_preset: 'strength', request_meaning: null, session_focus: 'lower_body', requested_intensity: 6,
        effective_intensity: 6, effective_duration_target_mins: 45, generation_notes: null },
      section: { section_type: 'primary_lift' },
      block: { structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
        round_rest_seconds: null, rep_scheme: 'fixed', ladder_timing: null },
      mode: 'single', outgoing: [{ exercise_id: 'back-squat' }], keptInBlock: [], keptInSession: [],
    } as unknown as SwapScope
    const pools = run.inputs[0].sections.filter((pool) => pool.section === 'primary_lift')
    const swap = assembleSwapPrompt(swapPromptInput(scope, pools[0], [], TODAY, 'req_swap'), scope)
    expect(`${swap.system}\n${swap.user}`).not.toMatch(/experience|beginner|advanced|novice/i)

    // The recorded meaning has no place for one.
    expect(Object.keys(requestMeaningSchema.shape)).not.toContain('experience_level')
  })

  it('builds the Generate request with nothing about the athlete but the draft', () => {
    // V4 TASK-007: a recommendation carries no intensity.
    const context: GenerationContext = { history: { status: 'recommended', focus: 'lower_body', reason: 'x' } }
    const request = requestFrom(initialDraft(LOCATION_ID), context, 'req_generate_same', false, TODAY)
    expect(request.ok && Object.keys(request.value).sort()).toEqual(Object.keys(generationRequestSchema.shape).sort())
    expect(Object.keys(context)).toEqual(['history'])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-005-03
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-005-03 equipment, limitations and eligibility stay enforced independently', () => {
  const limited = profile({
    ...PROFILES.legacyStrength,
    excludedPatterns: ['power'],
    excludedExercises: ['walking-lunges'],
  })

  it('never offers an excluded movement in a pool the program reads or tops up', async () => {
    const { db } = generationDb(limited)
    const pools = await db.candidates(resolveProgramContext(requestFor('strength')), USER_ID)
    expect(pools.ok).toBe(true)
    if (!pools.ok) return
    expect(idsOf(pools.value)).not.toContain('box-jumps')
    expect(idsOf(pools.value)).not.toContain('walking-lunges')
    // Conditioning came from the top-up read: the exclusions applied there too.
    expect(pools.value.find((pool) => pool.section === 'conditioning')?.candidates.map((c) => c.exerciseId))
      .toEqual(['air-squat'])
  })

  it('never offers a movement the place cannot equip, and refuses rather than borrow one', async () => {
    const noBarbell = profile({ ...PROFILES.legacyConditioning, equipment: ['bodyweight', 'box', 'dumbbells'] })
    const run = await generate(noBarbell, requestFor('conditioning'))
    // The program's anchor pool has nothing this place can equip: the typed
    // eligibility refusal, before any prompt or model call.
    expect(run.result.ok).toBe(false)
    if (!run.result.ok) expect(run.result.error.code).toBe(ErrorCode.GENERATION_NO_CANDIDATES)
    expect(run.messages).toEqual([])

    const { db } = generationDb(noBarbell)
    const pools = await db.candidates(resolveProgramContext(requestFor('conditioning', { focus: 'upper_body' })), USER_ID)
    expect(pools.ok).toBe(false)
    const reader = createCandidatesClient({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch: backend(noBarbell).fetch })
    const accessory = await reader.retrieve({ userId: USER_ID, focus: 'lower_body', goal: 'balanced', sections: ['accessory'] })
    expect(accessory.ok).toBe(true)
    if (!accessory.ok) return
    for (const candidate of accessory.value[0].candidates) expect(candidate.usableEquipment).not.toContain('barbell')
  })

  const prescription = (exerciseId: string, equipment: string): Prescription => ({
    exercise_id: exerciseId, equipment, session_function: 'accessory', anchor_relationship: 'complementary',
    modality: 'reps', sets: 3, target_kind: 'fixed', target_value: 10, target_min: null, target_max: null,
    target_sequence: null, per_side: false, distance_unit: null, rest_seconds: 60, tempo: null,
    load_type: 'bodyweight', load_value: null, is_interval_exercise: false,
  }) as Prescription
  const oneSection = (section: SectionType, ...exercises: Prescription[]): GenerationOutput => ({
    title: 'Composed', overview: null, estimated_duration_mins: 45,
    sections: [{ section_type: section, section_title: 'Work', section_notes: null, blocks: [{
      structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null, round_rest_seconds: null,
      rep_scheme: 'fixed', block_notes: null, exercises,
    }] }],
  }) as GenerationOutput

  it('rejects full and swap output that reaches past the pool or its equipment', async () => {
    const { db } = generationDb(limited)
    const pools = await db.candidates(resolveProgramContext(requestFor('strength')), USER_ID)
    if (!pools.ok) throw new Error('pools')
    const input: PromptInput = {
      ...promptInput(),
      request: resolveEffectiveRequest({
        requestId: 'req_eligibility', goal: 'strength', focus: 'lower_body', requestedIntensity: 6,
        durationTargetMins: 45, enabledSections: sectionsOf(pools.value),
      }),
      sections: pools.value,
    }
    const excluded = checkReferences(oneSection('conditioning', prescription('box-jumps', 'box')), input)
    expect(excluded.map((violation) => violation.check)).toEqual([1])
    const unequipped = checkReferences(oneSection('accessory', prescription('glute-bridge', 'kettlebells')), input)
    expect(unequipped.map((violation) => violation.check)).toEqual([2])
    expect(checkReferences(oneSection('conditioning', prescription('air-squat', 'bodyweight')), input)).toEqual([])

    // A swap is checked by the same references against its one pool.
    const scope = {
      mode: 'single', section: { section_type: 'conditioning' },
      block: { structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
        round_rest_seconds: null, rep_scheme: 'fixed', ladder_timing: null },
      outgoing: [{ exercise_id: 'walking-lunges' }], keptInBlock: [], keptInSession: [],
    } as unknown as SwapScope
    const swapInput = { ...input, sections: pools.value.filter((pool) => pool.section === 'conditioning') }
    expect(swapValidator(scope)(oneSection('conditioning', prescription('walking-lunges', 'bodyweight')), swapInput).ok).toBe(false)
    expect(swapValidator(scope)(oneSection('conditioning', prescription('air-squat', 'bodyweight')), swapInput).ok).toBe(true)
  })

  it('offers Review swaps only from the slot’s eligible pool', async () => {
    const reader = createCandidatesClient({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch: backend(limited).fetch })
    const pools = await reader.retrieve({ userId: USER_ID, focus: 'lower_body', goal: 'balanced', sections: ['conditioning'] })
    if (!pools.ok) throw new Error('pools')
    const acceptance = { ...suggestionAcceptance(), workout: oneSection('conditioning', prescription('air-squat', 'bodyweight')) }
    const offered = compositionSwapOptions(pools.value, acceptance, prescriptionSiteKey(0, 0, 0))
    expect(offered.map((option) => option.exerciseId)).not.toContain('box-jumps')
    expect(offered.map((option) => option.exerciseId)).not.toContain('walking-lunges')
  })

  it('adds no migration or second predicate: eligibility is still the candidate SQL', () => {
    const migrations = readdirSync(resolve(repoRoot, 'supabase/migrations')).filter((file) => file.endsWith('.sql')).sort()
    // V4 TASK-005 added none. Neither the prepared-context saving calls
    // nor the later HYROX catalog extension defines an eligibility predicate.
    const after = migrations.slice(migrations.indexOf('20261203000031_v4_additive_contracts.sql') + 1)
    expect(after).toEqual([
      '20261207000032_prepared_context_refresh.sql',
      '20261222000033_hyrox_movements.sql',
      '20261222000034_hyrox_track.sql',
      '20261222000035_hyrox_activity.sql',
      '20261223000036_hyrox_summary.sql',
      '20261223000037_hyrox_strength.sql',
      '20261223000038_body_weights.sql',
    ])
    for (const file of after) {
      expect(read(`supabase/migrations/${file}`)).not.toMatch(/generation_(candidates|equipment|candidate_sets|sections)|equipment_tier|user_constraints/)
    }
    const candidates = read('src/data/candidates.ts')
    expect(candidates).toContain("export const SECTION_CANDIDATES_RPC = 'generation_candidates'")
    expect(candidates).toContain("export const GENERATION_EQUIPMENT_RPC = 'generation_equipment'")
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-005-04
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-005-04 superseded Goal and Experience instructions are gone at their producers', () => {
  it('prompt assembly: the system prompt states one program and no Goal shape or level', () => {
    expect(SYSTEM_PROMPT).not.toContain('GOAL SHAPES')
    expect(SYSTEM_PROMPT).not.toMatch(/goal/i)
    expect(SYSTEM_PROMPT).not.toMatch(/hypertrophy|experience/i)
    expect(SYSTEM_PROMPT).not.toMatch(/^- (strength|hypertrophy|conditioning|balanced|active_recovery):/m)
    // V4 TASK-009 (prompt 5.6.0) replaced the one PROGRAM section, at its
    // source, with the one shared BALANCED COMPOSITION policy: still exactly
    // one program section, and still no Goal shape or level anywhere.
    expect(SYSTEM_PROMPT.match(/^PROGRAM$/gm)).toBeNull()
    expect(SYSTEM_PROMPT.match(/^BALANCED COMPOSITION$/gm)).toEqual(['BALANCED COMPOSITION'])
    expect(SYSTEM_PROMPT).toContain('Compose useful Balanced training')
    expect(SYSTEM_PROMPT).toContain('recovery true: gentle mobility and recovery flow only.')
    // Nothing is appended after the prompt's own closing instruction.
    expect(SYSTEM_PROMPT.endsWith('and the JSON matches the schema. Return JSON only.')).toBe(true)
    // V4 TASK-010 (REQ-009) was 5.7.0, V4 TASK-007 (REQ-007) 5.8.0, V4 TASK-013
    // (REQ-013) 5.9.0 and the prompt/check agreement fix is 5.10.0; the program
    // checks here are unchanged.
    expect(PROMPT_VERSION).toBe('5.10.0')
    expect(CONTRACT_VERSION).toBe('4.2.0')
  })

  it('prompt assembly: the request states the program, and nothing overrides a Goal afterwards', async () => {
    const run = await generate(PROFILES.legacyStrength, requestFor('hypertrophy'))
    const { user } = run.messages[0]
    expect(user).toMatch(/^REQUEST\nrequest_id: \S+\nprogram: balanced\nrecovery: false\nfocus: lower_body\n/)
    expect(user).not.toMatch(/^goal:/m)
    expect(user).not.toMatch(/goal|hypertrophy|override|instead of/i)
    expect(buildUserMessage(run.inputs[0])).toBe(user)
  })

  it('candidate selection: no stored or sent Goal reaches the candidate query', async () => {
    for (const goal of LEGACY_GOALS) {
      const { calls } = await generate(PROFILES.legacyConditioning, requestFor(goal))
      const goals = calls.map((call) => call.body?.p_goal).filter((value) => value !== undefined)
      expect(goals).toEqual(['balanced'])
    }
    const recovery = await generate(PROFILES.legacyConditioning, requestFor('active_recovery'))
    expect(recovery.calls.map((call) => call.body?.p_goal).filter(Boolean)).toEqual(['active_recovery'])
  })

  it('numeric filling: the server fill and Review’s suggestions read the program, not a Goal', () => {
    const accessory = (goal: Goal) => {
      const input = promptInput({
        request: resolveEffectiveRequest({ ...promptInput().request, goal, enabledSections: ['accessory'] }),
      })
      return fillSuggestedLoads(
        oneExercise({ exercise_id: 'back-squat', equipment: 'barbell', session_function: 'accessory', target_value: 8 }),
        input,
        { anchors: [{ exerciseId: 'back-squat', equipmentUsed: 'barbell', value: 100, unit: 'kg', sessionCount: 5,
          lastSessionDate: '2026-09-18', lastSession: sessionRead(evidenceRows()) }], today: TODAY },
      )
    }
    const balanced = accessory('balanced')
    for (const goal of LEGACY_GOALS) expect(accessory(goal)).toEqual(balanced)
    // Not vacuous: Recovery, the program's one mode, still holds the load.
    expect(accessory('active_recovery')).not.toEqual(balanced)

    // V4 TASK-014: Review's suggestion is the prepared decision (here a
    // supported increase), read under the composition's own program.
    const squatKey = 'movement|back-squat|barbell|primary_lift|standard|kg|fixed:8'
    const increase = {
      rule_version: ADVISORY_POLICY_VERSION, kind: 'increase' as const,
      suggested: { value: 105, unit: 'kg' as const, per_hand: false },
      evidence: { context_key: squatKey, source_revision: 2, digest: null },
    }
    const record = targetContextRow('a0000001-0000-4000-8000-000000000000', {
      context_key: squatKey, exercise_id: 'back-squat', equipment_used: 'barbell',
      payload: rowPayload({
        role: 'primary', decision: increase, increase_valid_through: '2026-09-30',
        reference: { load: { value: 100, unit: 'kg', per_hand: false }, reps: 8, date: '2026-09-18' },
      }),
    })
    const review = (goal: Goal | null) => {
      const acceptance: SessionAcceptance = { ...suggestionAcceptance(), goal_preset: goal }
      return [...preparedTargets({ acceptance, contexts: [record], weightUnit: 'kg' }).entries()]
    }
    expect(review('balanced').map(([, target]) => target.suggested.value)).toEqual([105])
    for (const goal of [...LEGACY_GOALS, null]) expect(review(goal)).toEqual(review('balanced'))
    expect(review('active_recovery')).not.toEqual(review('balanced'))
  })

  it('soft validation records no Goal-dominant section either', async () => {
    const run = await generate(PROFILES.v4Setup, requestFor('strength'))
    const workout = run.result.ok ? run.result.value.acceptance.workout : null
    if (workout === null) throw new Error('no workout')
    const observed = (goal: Goal) => observeQuality(workout, {
      ...run.inputs[0],
      request: resolveEffectiveRequest({ ...run.inputs[0].request, goal }),
    }).observations
    for (const goal of LEGACY_GOALS) expect(observed(goal)).toEqual(observed('balanced'))
  })
})

function oneExercise(overrides: Partial<Prescription>): GenerationOutput {
  return {
    title: 'Accessory', overview: null, estimated_duration_mins: 45,
    sections: [{ section_type: 'accessory', section_title: 'Accessory', section_notes: null, blocks: [{
      structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null, round_rest_seconds: null,
      rep_scheme: 'fixed', block_notes: null,
      exercises: [{
        exercise_id: 'back-squat', equipment: 'barbell', session_function: 'accessory',
        anchor_relationship: 'direct', modality: 'reps', sets: 3, target_kind: 'fixed', target_value: 8,
        target_min: null, target_max: null, target_sequence: null, per_side: false, distance_unit: null,
        rest_seconds: 90, tempo: null, load_type: 'rir', load_value: 2, is_interval_exercise: false,
        ...overrides,
      } as Prescription],
    }] }],
  } as GenerationOutput
}
