/**
 * V4 TASK-013 (REQ-013; AC-V4-013-01 … 04) — the bounded prepared-context
 * lookup and the compact generation input, offline.
 *
 * Full generation runs the shipped pipeline (`performGeneration`, the real
 * `createGenerationDatabase` and its lookup, `prompt.ts`, the composer and the
 * validator) over an offline PostgREST stand-in that holds TASK-012's stored
 * records and answers the lookup's own query; the model is a recorded reply.
 * No backend, no model call, no spend. The same lookup against the disposable
 * backend's RLS is `v4-generation-context.integration.test.ts`; the strict
 * assembled-prompt size check is `v4-generation-context-size.test.ts`.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { MovementPattern, SectionType } from './candidates'
import { createGenerationComposer, createGenerationDatabase, performGeneration } from '../../supabase/functions/_shared/generate.ts'
import { factsFromRows, type CatalogReader } from '../../supabase/functions/_shared/hydrate.ts'
import { createPreparedContextLookup } from '../../supabase/functions/_shared/prepared-context.ts'
import {
  PREPARED_CONTEXT_NONE,
  SYSTEM_PROMPT,
  buildUserMessage,
  byteLength,
  preparedContextBlock,
} from '../../supabase/functions/_shared/prompt.ts'
import { createSwapDatabase } from '../../supabase/functions/_shared/swap.ts'
import { readPreparedContext } from '../state/composition-policy'
import { ErrorCode, err, ok } from '../state/errors'
import { createLogger, type LogLevel } from '../state/logger'
import { V4_SETUP_DEFAULTS, generationRequestSchema, type CompactTrainingContext, type GenerationRequest, type TrainingContextRow } from '../state/schemas'
import { contextExclusions } from '../state/v4-advisory-policy'
import { sessionEvidence } from '../state/v4-observation-evidence'
import { asCompleted, preparedContextRecords, withSession, type PreparedContextRecord } from '../state/v4-prepared-context'
import {
  NUMERIC_GUIDANCE_SECTIONS,
  PREPARED_CONTEXT_BOUND,
  compactTrainingContextFor,
  movementGuidanceLines,
  parseContextKey,
  preparedContextQuery,
  preparedMovementGuidance,
  recentSummary,
  type PreparedContextScope,
} from '../state/v4-generation-context'
import { ADVISORY_POLICY_VERSION, SESSION_SUMMARY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { CANDIDATE_LIBRARY, catalogRowFixture, promptInput, sectionFixture } from '../test/generation-prompt-fixtures'
import { VALID_RESPONSE, claudeResponse } from '../test/generation-response-fixtures'
import { preparedContextFixture } from '../test/v4-composition-fixtures'
import {
  BRIDGE_KEY,
  CONTEXT_USER,
  DEADLIFT_KEY,
  OTHER_USER,
  REPRESENTATIVE_BLOCK,
  SPLIT_SQUAT_KEY,
  SQUAT_KEY,
  TODAY,
  contextRow,
  decision,
  keyOf,
  movementPayload,
  movementRow,
  storedRows,
  storedSummary,
  summaryRow,
} from '../test/v4-generation-context-fixtures'
import { curls, evidenceFrom, fixturePatternOf, performedSession } from '../test/v4-prepared-context-fixtures'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(REPO_ROOT, path), 'utf8')

const PROJECT_URL = 'https://generation-context.invalid'
const ANON_KEY = 'anon-key-not-a-secret'
const ACCESS_TOKEN = 'caller-access-token'
const API_KEY = 'sk-ant-api03-ThisIsNotARealKeyItIsAFixture'
const LOCATION_ID = '00000000-0000-4000-8000-00000000009a'

// ─────────────────────────────────────────────────────────────────────────────
// An offline PostgREST: the candidate SQL's shape, and `training_contexts`
// answering the lookup's own filters
// ─────────────────────────────────────────────────────────────────────────────

const POOLS: Partial<Record<SectionType, readonly string[]>> = {
  warmup: ['90-90-stretch', 'cat-cow', 'worlds-greatest-stretch'],
  primary_lift: ['back-squat', 'deadlift', 'front-squat'],
  accessory: ['bulgarian-split-squat', 'glute-bridge', 'walking-lunges'],
  core: ['glute-bridge', 'cat-cow'],
  conditioning: ['box-jumps', 'air-squat', 'walking-lunges'],
  cooldown: ['90-90-stretch', 'cat-cow'],
}
const FULL_GYM = ['barbell', 'bodyweight', 'box', 'dumbbells']

function candidateRow(id: string) {
  const candidate = CANDIDATE_LIBRARY[id]
  return {
    exercise_id: candidate.exerciseId,
    name: candidate.name,
    movement_patterns: candidate.patterns as MovementPattern[],
    primary_patterns: candidate.primaryPatterns,
    exercise_role: candidate.role,
    component_movements: candidate.components,
    muscles: candidate.muscles,
    can_be_primary: candidate.canBePrimary,
    usable_equipment: candidate.usableEquipment.filter((equipment) => FULL_GYM.includes(equipment)),
  }
}

/** The values of one `in.("a","b")` filter inside the lookup's `or` tree. */
function inValues(tree: string, column: string): string[] | null {
  const match = new RegExp(`${column}\\.in\\.\\(([^)]*)\\)`).exec(tree)
  return match === null ? null : match[1].split(',').map((value) => value.replace(/^"|"$/g, ''))
}

interface Request {
  readonly method: string
  readonly path: string
  readonly url: URL
  readonly headers: Headers
}

interface StandIn {
  readonly rows?: readonly TrainingContextRow[]
  /** Answer `training_contexts` yourself (status, a throw, a hang). */
  readonly contexts?: (request: Request, init?: RequestInit) => Promise<Response>
  /** Called whenever a request is answered: a test clock's tick. */
  readonly onRequest?: (path: string) => void
}

function backend(standIn: StandIn = {}) {
  const requests: Request[] = []
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/rest/v1/', '')
    const request = { method: init?.method ?? 'GET', path, url, headers: new Headers(init?.headers) }
    requests.push(request)
    standIn.onRequest?.(path)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    switch (path) {
      case 'rpc/generation_candidate_sets_for_goal':
        return Response.json(V4_SETUP_DEFAULTS.enabled_sections.map((section) => ({
          section,
          relaxed: false,
          candidates: (POOLS[section] ?? []).map(candidateRow),
        })))
      case 'training_contexts': {
        if (standIn.contexts !== undefined) return standIn.contexts(request, init)
        // PostgREST, as far as the lookup asks it: the caller's rows, the
        // summary or a movement among the named ids and equipment, newest
        // first after the summary, up to the limit.
        const owner = url.searchParams.get('user_id')?.replace(/^eq\./, '')
        const tree = url.searchParams.get('or') ?? ''
        const ids = inValues(tree, 'exercise_id') ?? []
        const equipment = inValues(tree, 'equipment_used') ?? []
        const limit = Number(url.searchParams.get('limit'))
        const rows = (standIn.rows ?? [])
          .filter((row) => row.user_id === owner)
          .filter((row) =>
            row.context_key === 'session_summary' ||
            (row.kind === 'movement' && ids.includes(row.exercise_id ?? '') && equipment.includes(row.equipment_used ?? '')),
          )
          .sort((a, b) => (a.kind === b.kind ? b.updated_at.localeCompare(a.updated_at) : a.kind === 'session_summary' ? -1 : 1))
          .slice(0, limit)
        return Response.json(rows)
      }
      default:
        void body
        // Constraints, history, anchors and conditioning: none on record.
        return Response.json([])
    }
  }) as typeof globalThis.fetch
  return { requests, fetch }
}

function requestFor(overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return generationRequestSchema.parse({
    request_id: 'req_task013_context',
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

interface Run {
  readonly options?: {
    readonly standIn?: StandIn
    readonly request?: GenerationRequest
    readonly withoutLookup?: boolean
    readonly now?: () => number
    readonly contextTimeoutMs?: number
    readonly trainingContext?: () => Promise<unknown>
    /** Called when the model is asked: a test clock's tick. */
    readonly onModel?: () => void
  }
}

/** One full generation over the shipped pipeline; the model is a recording. */
async function generate(options: Run['options'] = {}) {
  const server = backend(options.standIn)
  const base = createGenerationDatabase({
    url: PROJECT_URL,
    anonKey: ANON_KEY,
    accessToken: ACCESS_TOKEN,
    fetch: server.fetch,
    contextTimeoutMs: options.contextTimeoutMs,
  })
  const db = options.withoutLookup
    ? { ...base, trainingContext: undefined }
    : options.trainingContext !== undefined
      ? { ...base, trainingContext: options.trainingContext as never }
      : base
  const messages: { system: string; user: string }[] = []
  const provider = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { system: string; messages: { content: string }[] }
    messages.push({ system: body.system, user: body.messages[0].content })
    options.onModel?.()
    return new Response(claudeResponse(VALID_RESPONSE, { input: 4000, output: 900 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof globalThis.fetch
  const compose = createGenerationComposer({ apiKey: API_KEY, fetch: provider })
  const logs: { level: LogLevel; line: string }[] = []
  const logger = createLogger({ scope: 'generate-workout', sink: { write: (level, line) => void logs.push({ level, line }) } })
  const request = options.request ?? requestFor()
  const result = await performGeneration(
    request,
    { userId: CONTEXT_USER, requestId: request.request_id, now: options.now ?? (() => 0), logger },
    { db, catalog, composer: ({ validate }) => compose({ validate }) },
  )
  const logged = (message: string) => {
    const line = logs.find((entry) => entry.line.includes(`"msg":"${message}"`))?.line
    return line === undefined ? undefined : (JSON.parse(line) as Record<string, unknown>)
  }
  return { result, requests: server.requests, messages, logs, logged }
}

const contextRequests = (requests: readonly Request[]) => requests.filter((request) => request.path === 'training_contexts')

const blockOf = (user: string) => user.slice(user.indexOf('\n\nPREPARED CONTEXT') + 2, user.indexOf('\n\nTRAINING HISTORY'))

const fixtureScope = (overrides: Partial<PreparedContextScope> = {}): PreparedContextScope => ({
  date: TODAY,
  recovery: false,
  sections: promptInput().sections,
  ...overrides,
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-013-01
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-013-01 one bounded, authenticated, user-scoped lookup — no history scan, rerun, rebuild wait or extra model call', () => {
  it('reads training_contexts once, as the caller, for the summary and the request’s candidates only', async () => {
    const run = await generate({ standIn: { rows: storedRows() } })
    expect(run.result.ok).toBe(true)

    const [lookup, ...more] = contextRequests(run.requests)
    expect(more).toEqual([])
    expect(lookup.method).toBe('GET')
    // Authenticated: the caller's own token, so RLS is the authority; never a privileged key.
    expect(lookup.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
    expect(lookup.headers.get('apikey')).toBe(ANON_KEY)
    // User-scoped and bounded.
    expect(lookup.url.searchParams.get('user_id')).toBe(`eq.${CONTEXT_USER}`)
    expect(lookup.url.searchParams.get('limit')).toBe(String(PREPARED_CONTEXT_BOUND.lookupRows))
    expect(lookup.url.searchParams.get('select')).toBe('*')
    // For the requested movements, equipment and roles: the candidates of the
    // sections the engine can decide for, and the summary.
    const tree = lookup.url.searchParams.get('or') ?? ''
    expect(tree.startsWith('(context_key.eq.session_summary,and(kind.eq.movement,')).toBe(true)
    expect(inValues(tree, 'exercise_id')).toEqual([
      'back-squat', 'bulgarian-split-squat', 'cat-cow', 'deadlift', 'front-squat', 'glute-bridge', 'walking-lunges',
    ])
    expect(inValues(tree, 'equipment_used')).toEqual(['barbell', 'bodyweight', 'dumbbells'])
    // Warm-up, cooldown and conditioning candidates hold no movement record: not asked for.
    for (const id of ['90-90-stretch', 'worlds-greatest-stretch', 'box-jumps', 'air-squat']) expect(inValues(tree, 'exercise_id')).not.toContain(id)
  })

  it('adds exactly that one read to Generate: no history scan, evidence read, refresh, write or second model call', async () => {
    const baseline = await generate({ standIn: { rows: storedRows() }, withoutLookup: true })
    const run = await generate({ standIn: { rows: storedRows() } })
    const shape = (requests: readonly Request[]) => requests.map((request) => `${request.method} ${request.path}`).sort()
    expect(shape(run.requests)).toEqual([...shape(baseline.requests), 'GET training_contexts'].sort())
    // Nothing reads performed history, reconstructs a session, recomputes or writes context.
    for (const request of run.requests) {
      expect(request.path).not.toMatch(/session_as_performed|exercise_set_logs|complete_session|mutate_set_observation|apply_training_context/)
      if (request.path === 'training_contexts') expect(request.method).toBe('GET')
    }
    // The existing bounded recent-history read is unchanged (8 sessions), not widened.
    const history = run.requests.find((request) => request.path === 'workout_sessions')
    expect(history?.url.searchParams.get('limit')).toBe('8')
    // One model call: the composition itself. No profile analysis.
    expect(run.messages).toHaveLength(1)
    expect(baseline.messages).toHaveLength(1)
  })

  it('is read after the candidates are known and never waits for, polls or triggers a rebuild', async () => {
    const order: string[] = []
    const pending = [summaryRow({ status: 'pending', processed_at: null, payload: null }), ...storedRows().filter((row) => row.kind === 'movement').map((row) => ({ ...row, status: 'pending' as const }))]
    const run = await generate({ standIn: { rows: pending, onRequest: (path) => order.push(path) } })
    expect(run.result.ok).toBe(true)
    expect(order.indexOf('rpc/generation_candidate_sets_for_goal')).toBeLessThan(order.indexOf('training_contexts'))
    // Everything pending: one read, then the ordinary baseline at once.
    expect(contextRequests(run.requests)).toHaveLength(1)
    expect(run.messages[0].user).toContain(`\n\n${PREPARED_CONTEXT_NONE}\n\n`)
  })

  it('reads stored records only: the lookup restates no policy, runs no engine and reads no evidence', () => {
    const pure = read('src/state/v4-generation-context.ts')
    const edge = read('supabase/functions/_shared/prepared-context.ts')
    for (const source of [pure, edge]) {
      const imports = source.split('\n').filter((line) => /^import|^} from/.test(line)).join('\n')
      expect(imports).not.toMatch(/v4-advisory-policy|v4-observation|v4-prepared-context'|v4-prepared-context\.ts|anchors|progression|claude\.ts/)
      expect(source).not.toMatch(/decideAdvisoryLoad|evaluateAdvisoryPolicy|preparedContextRecords|createObservationReader|session_as_performed|nextStepAbove/)
      expect(source).not.toMatch(/setInterval|method: 'POST'|method: 'PATCH'|method: 'DELETE'|\.insert\(|\.upsert\(/)
    }
    // The one fallback lives here and TASK-012's module re-exports it: one reading for every consumer.
    expect(read('src/state/v4-prepared-context.ts')).toMatch(/export \{ preparedMovementGuidance[^}]*\} from '\.\/v4-generation-context'/)
    // Both mounted paths get the real lookup.
    expect(createGenerationDatabase({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN }).trainingContext).toBeTypeOf('function')
    expect(createSwapDatabase({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN }).trainingContext).toBeTypeOf('function')
  })

  it('scopes a section or swap composition to that one section, with the same single read', async () => {
    const server = backend({ rows: storedRows() })
    const swapDb = createSwapDatabase({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, fetch: server.fetch })
    const accessory = sectionFixture('accessory', ['bulgarian-split-squat', 'glute-bridge', 'walking-lunges'])
    const read = await swapDb.trainingContext!(CONTEXT_USER, fixtureScope({ sections: [accessory] }))
    expect(read.ok).toBe(true)
    expect(contextRequests(server.requests)).toHaveLength(1)
    const context = (read.ok ? read.value : null) as CompactTrainingContext
    expect(context.movements.map((movement) => movement.context_key)).toEqual([SPLIT_SQUAT_KEY, BRIDGE_KEY])
    // The slot's prompt states only its own section's guidance.
    const fullContext = compactTrainingContextFor(storedRows(), fixtureScope())
    const user = buildUserMessage({ ...promptInput(), sections: [accessory], context: fullContext })
    expect(blockOf(user)).toContain('bulgarian-split-squat | dumbbells | accessory | 8-12 | hold')
    expect(blockOf(user)).not.toMatch(/back-squat|deadlift/)
  })

  it('names the sections the engine decides for, held to TASK-011’s own exclusions', () => {
    const decided = (section: SectionType) =>
      contextExclusions({ exerciseId: 'x', equipment: 'barbell', role: section, format: 'standard', unit: 'lb', band: { kind: 'fixed', reps: 5 } }).length === 0
    const all: readonly SectionType[] = ['warmup', 'mobility', 'primary_lift', 'accessory', 'skill_power', 'carries', 'core', 'stability_balance', 'conditioning', 'cooldown']
    expect([...NUMERIC_GUIDANCE_SECTIONS]).toEqual(all.filter(decided))
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-013-02
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-013-02 only relevant structured guidance and the compact summary, directly in the request, under a declared versioned bound', () => {
  it('keeps the recent summary and the guidance of movements this request can prescribe, and nothing else', () => {
    const context = compactTrainingContextFor(storedRows(), fixtureScope())
    expect(context).not.toBeNull()
    // The summary: the newest three sessions and two periods of the last 14 days.
    expect(context!.summary?.as_of).toBe('2026-11-22')
    expect(context!.summary?.sessions.map((session) => session.date)).toEqual(['2026-11-22', '2026-11-20', '2026-11-17'])
    expect(context!.summary?.periods.map((period) => period.end)).toEqual(['2026-11-22', '2026-11-15'])
    // Movements: relevant by exercise, usable equipment and section; three, in section order.
    expect(context!.movements.map((movement) => movement.context_key)).toEqual([SQUAT_KEY, DEADLIFT_KEY, SPLIT_SQUAT_KEY])
    expect(context!.movements[0]).toMatchObject({ exercise_id: 'back-squat', equipment: 'barbell', status: 'ready', role: 'primary', decision: { kind: 'increase' } })
    expect(context!.movements[1]).toMatchObject({ exercise_id: 'deadlift', decision: { kind: 'hold' } })
    // A failed refresh: the demonstrated reference, no decision.
    expect(context!.movements[2]).toMatchObject({ exercise_id: 'bulgarian-split-squat', status: 'failed', decision: null, reference: { load: { value: 40 } } })
  })

  it('never states a movement it cannot prescribe here: not offered, not in that section, not usable equipment, or a malformed key', () => {
    const rows = [
      movementRow('bench-press', 'barbell', 'primary_lift', 'fixed:5', movementPayload({ decision: decision('hold', keyOf('bench-press', 'barbell', 'primary_lift', 'fixed:5'), 185) })),
      movementRow('back-squat', 'barbell', 'accessory', 'range:8-12', movementPayload({ decision: decision('hold', 'k', 185) })),
      movementRow('deadlift', 'trap_bar', 'primary_lift', 'fixed:5', movementPayload({ decision: decision('hold', 'k', 300) })),
      contextRow({ context_key: 'movement:back-squat:barbell:primary', payload: movementPayload({ decision: decision('hold', 'k', 225) }) }),
      contextRow({ context_key: keyOf('deadlift', 'barbell', 'primary_lift', 'fixed:5'), payload: movementPayload({ decision: decision('hold', 'k', 225) }) }),
    ]
    expect(compactTrainingContextFor(rows, fixtureScope())).toBeNull()
    expect(parseContextKey(SQUAT_KEY)).toEqual({ exerciseId: 'back-squat', equipment: 'barbell', section: 'primary_lift', format: 'standard', unit: 'lb', reps: '5' })
    expect(parseContextKey(SPLIT_SQUAT_KEY)?.reps).toBe('8-12')
    for (const bad of ['movement|a|b|nowhere|standard|lb|fixed:5', 'movement|a|b|accessory|standard|lb|pyramid', 'summary', 'movement|a|b|accessory|standard|lb']) {
      expect(parseContextKey(bad)).toBeNull()
    }
  })

  it('states the guidance and summary directly in the request — no load, no unit, no report, file or database to open', async () => {
    const run = await generate({ standIn: { rows: storedRows() } })
    expect(run.result.ok).toBe(true)
    const { system, user } = run.messages[0]
    const block = blockOf(user)
    expect(block).toBe(REPRESENTATIVE_BLOCK)
    // Beside the history it summarizes, above the candidates it informs.
    expect(user.indexOf('RECENT HISTORY')).toBeLessThan(user.indexOf('PREPARED CONTEXT'))
    expect(user.indexOf('PREPARED CONTEXT')).toBeLessThan(user.indexOf('TRAINING HISTORY'))
    // Loads stay code's: no stored number or unit reaches the model.
    expect(block).not.toMatch(/\b(225|230|275|40|45|100)\b|\blb\b|\bkg\b|per hand|per_hand/)
    // Stated, never pointed at: nothing asks the model to open, fetch or query anything.
    for (const text of [block, system]) {
      expect(text).not.toMatch(/https?:|rest\/v1|training_contexts|supabase|\bsql\b|select \*|open the|fetch|query the|look up|report/i)
    }
    // The system prompt is unchanged by this task.
    expect(system).toBe(SYSTEM_PROMPT)
  })

  it('declares a versioned maximum and never exceeds it, whatever the context holds', () => {
    expect(PREPARED_CONTEXT_BOUND.version).toMatch(/^v4-prepared-context-bound\.\d+$/)
    expect(PREPARED_CONTEXT_BOUND.maxBytes).toBeGreaterThan(byteLength(REPRESENTATIVE_BLOCK))

    // A context far past every cap, with long identifiers: held to the bytes.
    const long = (index: number) => `single-arm-${'very-long-movement-name-'.repeat(2)}${index}`
    const sections = [
      { section: 'primary_lift' as const, relaxed: false, candidates: Array.from({ length: 6 }, (_, index) => ({ ...CANDIDATE_LIBRARY['back-squat'], exerciseId: long(index), usableEquipment: ['adjustable_dumbbells_pair'] })) },
    ]
    const flood: CompactTrainingContext = {
      version: 1,
      summary: { ...storedSummary(), sessions: storedSummary().sessions.map((session) => ({ ...session, date: session.date, conditioning_share: 0.504, session_focus: 'upper_body' as const })) },
      movements: Array.from({ length: 6 }, (_, index) => ({
        exercise_id: long(index),
        equipment: 'adjustable_dumbbells_pair',
        status: 'ready' as const,
        role: 'primary' as const,
        reference: null,
        decision: decision('decrease', keyOf(long(index), 'adjustable_dumbbells_pair', 'primary_lift', 'range:10-15'), 50),
        conditioning_range: null,
        context_key: keyOf(long(index), 'adjustable_dumbbells_pair', 'primary_lift', 'range:10-15'),
      })),
    }
    const block = preparedContextBlock({ context: flood, sections })
    expect(byteLength(block)).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.maxBytes)
    // Movement rows go first, from the last; then the oldest sessions.
    const movementRows = block.split('\n').filter((line) => line.includes('| decrease'))
    expect(movementRows.length).toBeLessThan(PREPARED_CONTEXT_BOUND.maxMovements)

    // A context with only movement guidance (no summary) still fits and says so.
    const guidanceOnly = preparedContextBlock({ context: { ...flood, summary: null }, sections })
    expect(guidanceOnly.startsWith('PREPARED CONTEXT\nmovement | equipment | section | reps | load decision\n')).toBe(true)
    expect(byteLength(guidanceOnly)).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.maxBytes)
    expect(movementGuidanceLines(flood, sections)).toHaveLength(PREPARED_CONTEXT_BOUND.maxMovements)
  })

  it('bounds the read: the summary’s recent part only, capped rows, and an over-long answer refused', async () => {
    // Nothing recent: the summary is not a fact about today.
    expect(recentSummary(storedSummary(), '2026-12-20')).toBeNull()
    const recent = recentSummary(storedSummary(), TODAY)!
    expect(recent.sessions.length).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.maxSessions)
    expect(recent.periods.length).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.maxPeriods)
    expect(recent.sessions.every((session) => session.date >= '2026-11-11')).toBe(true)

    const tooMany = Array.from({ length: PREPARED_CONTEXT_BOUND.lookupRows + 1 }, () => summaryRow())
    const lookup = createPreparedContextLookup({
      url: PROJECT_URL,
      anonKey: ANON_KEY,
      accessToken: ACCESS_TOKEN,
      fetch: (async () => Response.json(tooMany)) as typeof globalThis.fetch,
    })
    const answer = await lookup(CONTEXT_USER, fixtureScope())
    expect(answer.ok).toBe(false)
    expect(preparedContextQuery(CONTEXT_USER, fixtureScope()).get('order')).toBe('kind.desc,updated_at.desc,context_key.asc')
  })

  it('reads only the caller’s own rows, even if an answer carried another user’s', async () => {
    const foreign = storedRows().map((row) => ({ ...row, user_id: OTHER_USER }))
    const lookup = createPreparedContextLookup({
      url: PROJECT_URL,
      anonKey: ANON_KEY,
      accessToken: ACCESS_TOKEN,
      fetch: (async () => Response.json(foreign)) as typeof globalThis.fetch,
    })
    expect(await lookup(CONTEXT_USER, fixtureScope())).toEqual(ok(null))
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-013-03
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-013-03 lookup latency, added request bytes and end-to-end time are measured and recorded separately', () => {
  it('logs the lookup’s own latency and the bytes it adds, apart from the end-to-end time', async () => {
    // A test clock: candidates take 120 ms, the lookup 35 ms, the model 2,000 ms.
    let clock = 0
    const run = await generate({
      now: () => clock,
      onModel: () => {
        clock += 2_000
      },
      standIn: {
        rows: storedRows(),
        onRequest: (path) => {
          if (path === 'rpc/generation_candidate_sets_for_goal') clock += 120
          if (path === 'training_contexts') clock += 35
        },
      },
      request: requestFor(),
    })
    expect(run.result.ok).toBe(true)
    const resolved = run.logged('generation context resolved')
    const complete = run.logged('generation complete')
    const added = byteLength(REPRESENTATIVE_BLOCK) - byteLength(PREPARED_CONTEXT_NONE)
    const cost = { bound: PREPARED_CONTEXT_BOUND.version, lookupMs: 35, addedBytes: added, movements: 3 }
    expect(resolved?.preparedContextCost).toEqual(cost)
    expect(complete?.preparedContextCost).toEqual(cost)
    // End to end is its own field, never the lookup's: 120 + 35 + 2,000.
    expect(resolved?.elapsedMs).toBe(155)
    expect(complete?.elapsedMs).toBe(2_155)
    expect(typeof complete?.promptBytes).toBe('number')
    // The bytes logged are the bytes sent: the same request with no prepared context is that much shorter.
    const baseline = await generate({ standIn: { rows: [] } })
    expect(byteLength(run.messages[0].user) - byteLength(baseline.messages[0].user)).toBe(added)
  })

  it('measures a baseline generation as adding nothing and costing one read; no lookup, no cost', async () => {
    const empty = await generate({ standIn: { rows: [] } })
    expect(empty.logged('generation complete')?.preparedContextCost).toEqual({ bound: PREPARED_CONTEXT_BOUND.version, lookupMs: 0, addedBytes: 0, movements: 0 })
    const unwired = await generate({ withoutLookup: true })
    expect(unwired.logged('generation complete')?.preparedContextCost).toMatchObject({ lookupMs: null, addedBytes: 0 })
  })

  it('makes no latency-saving or zero-overhead claim', () => {
    for (const path of [
      'src/state/v4-generation-context.ts',
      'supabase/functions/_shared/prepared-context.ts',
      'docs/specs/generation/PROMPT_v4.md',
      'docs/journal/workout-v4-20261203/TASK-013.md',
    ]) {
      expect(read(path), path).not.toMatch(/zero[- ]overhead|no overhead|overhead[- ]free|faster generation|saves? (latency|time)|latency saving/i)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-013-04
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-013-04 pending, stale, failed or invalidated context: a still-valid reference or defaults, never a new increase; errors never block', () => {
  /** A stored increase; `through` is the carried engine date, or `'absent'` for a record written before it was carried. */
  const increase = (overrides: Partial<TrainingContextRow> = {}, through: string | null = '2026-12-06') => {
    const payload = movementPayload({ decision: decision('increase', SQUAT_KEY, 230), increase_valid_through: through === 'absent' ? null : through })
    if (through === 'absent') delete payload.increase_valid_through
    return movementRow('back-squat', 'barbell', 'primary_lift', 'fixed:5', payload, overrides)
  }

  it('honours an increase only through the engine’s own date, ready, current and not for Recovery', () => {
    expect(preparedMovementGuidance(increase(), '2026-12-06')).toMatchObject({ kind: 'decision', decision: { kind: 'increase' } })
    expect(preparedMovementGuidance(increase(), '2026-12-07')).toMatchObject({ kind: 'reference', reason: 'increase_expired', load: { value: 225 } })
    // A record written before the date was carried cannot show it is still valid.
    const legacy = increase({}, 'absent')
    expect((legacy.payload as Record<string, unknown>).increase_valid_through).toBeUndefined()
    expect(preparedMovementGuidance(legacy, TODAY)).toMatchObject({ kind: 'reference', reason: 'increase_unverified' })
    expect(preparedMovementGuidance(increase({}, null), TODAY)).toMatchObject({ kind: 'reference', reason: 'increase_unverified' })
    // Explicit Recovery: the engine's own hold at the reference.
    expect(preparedMovementGuidance(increase(), TODAY, { recovery: true })).toMatchObject({ kind: 'reference', reason: 'recovery', load: { value: 225 } })
    // Every other status or version: never the increase.
    expect(preparedMovementGuidance(increase({ status: 'failed', error_code: 'refresh_timeout' }), TODAY)).toMatchObject({ kind: 'reference', reason: 'refresh_failed' })
    expect(preparedMovementGuidance(increase({ status: 'pending' }), TODAY)).toEqual({ kind: 'defaults', reason: 'pending' })
    expect(preparedMovementGuidance(increase({ status: 'invalidated' }), TODAY)).toEqual({ kind: 'defaults', reason: 'invalidated' })
    expect(preparedMovementGuidance(increase({ policy_version: 'v4-advisory-load.0' }), TODAY)).toMatchObject({ kind: 'reference', reason: 'older_policy' })
  })

  it('closes TASK-012’s gap: the engine’s date, not 14 days from a later same-load success', async () => {
    // Three upper-target curl dates (12 reps), then a success inside the band (10 reps) at the same load.
    const window = ['2026-11-07', '2026-11-04', '2026-11-01'].map((date) => performedSession(date, [curls(25, 12)]))
    const active = performedSession('2026-11-11', [curls(25, 10)], { state: 'active' })
    const completed = asCompleted(active, '2026-11-11T11:00:00.000Z')!
    const { records } = await preparedContextRecords({
      evidence: withSession(evidenceFrom(window), sessionEvidence(completed)),
      savingSessionId: active.session.id,
      sessions: [completed.session, ...window.map((entry) => entry.session)],
      hasMore: false,
      movementPatternOf: fixturePatternOf,
      stored: [],
    })
    const curl = records.find((record): record is Extract<PreparedContextRecord, { kind: 'movement' }> => record.kind === 'movement')!
    expect(curl.payload.decision?.kind).toBe('increase')
    expect(curl.payload.reference?.date).toBe('2026-11-11')
    // TASK-011's date: the newest upper-target date (11-07) + 14.
    expect(curl.payload.increase_valid_through).toBe('2026-11-21')
    const row = contextRow({
      context_key: curl.context_key,
      exercise_id: curl.exercise_id,
      equipment_used: curl.equipment_used,
      payload: curl.payload,
    })
    expect(preparedMovementGuidance(row, '2026-11-21')).toMatchObject({ kind: 'decision', decision: { kind: 'increase' } })
    // The old approximation (reference 11-11 + 14 = 11-25) would still have said increase here.
    for (const day of ['2026-11-22', '2026-11-25']) {
      expect(preparedMovementGuidance(row, day)).toMatchObject({ kind: 'reference', reason: 'increase_expired' })
    }
  })

  it('never states a new increase from a pending, stale, failed or invalidated record — in the compact input or the request', () => {
    const variants: TrainingContextRow[] = [
      increase({ status: 'pending' }),
      increase({ status: 'invalidated' }),
      increase({ status: 'failed', error_code: 'refresh_23505' }),
      increase({}, '2026-11-23'),
      increase({}, 'absent'),
      increase({ policy_version: 'v4-advisory-load.0' }),
    ]
    for (const row of variants) {
      for (const recovery of [false, true]) {
        const context = compactTrainingContextFor([row], fixtureScope({ recovery }))
        const increases = (context?.movements ?? []).filter((movement) => movement.decision?.kind === 'increase')
        expect(increases, `${row.status} ${JSON.stringify(row.payload)?.slice(-60)}`).toEqual([])
        const block = preparedContextBlock({ context, sections: promptInput().sections })
        expect(block).not.toContain('increase')
        // A still-valid reference is held, or nothing is stated.
        expect(block === PREPARED_CONTEXT_NONE || block.includes('back-squat | barbell | primary_lift | 5 | hold')).toBe(true)
      }
    }
    // The ready, current, unexpired one — the only increase there is — but not under Recovery.
    expect(preparedContextBlock({ context: compactTrainingContextFor([increase()], fixtureScope()), sections: promptInput().sections })).toContain('| 5 | increase')
    expect(preparedContextBlock({ context: compactTrainingContextFor([increase()], fixtureScope({ recovery: true })), sections: promptInput().sections })).toContain('| 5 | hold')
    // A stub handing the request a failed record's stored increase is still stated as a hold.
    const handed: CompactTrainingContext = {
      version: 1,
      summary: null,
      movements: [{ exercise_id: 'back-squat', equipment: 'barbell', status: 'failed', role: 'primary', reference: movementPayload().reference, decision: decision('increase', SQUAT_KEY, 230), conditioning_range: null, context_key: SQUAT_KEY }],
    }
    expect(movementGuidanceLines(handed, promptInput().sections)).toEqual([
      { exerciseId: 'back-squat', equipment: 'barbell', section: 'primary_lift', reps: '5', decision: 'hold' },
    ])
  })

  it('uses only a ready, current summary with something recent; otherwise the ordinary baseline', () => {
    for (const summary of [
      summaryRow({ status: 'pending', processed_at: null, payload: null }),
      summaryRow({ status: 'failed', error_code: 'refresh_timeout' }),
      summaryRow({ status: 'invalidated' }),
      summaryRow({ policy_version: 'v4-prepared-summary.0' }),
      summaryRow({ payload: { ...storedSummary(), version: 2 } }),
    ]) {
      expect(compactTrainingContextFor([summary], fixtureScope())).toBeNull()
    }
    expect(compactTrainingContextFor([summaryRow()], fixtureScope({ date: '2026-12-20' }))).toBeNull()
    expect(compactTrainingContextFor([summaryRow()], fixtureScope())?.summary?.as_of).toBe('2026-11-22')
    expect(SESSION_SUMMARY_POLICY_VERSION).toBe('v4-prepared-summary.1')
    expect(ADVISORY_POLICY_VERSION).toBe('v4-advisory-load.1')
  })

  it('JOURNEY-012: after a pending or failed refresh Generate gets the still-valid reference or defaults, never the new increase', async () => {
    const failed = storedRows().map((row) =>
      row.context_key === SQUAT_KEY ? { ...row, status: 'failed' as const, error_code: 'refresh_timeout' } : row,
    )
    const afterFailure = await generate({ standIn: { rows: failed } })
    expect(afterFailure.result.ok).toBe(true)
    expect(blockOf(afterFailure.messages[0].user)).toContain('back-squat | barbell | primary_lift | 5 | hold')
    expect(blockOf(afterFailure.messages[0].user)).not.toContain('increase')

    // (Without the older kg context of the same lift, whose own hold would otherwise be stated.)
    const pending = storedRows()
      .filter((row) => !row.context_key.endsWith('|kg|fixed:5'))
      .map((row) => (row.context_key === SQUAT_KEY ? { ...row, status: 'pending' as const } : row))
    const afterPending = await generate({ standIn: { rows: pending } })
    expect(blockOf(afterPending.messages[0].user)).not.toMatch(/back-squat|increase/)
  })

  it('never lets a lookup error block Generate: refusal, transport, timeout, garbage or a throw compose on the baseline', async () => {
    const failures: Record<string, NonNullable<StandIn['contexts']>> = {
      refused: async () => Response.json({ code: '42501', message: 'permission denied' }, { status: 403 }),
      server: async () => Response.json({ code: '57014', message: 'canceling statement' }, { status: 500 }),
      transport: async () => { throw new TypeError('connection reset') },
      'not json': async () => new Response('<html>gateway</html>', { status: 200 }),
      'not a list': async () => Response.json({ rows: [] }),
      hang: (_request, init) =>
        new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    }
    for (const [name, contexts] of Object.entries(failures)) {
      const run = await generate({ standIn: { contexts }, contextTimeoutMs: 25 })
      expect(run.result.ok, name).toBe(true)
      expect(run.messages, name).toHaveLength(1)
      expect(blockOf(run.messages[0].user), name).toBe(PREPARED_CONTEXT_NONE)
      expect(run.logs.some((entry) => entry.level === 'warn' && entry.line.includes('prepared context unavailable')), name).toBe(true)
    }
    // A timed-out read is a typed timeout.
    const hung = createPreparedContextLookup({ url: PROJECT_URL, anonKey: ANON_KEY, accessToken: ACCESS_TOKEN, timeoutMs: 10, fetch: failures.hang as never })
    const answer = await hung(CONTEXT_USER, fixtureScope())
    expect(answer.ok ? null : answer.error.code).toBe(ErrorCode.NETWORK_TIMEOUT)
    // A lookup that throws outright is an error like any other.
    const thrown = await generate({ trainingContext: async () => { throw new Error('boom') } })
    expect(thrown.result.ok).toBe(true)
    expect(blockOf(thrown.messages[0].user)).toBe(PREPARED_CONTEXT_NONE)
    expect(await readPreparedContext(async () => err({ code: ErrorCode.NETWORK_TIMEOUT, message: 'timeout' } as never))).toBeNull()
  })

  it('leaves an unreadable row out and keeps the rest', async () => {
    const rows = [...storedRows(), { ...summaryRow(), id: 'not-a-uuid' }] as unknown[]
    const lookup = createPreparedContextLookup({
      url: PROJECT_URL,
      anonKey: ANON_KEY,
      accessToken: ACCESS_TOKEN,
      fetch: (async () => Response.json([{ garbage: true }, ...rows])) as typeof globalThis.fetch,
    })
    const answer = await lookup(CONTEXT_USER, fixtureScope())
    expect(answer.ok).toBe(true)
    expect((answer.ok ? answer.value : null)?.movements.map((movement) => movement.context_key)).toEqual([SQUAT_KEY, DEADLIFT_KEY, SPLIT_SQUAT_KEY])
  })

  it('states nothing for an entry whose key names no section or rep band (TASK-009’s compact-context fixture)', () => {
    expect(movementGuidanceLines(preparedContextFixture(), promptInput().sections)).toEqual([])
  })
})
