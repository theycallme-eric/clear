/**
 * Workout v4 TASK-012 (REQ-011; AC-V4-011-01 … 05) — the prepared training
 * context, refreshed in the same database call that saves the workout or
 * confirms the observation, against the disposable test backend.
 *
 * Runs for real whenever `scripts/e2e/env.mjs` finds the disposable backend
 * (the controller's `.env.runner.local` during verification, after migration
 * 32 is applied) and skips the backend half otherwise, saying why. A skipped
 * run is not proof.
 *
 * Offline half (always runs):
 *
 *   · migration 32 is purely additive, writes only `training_contexts`, and
 *     adds no queue, scheduler, trigger or HTTP call;
 *   · through the app's own save path (`createWorkoutClients` with the
 *     prepared-context client), Finish sends one write — the completion — and
 *     the refresh is inside it; a failed or slow computation still completes;
 *     a database without migration 32 still completes the old way; a queued set
 *     reaching a completed session carries its refresh in its own call.
 *
 * Backend half — two namespaced throwaway users (`clear-e2e-v4t012-…`), every
 * session written through the product's writers: legacy history completed the
 * old way, one-time initialization in the next completion, tab close, duplicate
 * replay, a supported late actual, a clear landing under the computation, a
 * failed refresh (client- and database-side), a policy change, accepted-workout
 * immutability and RLS. Both users are deleted afterwards (their records go
 * with them); an abandoned run is removed by the harness's stale sweep.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { createAdminClient } from '../../scripts/e2e/client.mjs'
import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import { emailForSlot, isHarnessEmail } from '../../scripts/e2e/namespace.mjs'
import type { AuthSession } from './auth'
import type { Enums } from './database.types'
import { READ_RETRY_ATTEMPTS } from './read-retry'
import { createPreparedContextClient, performedFromTree, PREPARED_CONTEXT_WINDOW, WINDOW_TREE, type PreparedContextClient } from './v4-prepared-context'
import { createWorkoutClients, type WorkoutClients } from './workout'
import { ErrorCode, isErr, ok, type Result } from '../state/errors'
import {
  CONTRACT_VERSION,
  performedEvidenceSchema,
  sessionAcceptanceSchema,
  trainingContextListSchema,
  type SessionSnapshot,
  type TrainingContextRow,
} from '../state/schemas'
import type { SetObservationMutation, SetObservationValues } from '../state/set-observation-mutation'
import { ADVISORY_POLICY_VERSION } from '../state/v4-advisory-policy'
import {
  failedRefresh,
  preparedMovementGuidance,
  SESSION_SUMMARY_CONTEXT_KEY,
  trainingContextRefreshSchema,
  type TrainingContextRefresh,
} from '../state/v4-prepared-context'
import { retryingAdminFetch } from '../test/retrying-admin-fetch'
import { amrap, curls, performedSession, squat, windowTreeOf } from '../test/v4-prepared-context-fixtures'
import type { PerformedEvidence } from '../state/schemas'

const REPO_ROOT = join(import.meta.dirname, '..', '..')
const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8')

const env = readE2eEnv()
const TIMEOUT = 60_000
const SEEDING_TIMEOUT = 240_000
const MIGRATION = '20261207000032_prepared_context_refresh.sql'

const SQUAT_KEY = 'movement|back-squat|barbell|primary_lift|standard|lb|fixed:5'
const CURL_KEY = 'movement|bicep-curls|dumbbells|accessory|standard|lb|range:8-12'

/** A fixed live session for a caller, as `auth.ts` would hand one out. */
function authFor(accessToken: string | null, userId: string) {
  return {
    getSession: (): Promise<Result<AuthSession | null>> =>
      Promise.resolve(
        ok(
          accessToken === null
            ? null
            : { accessToken, refreshToken: 'unused', expiresAt: Date.now() + 3_600_000, user: { id: userId, email: null } },
        ),
      ),
  }
}

const blank: SetObservationValues = {
  actual_reps: null,
  actual_duration_seconds: null,
  actual_distance: null,
  actual_distance_unit: null,
  weight: null,
  weight_unit: 'lb',
  effort: null,
}

/** The exact insert request the durable set path sends. */
function insertMutation(exerciseId: string, setNumber: number, values: SetObservationValues): SetObservationMutation {
  const id = randomUUID()
  return {
    observation_id: id,
    mutation_id: id,
    revision: 1,
    expected_revision: 0,
    operation: 'insert',
    exercise_id: exerciseId,
    set_number: setNumber,
    values: { ...blank, ...values, is_warmup_set: false, rpe: null },
  }
}

function correctionOf(previous: SetObservationMutation, values: SetObservationValues): SetObservationMutation {
  return {
    observation_id: previous.observation_id,
    mutation_id: randomUUID(),
    revision: previous.revision + 1,
    expected_revision: previous.revision,
    operation: 'correct',
    exercise_id: previous.exercise_id,
    set_number: previous.set_number,
    values: { ...blank, ...values },
  }
}

function clearOf(previous: SetObservationMutation): SetObservationMutation {
  return {
    observation_id: previous.observation_id,
    mutation_id: randomUUID(),
    revision: previous.revision + 1,
    expected_revision: previous.revision,
    operation: 'clear',
    exercise_id: previous.exercise_id,
    set_number: previous.set_number,
    values: {},
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Offline: the migration, and the save path's requests
// ─────────────────────────────────────────────────────────────────────────────

/** The migration's top-level statements, comments stripped, function bodies kept whole. */
function topLevelStatements(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let inBody = false
  for (const line of sql.split('\n')) {
    const code = inBody ? line : line.replace(/--.*$/, '')
    if (!inBody && code.trim() === '') continue
    current += `${code}\n`
    const dollars = (code.match(/\$\$/g) ?? []).length
    if (dollars % 2 === 1) inBody = !inBody
    if (!inBody && /;\s*$/.test(code)) {
      statements.push(current.trim())
      current = ''
    }
  }
  return statements
}

describe('migration 32 stores the refresh inside the saving calls, additively (offline)', () => {
  const source = read(`supabase/migrations/${MIGRATION}`)
  const statements = topLevelStatements(source)
  /** The executable SQL: every `--` comment removed (no string literal here holds one). */
  const sql = source.replace(/--.*$/gm, '')

  it('creates three new functions and nothing else: no DROP, RENAME, ALTER, table, type, trigger or data rewrite', () => {
    const heads = statements.map((statement) => statement.split('\n')[0].toLowerCase())
    for (const head of heads) {
      expect(head).toMatch(/^(create or replace function public\.|comment on function public\.|revoke all on function public\.|grant execute on function public\.)/)
    }
    const created = statements
      .map((statement) => /^create or replace function public\.([a-z_]+)\(/i.exec(statement)?.[1])
      .filter((name): name is string => name !== undefined)
    expect(created).toEqual(['apply_training_context_refresh', 'complete_session_with_context', 'mutate_set_observation_with_context'])
    // The two saving functions every existing caller uses are not redefined.
    expect(sql).not.toMatch(/function public\.complete_session\s*\(/i)
    expect(sql).not.toMatch(/function public\.mutate_set_observation\s*\(/i)
    expect(sql).not.toMatch(/\b(drop|rename|alter|truncate)\b\s+(table|function|type|column|policy|index|trigger|schema)/i)
    expect(sql).not.toMatch(/\badd value\b|\bcreate (table|type|trigger|index|policy|schema|extension)\b/i)
  })

  it('writes only training_contexts, by owner-only RLS, with the grants the existing RPCs use', () => {
    const writes = [...sql.matchAll(/\b(insert into|update|delete from)\s+public\.([a-z_]+)/gi)].map((match) => match[2])
    expect(new Set(writes)).toEqual(new Set(['training_contexts']))
    expect(sql).not.toMatch(/security definer/i)
    expect((sql.match(/security invoker/gi) ?? []).length).toBe(3)
    for (const fn of ['apply_training_context_refresh', 'complete_session_with_context', 'mutate_set_observation_with_context']) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\)\\s+from public, anon;`))
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\)\\s+to authenticated`))
    }
  })

  it('adds no queue, scheduler, notification, background worker or HTTP call — and a refresh cannot run on its own', () => {
    expect(sql).not.toMatch(/\bcron\b|pg_net|\bhttp_|\bnotify\b|\blisten\b|pg_notify|\bqueue\b|pgmq|dblink|outbox/i)
    // The shared body refuses unless one of the two saving calls set its marker for this session.
    expect(sql).toMatch(/current_setting\('clear\.training_context_saving_call', true\)/)
    expect((sql.match(/set_config\('clear\.training_context_saving_call', [a-z_]+::text, true\)/g) ?? []).length).toBe(2)
    // The policy is the app's TypeScript engine: no load arithmetic or decision rule lives here.
    expect(sql).not.toMatch(/increase|decrease|next_step|recognized_higher|upper_target/i)
  })

  it('types the new calls and leaves complete_session’s and mutate_set_observation’s signatures as they were', () => {
    const types = read('src/data/database.types.ts')
    expect(types).toMatch(/complete_session: \{\s*Args: \{\s*p_session_id: string\s*p_actual_duration_mins\?: number \| null\s*\}/)
    expect(types).toMatch(/complete_session_with_context: \{\s*Args: \{\s*p_session_id: string\s*p_actual_duration_mins\?: number \| null\s*p_training_context\?: Json \| null\s*\}/)
    expect(types).toMatch(/mutate_set_observation_with_context: \{\s*Args: \{[^}]*p_training_context: Json\s*\}/)
    expect(types).toContain(`supabase/migrations/${MIGRATION}`)
  })
})

/** A recording stand-in for PostgREST over fixture sessions. */
function restDouble(options: {
  readonly sessions: readonly PerformedEvidence[]
  readonly stored?: readonly Pick<TrainingContextRow, 'context_key' | 'status' | 'policy_version'>[]
  readonly answer?: (path: string, body: unknown) => Response | Promise<Response> | null
}) {
  const sent: { method: string; path: string; body: unknown }[] = []
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const byId = new Map(options.sessions.map((entry) => [entry.session.id, entry]))
  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const path = url.pathname.replace(/^\/rest\/v1/, '')
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body))
    sent.push({ method, path, body })
    const custom = options.answer?.(path, body)
    if (custom !== null && custom !== undefined) return custom
    if (method === 'GET' && path === '/workout_sessions') {
      // The window's one embedded read, newest first and bounded as asked.
      const limit = Number(url.searchParams.get('limit') ?? options.sessions.length)
      const rows = [...options.sessions].sort((a, b) => b.session.date.localeCompare(a.session.date)).slice(0, limit)
      return json(url.searchParams.get('select') === WINDOW_TREE ? rows.map(windowTreeOf) : rows.map((entry) => entry.session))
    }
    if (method === 'GET' && (path === '/rest_days' || path === '/load_anchors')) return json([])
    if (method === 'GET' && path === '/training_contexts') return json(options.stored ?? [])
    if (method === 'GET' && path === '/exercise_pattern_weights') {
      return json([{ exercise_id: 'back-squat', movement_pattern: 'squat' }, { exercise_id: 'bicep-curls', movement_pattern: 'pull' }])
    }
    if (method === 'POST' && path === '/rpc/session_as_performed') {
      const found = byId.get((body as { p_session_id: string }).p_session_id)
      return json(found ?? null)
    }
    if (method === 'POST' && (path === '/rpc/complete_session_with_context' || path === '/rpc/complete_session')) {
      const found = byId.get((body as { p_session_id: string }).p_session_id)!
      const session = { ...found.session, completed_at: '2026-11-09T11:00:00.000+00:00' }
      return json({ outcome: 'completed', state: 'completed', session, training_context: { status: 'refreshed', written: 3, unchanged: 0 } })
    }
    if (method === 'POST' && (path === '/rpc/anchor_evidence' || path === '/rpc/set_load_anchors')) return json([])
    if (method === 'POST' && path === '/rpc/record_favorite_completion') return json({ outcome: 'not_a_favorite' })
    return json({ message: `no fixture for ${method} ${path}` }, 404)
  }
  const config = { url: 'https://prepared.test', anonKey: 'anon', fetch: fetchImpl }
  return { sent, config }
}

function offlineHistory() {
  const first = performedSession('2026-11-02', [squat(100), curls(25, 12)])
  const second = performedSession('2026-11-05', [squat(100)])
  const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
  return { first, second, today, sessions: [today, second, first] }
}

const writes = <T extends { method: string; path: string }>(sent: readonly T[]): T[] => sent.filter((request) => request.method !== 'GET' && !/\/rpc\/(session_as_performed|anchor_evidence)$/.test(request.path))

describe('the app’s save path carries the refresh inside the one call that saves (offline rehearsal)', () => {
  it('Finish computes first, then sends one completion carrying the computed records — nothing writes context after it', async () => {
    const { today, sessions } = offlineHistory()
    const { sent, config } = restDouble({ sessions })
    const auth = authFor('token', today.session.user_id)
    const preparedContext = createPreparedContextClient({ auth, supabase: config, now: () => new Date('2026-11-09T11:00:00.000Z') })
    const workout = createWorkoutClients({ auth, supabase: config, preparedContext })

    const completed = await workout.sessions.complete(today.session.id, 42)
    expect(completed.ok && completed.value.state).toBe('completed')
    expect(completed.ok && completed.value.trainingContext).toEqual({ status: 'refreshed', written: 3, unchanged: 0 })

    const saved = writes(sent)
    // The completion is the first write, and the only one that touches prepared context.
    expect(saved[0].path).toBe('/rpc/complete_session_with_context')
    expect(saved.filter((request) => /training_context|apply_training_context_refresh/.test(request.path))).toEqual([])
    expect(sent.filter((request) => request.path === '/training_contexts').map((request) => request.method)).toEqual(['GET'])

    const body = saved[0].body as { p_session_id: string; p_actual_duration_mins: number; p_training_context: TrainingContextRefresh }
    expect(body.p_session_id).toBe(today.session.id)
    expect(body.p_actual_duration_mins).toBe(42)
    const refresh = trainingContextRefreshSchema.parse(body.p_training_context)
    if (refresh.status !== 'computed') throw new Error('expected a computed refresh')
    expect(refresh.as_of).toBe('2026-11-09')
    // One-time initialization: nothing stored yet, so every context the window supports.
    expect(refresh.records.map((record) => record.context_key).sort()).toEqual([CURL_KEY, SQUAT_KEY, SESSION_SUMMARY_CONTEXT_KEY].sort())
    const squatRecord = refresh.records.find((record) => record.context_key === SQUAT_KEY)
    expect(squatRecord?.kind === 'movement' && squatRecord.payload.decision).toMatchObject({ kind: 'increase', suggested: { value: 105, unit: 'lb' } })
    // The identity the database checks: the saving session's own set logs at their revisions.
    const logs = today.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises.flatMap((entry) => entry.set_logs)))
    expect(refresh.observations.map((entry) => entry.id).sort()).toEqual(logs.map((log) => log.id).sort())
  })

  it('a refresh that cannot be computed still completes, carrying a failed document that names the cause', async () => {
    const { today, sessions } = offlineHistory()
    const timedOut = () => new Response(JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }), { status: 500 })
    const { sent, config } = restDouble({
      sessions,
      answer: (path) => (path === '/exercise_pattern_weights' ? timedOut() : null),
    })
    const auth = authFor('token', today.session.user_id)
    const workout = createWorkoutClients({ auth, supabase: config, preparedContext: createPreparedContextClient({ auth, supabase: config }) })
    const completed = await workout.sessions.complete(today.session.id)
    expect(completed.ok && completed.value.state).toBe('completed')
    const body = writes(sent)[0].body as { p_training_context: TrainingContextRefresh }
    expect(body.p_training_context).toEqual(failedRefresh(today.session.id, 'catalog_patterns_read_failed_57014'))
    // The read was retried through the timeout before the refresh gave up.
    expect(sent.filter((request) => request.path === '/exercise_pattern_weights')).toHaveLength(READ_RETRY_ATTEMPTS)
  })

  it('a window read cancelled by the statement timeout is retried, and the completion still carries computed records', async () => {
    const { today, sessions } = offlineHistory()
    let cancelled = 0
    const { sent, config } = restDouble({
      sessions,
      answer: (path) => {
        if (path !== '/workout_sessions' || cancelled > 0) return null
        cancelled += 1
        return new Response(JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }), { status: 500 })
      },
    })
    const auth = authFor('token', today.session.user_id)
    const workout = createWorkoutClients({ auth, supabase: config, preparedContext: createPreparedContextClient({ auth, supabase: config }) })
    expect((await workout.sessions.complete(today.session.id)).ok).toBe(true)
    expect(cancelled).toBe(1)
    expect(sent.filter((request) => request.path === '/workout_sessions')).toHaveLength(2)
    const refresh = trainingContextRefreshSchema.parse((writes(sent)[0].body as { p_training_context: unknown }).p_training_context)
    expect(refresh.status).toBe('computed')
    // Nothing else was retried: the completion went out once.
    expect(writes(sent).filter((request) => request.path === '/rpc/complete_session_with_context')).toHaveLength(1)
  })

  it('reads the window in one request, so a save costs the same few reads whatever the history’s length', async () => {
    const readsFor = async (count: number) => {
      const history = Array.from({ length: count }, (_, index) => performedSession(`2026-${String(9 + Math.floor(index / 28)).padStart(2, '0')}-${String(1 + (index % 28)).padStart(2, '0')}`, [squat(100)]))
      const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
      const { sent, config } = restDouble({ sessions: [today, ...history] })
      const refresh = await createPreparedContextClient({ auth: authFor('token', today.session.user_id), supabase: config }).forCompletion(today.session.id)
      expect(refresh.status).toBe('computed')
      return sent.map((request) => `${request.method} ${request.path}`).sort()
    }
    const short = await readsFor(2)
    const long = await readsFor(40)
    // The window, the stored states and the catalog: three reads, never one per session.
    expect(short).toEqual(['GET /exercise_pattern_weights', 'GET /training_contexts', 'GET /workout_sessions'])
    expect(long).toEqual(short)
  })

  it('a history longer than the window leaves out the periods the window did not read', async () => {
    // Forty daily sessions before today: the window holds today and the newest 29 (back to 2026-10-06).
    const history = Array.from({ length: 40 }, (_, index) => performedSession(new Date(Date.parse('2026-11-03T00:00:00Z') - index * 86_400_000).toISOString().slice(0, 10), [squat(100)]))
    const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
    const { config } = restDouble({ sessions: [today, ...history] })
    const refresh = await createPreparedContextClient({ auth: authFor('token', today.session.user_id), supabase: config }).forCompletion(today.session.id)
    if (refresh.status !== 'computed') throw new Error(JSON.stringify(refresh))
    const summary = refresh.records.find((record) => record.kind === 'session_summary')
    if (summary?.kind !== 'session_summary') throw new Error('no summary')
    // Older sessions exist beyond the window, so a period reaching before 2026-10-07 is not claimed.
    expect(summary.payload.periods.map((period) => period.start)).toEqual(['2026-11-03', '2026-10-27', '2026-10-20', '2026-10-13'])
    expect(summary.payload.periods[0]).toMatchObject({ session_count: 2, completed_count: 2 })
  })

  it('shapes each window session exactly as session_as_performed does, and parses it with TASK-008’s schema', () => {
    const superseded = { revision_status: 'superseded' as const, execution_status: 'not_started' as const, superseded_at: '2026-11-05T10:05:00.000Z' }
    const session = performedSession('2026-11-05', [
      squat(100, [{ is_warmup_set: true, weight: 45 }, {}, {}]),
      curls(25, 12),
      amrap(1500),
      // A superseded prescription never started and never logged: session_as_performed leaves it out.
      { type: 'accessory', blocks: [{ exercises: [{ row: { exercise_id: 'bicep-curls', equipment_used: 'dumbbells', ...superseded } }] }] },
    ])
    const tree = windowTreeOf(session)
    const read = performedFromTree(tree, 'unused')
    if (!read.ok) throw new Error(JSON.stringify(read.error))
    const expected = {
      ...session,
      sections: session.sections.map((entry, index) => (index === 3 ? { ...entry, blocks: entry.blocks.map((blockEntry) => ({ ...blockEntry, exercises: [] })) } : entry)),
    }
    expect(read.value).toEqual(expected)
    // The AMRAP's one-to-one result, embedded as an object, is the block's result.
    expect(read.value.sections[2].blocks[0].block_result).toEqual(session.sections[2].blocks[0].block_result)
    expect(read.value.sections[2].blocks[0].block_result).not.toBeNull()
    // A one-to-one block result read as a one-row array is the same result.
    const asArray = {
      ...tree,
      workout_sections: (tree.workout_sections as Record<string, unknown>[]).map((section) => ({
        ...section,
        workout_blocks: (section.workout_blocks as Record<string, unknown>[]).map((block) => ({ ...block, block_results: block.block_results === null ? [] : [block.block_results] })),
      })),
    }
    expect(performedFromTree(asArray, 'unused')).toEqual(read)
    // An active session reads as active, as of now; anything else is refused, not guessed.
    const active = performedFromTree(windowTreeOf(performedSession('2026-11-09', [squat(100)], { state: 'active' })), '2026-11-09T11:00:00.000Z')
    expect(active.ok && [active.value.state, active.value.as_of]).toEqual(['active', '2026-11-09T11:00:00.000Z'])
    expect(performedFromTree({ id: 'x' }, 'unused').ok).toBe(false)
    expect(PREPARED_CONTEXT_WINDOW).toBe(30)
  })

  it('a computation slower than its bound saves without waiting, as a failed document', async () => {
    const { today, sessions } = offlineHistory()
    const { sent, config } = restDouble({
      sessions,
      answer: (path) => (path === '/training_contexts' ? (new Promise<Response>(() => {}) as unknown as Response) : null),
    })
    const auth = authFor('token', today.session.user_id)
    const preparedContext = createPreparedContextClient({ auth, supabase: config, timeoutMs: 20 })
    const workout = createWorkoutClients({ auth, supabase: config, preparedContext })
    const completed = await workout.sessions.complete(today.session.id)
    expect(completed.ok && completed.value.state).toBe('completed')
    expect((writes(sent)[0].body as { p_training_context: TrainingContextRefresh }).p_training_context).toEqual(failedRefresh(today.session.id, 'refresh_timeout'))
  })

  it('a database without migration 32 completes the old way', async () => {
    const { today, sessions } = offlineHistory()
    const { sent, config } = restDouble({
      sessions,
      answer: (path) =>
        path === '/rpc/complete_session_with_context'
          ? new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }), { status: 404 })
          : null,
    })
    const auth = authFor('token', today.session.user_id)
    const workout = createWorkoutClients({ auth, supabase: config, preparedContext: createPreparedContextClient({ auth, supabase: config }) })
    const completed = await workout.sessions.complete(today.session.id, 30)
    expect(completed.ok && completed.value.state).toBe('completed')
    expect(writes(sent).slice(0, 2).map((request) => request.path)).toEqual(['/rpc/complete_session_with_context', '/rpc/complete_session'])
    expect(writes(sent)[1].body).toEqual({ p_session_id: today.session.id, p_actual_duration_mins: 30 })
  })

  it('without the prepared-context client the completion is sent exactly as before', async () => {
    const { today, sessions } = offlineHistory()
    const { sent, config } = restDouble({ sessions })
    const workout = createWorkoutClients({ auth: authFor('token', today.session.user_id), supabase: config })
    expect((await workout.sessions.complete(today.session.id, 30)).ok).toBe(true)
    expect(sent[0]).toEqual({ method: 'POST', path: '/rpc/complete_session', body: { p_session_id: today.session.id, p_actual_duration_mins: 30 } })
  })

  it('a queued set reaching a completed session carries its refresh in the call that confirms it; the workout on screen sends as before', async () => {
    const done = performedSession('2026-11-05', [squat(100, [{}, {}])])
    const older = performedSession('2026-11-02', [squat(100)])
    const prescription = done.sections[0].blocks[0].exercises[0].exercise.id
    const late = insertMutation(prescription, 3, { actual_reps: 5, weight: 100, effort: 'about_right' })
    const ack = (body: { p_observation_id: string; p_mutation_id: string; p_set_number: number; p_values: SetObservationValues }) => ({
      outcome: 'applied',
      mutation: { observation_id: body.p_observation_id, mutation_id: body.p_mutation_id, revision: 1, expected_revision: 0, operation: 'insert', exercise_id: prescription, set_number: body.p_set_number, values: body.p_values },
      head: {
        revision: 1,
        mutation_id: body.p_mutation_id,
        cleared: false,
        row: {
          id: body.p_observation_id, workout_exercise_id: prescription, prescription_revision_status: 'active', set_number: body.p_set_number,
          ...body.p_values, created_at: '2026-11-06T09:00:00.000+00:00', mutation_revision: 1, last_mutation_id: body.p_mutation_id,
        },
      },
      training_context: { status: 'refreshed', written: 2, unchanged: 0 },
    })
    const { sent, config } = restDouble({
      sessions: [done, older],
      answer: (path, body) =>
        path === '/rpc/mutate_set_observation_with_context' || path === '/rpc/mutate_set_observation'
          ? new Response(JSON.stringify(ack(body as Parameters<typeof ack>[0])), { status: 200 })
          : null,
    })
    const auth = authFor('token', done.session.user_id)
    const workout = createWorkoutClients({ auth, supabase: config, preparedContext: createPreparedContextClient({ auth, supabase: config }) })

    expect((await workout.setLogs.mutate(late, { sessionId: done.session.id })).ok).toBe(true)
    const [confirm] = writes(sent)
    expect(confirm.path).toBe('/rpc/mutate_set_observation_with_context')
    const refresh = trainingContextRefreshSchema.parse((confirm.body as { p_training_context: unknown }).p_training_context)
    expect(refresh.status === 'computed' && refresh.observations.map((entry) => entry.id)).toContain(late.observation_id)

    // A set for the workout being performed is not evidence yet: sent exactly as before.
    sent.length = 0
    expect((await workout.setLogs.mutate(insertMutation(prescription, 4, { actual_reps: 5, weight: 100 }))).ok).toBe(true)
    expect(sent.map((request) => request.path)).toEqual(['/rpc/mutate_set_observation'])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Against the disposable backend
// ─────────────────────────────────────────────────────────────────────────────

const squatRx = (overrides: Record<string, unknown> = {}) => ({
  exercise_id: 'back-squat',
  equipment: 'barbell',
  session_function: 'primary',
  anchor_relationship: 'direct',
  modality: 'reps',
  sets: 3,
  target_kind: 'fixed',
  target_value: 5,
  target_min: null,
  target_max: null,
  target_sequence: null,
  per_side: false,
  distance_unit: null,
  rest_seconds: 150,
  tempo: null,
  load_type: 'absolute',
  load_value: 100,
  is_interval_exercise: false,
  ...overrides,
})
const curlRx = () =>
  squatRx({ exercise_id: 'bicep-curls', equipment: 'dumbbells', session_function: 'accessory', anchor_relationship: 'complementary', target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_value: 25, rest_seconds: 75 })
const block = (exercises: unknown[]) => ({
  structure_type: 'standard',
  rounds: null,
  timer_type: 'none',
  timer_seconds: null,
  round_rest_seconds: null,
  rep_scheme: 'fixed',
  block_notes: null,
  exercises,
})
const section = (section_type: Enums<'section_type'>, blocks: unknown[]) => ({ section_type, section_title: section_type, section_notes: null, blocks })
const acceptance = (date: string, load = 100, withCurls = false) =>
  sessionAcceptanceSchema.parse({
    date,
    location_id: null,
    session_focus: 'lower_body',
    goal_preset: 'balanced',
    requested_duration_mins: 45,
    effective_duration_target_mins: 45,
    computed_duration_mins: 44,
    requested_intensity: 6,
    effective_intensity: 6,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.7.0',
    contract_version: CONTRACT_VERSION,
    is_deload: false,
    workout: {
      title: 'V4 prepared context probe',
      overview: null,
      estimated_duration_mins: 44,
      sections: [
        section('primary_lift', [block([squatRx({ load_value: load })])]),
        ...(withCurls ? [section('accessory', [block([curlRx()])])] : []),
      ],
    },
  })

describe.skipIf(!env.hasBackend)('prepared training context on the disposable backend (TASK-012)', () => {
  type Admin = ReturnType<typeof createAdminClient>
  type Response = Awaited<ReturnType<Admin['selectAs']>>

  const namespace = `v4t012-${randomUUID().slice(0, 8)}`
  const email = (slot: 'a' | 'b') => emailForSlot(slot, namespace)

  let admin: Admin
  let users: Record<'a' | 'b', string>
  let tokens: Record<'a' | 'b', string>
  let supabase: { url: string; anonKey: string }
  /** The app's clients: completion and late actuals carry the refresh. */
  let workout: Record<'a' | 'b', WorkoutClients>
  /** Clients without it: how history was saved before this task. */
  let legacy: WorkoutClients
  let prepared: Record<'a' | 'b', PreparedContextClient>
  /** Every request A's app clients sent, in order. */
  const sentByA: { method: string; path: string }[] = []

  const sessionsOf: Record<string, SessionSnapshot> = {}
  const logged: Record<string, SetObservationMutation[]> = {}

  const must = <T,>(result: Result<T>, what: string): T => {
    if (!result.ok) throw new Error(`${what} failed: ${JSON.stringify(result.error)}`)
    return result.value
  }

  /** A denial is a 401/403/404, or a 200/204 that touched nothing. Never a row. */
  const expectDenied = (response: Response, what: string) => {
    if (response.status === 200 || response.status === 201) {
      expect(response.body, what).toEqual([])
    } else if (response.status !== 204) {
      expect([401, 403, 404], `${what} (status ${response.status})`).toContain(response.status)
    }
  }

  /** How long each refresh and saving call took on this backend, newest last — printed with any failure. */
  const timings: string[] = []
  const timed = async <T,>(label: string, run: () => Promise<T>): Promise<T> => {
    const started = Date.now()
    try {
      return await run()
    } finally {
      timings.push(`${label} ${Date.now() - started} ms`)
    }
  }
  const recent = () => timings.slice(-8).join('; ')

  /** A record's processing state and the recent timings: what a failed readiness check prints. */
  const diagnose = (row: TrainingContextRow | undefined) =>
    row === undefined
      ? `no record (timings: ${recent()})`
      : `${JSON.stringify({ status: row.status, error_code: row.error_code, source_revision: row.source_revision, requested_at: row.requested_at, processed_at: row.processed_at })} (timings: ${recent()})`
  const expectStatus = (row: TrainingContextRow | undefined, status: TrainingContextRow['status'], what: string) =>
    expect(row?.status, `${what}: ${diagnose(row)}`).toBe(status)
  /** The refresh, which must have been computed; otherwise its failure code and the timings. */
  const computedOf = (refresh: TrainingContextRefresh, what: string) => {
    if (refresh.status !== 'computed') throw new Error(`${what}: expected a computed refresh, got ${JSON.stringify(refresh)} (timings: ${recent()})`)
    return refresh
  }
  /** A backend answer that must have succeeded: its body, or its status, code, message and the timings. */
  const okBody = (response: { readonly ok: boolean; readonly status: number; readonly body: unknown }, what: string): unknown => {
    if (!response.ok) {
      const problem = (response.body ?? {}) as { code?: unknown; message?: unknown }
      throw new Error(`${what} failed: status ${response.status}, code ${String(problem.code)}, ${String(problem.message)} (timings: ${recent()})`)
    }
    return response.body
  }
  const forCompletion = (sessionId: string, slot: 'a' | 'b' = 'a') => timed(`forCompletion(${slot})`, () => prepared[slot].forCompletion(sessionId))

  /** A's stored records, read as A — the way any consumer reads them. */
  const recordsOf = async (slot: 'a' | 'b' = 'a'): Promise<Map<string, TrainingContextRow>> => {
    const rows = must(await createPreparedContextClient({ auth: authFor(tokens[slot], users[slot]), supabase }).records(users[slot]), 'read records')
    return new Map(rows.map((row) => [row.context_key, row]))
  }
  const recordOf = async (key: string) => {
    const row = (await recordsOf()).get(key)
    if (row === undefined) throw new Error(`no record ${key} (timings: ${recent()})`)
    return row
  }

  /** A session an earlier case created, or a clear precondition failure rather than a TypeError. */
  const need = (date: string): SessionSnapshot => {
    const found = sessionsOf[date]
    if (found === undefined) throw new Error(`precondition: the ${date} session an earlier case creates is missing (that case failed first)`)
    return found
  }

  /** Any workout left running (a case that failed part-way), abandoned so the next case can start one. */
  const abandonLeftover = async (slot: 'a' | 'b') => {
    const running = await workout[slot].sessions.resume(users[slot])
    if (running.ok && running.value !== null) await workout[slot].sessions.abandon(running.value.session.id)
  }

  /** Accept and start a session through the product's writers, and log squat sets (reps at `load`). */
  const perform = async (
    client: WorkoutClients,
    owner: string,
    date: string,
    squatReps: readonly number[],
    options: { readonly load?: number; readonly curls?: boolean } = {},
  ): Promise<SessionSnapshot> => {
    await abandonLeftover(owner === users.b ? 'b' : 'a')
    const load = options.load ?? 100
    const accepted = must(await client.sessions.accept(owner, acceptance(date, load, options.curls ?? false)), `accept ${date}`)
    must(await client.sessions.start(accepted.session.id), `start ${date}`)
    const squatId = accepted.sections[0].blocks[0].exercises[0].exercise.id
    logged[accepted.session.id] = []
    for (const [index, reps] of squatReps.entries()) {
      const mutation = insertMutation(squatId, index + 1, { actual_reps: reps, weight: load, effort: 'about_right' })
      must(await client.setLogs.mutate(mutation), `squat set ${index + 1} on ${date}`)
      logged[accepted.session.id].push(mutation)
    }
    if (options.curls === true) {
      const curlId = accepted.sections[1].blocks[0].exercises[0].exercise.id
      for (const setNumber of [1, 2, 3]) {
        must(await client.setLogs.mutate(insertMutation(curlId, setNumber, { actual_reps: 12, weight: 25, effort: 'about_right' })), `curl set ${setNumber}`)
      }
    }
    sessionsOf[date] = accepted
    return accepted
  }

  const completeWith = async (sessionId: string, refresh: unknown, token = tokens.a) =>
    timed('complete_session_with_context', () =>
      admin.rpcAs('complete_session_with_context', { p_session_id: sessionId, p_actual_duration_mins: 40, p_training_context: refresh }, token),
    )
  /** Finish through the app's own path, timed, failing with the refresh outcome if the completion fails. */
  const finish = async (sessionId: string, what: string) => {
    const completed = await timed(`Finish ${what}`, () => workout.a.sessions.complete(sessionId))
    return must(completed, `Finish ${what} (timings: ${recent()})`)
  }

  /** A ready record for `key`, made by one completed session if an earlier case did not leave one. */
  const ensureRecord = async (key: string, date: string) => {
    if ((await recordsOf()).get(key)?.status === 'ready') return
    const session = await perform(workout.a, users.a, date, [5, 5, 5], { curls: key === CURL_KEY })
    await finish(session.session.id, `${date} (precondition for ${key})`)
    expectStatus((await recordsOf()).get(key), 'ready', `precondition ${key}`)
  }

  beforeAll(async () => {
    const { url, anonKey, serviceRoleKey } = env
    if (url === null || anonKey === null || serviceRoleKey === null) throw new Error(env.missingReason)
    // The test's own raw reads (`selectAs` and `rpcAs('session_as_performed')`)
    // retry a cancelled statement, a gateway error or a dropped connection as the
    // product's reads do (`src/data/read-retry.ts`); every write — the saving
    // calls, `apply_training_context_refresh`, inserts, updates, deletes — goes
    // out once.
    admin = createAdminClient({ url, anonKey, serviceRoleKey, fetch: retryingAdminFetch() })
    supabase = { url, anonKey }

    for (const slot of ['a', 'b'] as const) expect(isHarnessEmail(email(slot))).toBe(true)
    const a = await admin.ensureConfirmedUser(email('a'))
    const b = await admin.ensureConfirmedUser(email('b'))
    users = { a: a.id, b: b.id }
    tokens = {
      a: (await admin.mintSession(email('a'))).accessToken,
      b: (await admin.mintSession(email('b'))).accessToken,
    }
    const recording: typeof globalThis.fetch = (input, init) => {
      sentByA.push({ method: init?.method ?? 'GET', path: new URL(String(input)).pathname.replace(/^\/rest\/v1/, '') })
      return globalThis.fetch(input, init)
    }
    // The production time bound (PREPARED_CONTEXT_TIMEOUT_MS), so these cases show it holds here.
    prepared = {
      a: createPreparedContextClient({ auth: authFor(tokens.a, users.a), supabase: { ...supabase, fetch: recording } }),
      b: createPreparedContextClient({ auth: authFor(tokens.b, users.b), supabase }),
    }
    workout = {
      a: createWorkoutClients({ auth: authFor(tokens.a, users.a), supabase: { ...supabase, fetch: recording }, preparedContext: prepared.a }),
      b: createWorkoutClients({ auth: authFor(tokens.b, users.b), supabase, preparedContext: prepared.b }),
    }
    legacy = createWorkoutClients({ auth: authFor(tokens.a, users.a), supabase })
  }, TIMEOUT)

  // One case failing part-way must not leave a workout running for the next.
  afterEach(async () => {
    if (workout === undefined) return
    for (const slot of ['a', 'b'] as const) await abandonLeftover(slot)
  }, TIMEOUT)

  afterAll(async () => {
    if (admin === undefined) return
    for (const slot of ['a', 'b'] as const) {
      const user = await admin.findUserByEmail(email(slot))
      if (user !== null) await admin.deleteUser(user.id)
    }
  }, TIMEOUT)

  it('migration 32 is on the disposable backend', async () => {
    const probe = await completeWith(randomUUID(), null)
    expect(probe.status, `apply supabase/migrations/${MIGRATION} to the disposable backend first: ${JSON.stringify(probe.body)}`).toBe(200)
    expect(okBody(probe, 'migration probe')).toMatchObject({ outcome: 'not_found', training_context: { status: 'skipped' } })
  }, TIMEOUT)

  it('AC-V4-011-04: a new user with no history has no prepared record, and every consumer gets ordinary defaults', async () => {
    expect((await recordsOf()).size).toBe(0)
    expect(preparedMovementGuidance((await recordsOf()).get(SQUAT_KEY), '2026-11-01')).toEqual({ kind: 'defaults', reason: 'no_record' })
  }, TIMEOUT)

  it('AC-V4-011-01/02/04: existing history is initialized once, inside the call that completes the next workout — nothing else writes it', async () => {
    // History saved before this task, the old way: no refresh, and nothing fills it in the background.
    const s1 = await perform(legacy, users.a, '2026-11-02', [5, 5, 5], { curls: true })
    must(await legacy.sessions.complete(s1.session.id), 'complete 11-02 the old way')
    const s2 = await perform(legacy, users.a, '2026-11-05', [5, 5, 5])
    must(await legacy.sessions.complete(s2.session.id), 'complete 11-05 the old way')
    expect((await recordsOf()).size).toBe(0)

    // The next workout, through the app's own Finish: two of three sets logged (the third arrives late, below).
    const s3 = await perform(workout.a, users.a, '2026-11-09', [5, 5])
    sentByA.length = 0
    const completed = must(await timed('Finish 11-09', () => workout.a.sessions.complete(s3.session.id, 41)), 'Finish 11-09')
    expect(completed.state).toBe('completed')
    expect(completed.trainingContext, `the refresh outcome (timings: ${recent()})`).toMatchObject({ status: 'refreshed', written: 3 })
    // Reads, then one saving call; no other request ever writes the prepared context.
    const contextWrites = sentByA.filter((request) => request.method !== 'GET' && /training_context|complete_session/.test(request.path))
    expect(contextWrites.map((request) => request.path)).toEqual(['/rpc/complete_session_with_context'])

    // Read at once, by a fresh client (another tab): the records are there.
    const records = await recordsOf()
    expect([...records.keys()].sort()).toEqual([CURL_KEY, SQUAT_KEY, SESSION_SUMMARY_CONTEXT_KEY].sort())
    for (const row of records.values()) {
      expectStatus(row, 'ready', row.context_key)
      expect(row).toMatchObject({ user_id: users.a, source_revision: 1, error_code: null })
    }
    const squatRow = records.get(SQUAT_KEY)!
    expect(squatRow).toMatchObject({ kind: 'movement', exercise_id: 'back-squat', equipment_used: 'barbell', policy_version: ADVISORY_POLICY_VERSION })
    expect(squatRow.processed_at).not.toBeNull()
    expect(squatRow.payload).toMatchObject({
      role: 'primary',
      structure_type: 'standard',
      evidence: { first_date: '2026-11-02', last_date: '2026-11-09', session_count: 3, complete_attempt_count: 2 },
      reference: { load: { value: 100, unit: 'lb', per_hand: false }, reps: 5 },
      // Two complete upper-target dates are not three: hold the demonstrated load.
      decision: { rule_version: ADVISORY_POLICY_VERSION, kind: 'hold', suggested: { value: 100, unit: 'lb' }, evidence: { context_key: SQUAT_KEY, source_revision: 1, digest: squatRow.evidence_digest } },
      conditioning_range: null,
    })
    // Curls were not in this workout, but existing history is initialized once.
    expect(records.get(CURL_KEY)?.payload).toMatchObject({ role: 'accessory', decision: { kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true } } })
    const summary = records.get(SESSION_SUMMARY_CONTEXT_KEY)?.payload as { as_of: string; periods: unknown[]; sessions: unknown[] }
    expect(summary.as_of).toBe('2026-11-09')
    expect(summary.periods).toHaveLength(8)
    expect(summary.periods.slice(0, 3)).toEqual([
      { start: '2026-11-03', end: '2026-11-09', session_count: 2, completed_count: 2 },
      { start: '2026-10-27', end: '2026-11-02', session_count: 1, completed_count: 1 },
      { start: '2026-10-20', end: '2026-10-26', session_count: 0, completed_count: 0 },
    ])
    expect(summary.sessions).toHaveLength(3)
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-02: closing the tab right after the save loses nothing — the one request carries the refresh', async () => {
    // Another user, another history: compute, send the single completion, and never touch it again.
    const b1 = await perform(workout.b, users.b, '2026-11-03', [5, 5, 5])
    const refresh = computedOf(await forCompletion(b1.session.id, 'b'), 'B 11-03')
    const only = await completeWith(b1.session.id, refresh, tokens.b)
    expect(okBody(only, 'B’s one completion')).toMatchObject({ outcome: 'completed' })
    // A new tab, later: the session completed and its context ready, with nothing else having run.
    const records = await recordsOf('b')
    expectStatus(records.get(SQUAT_KEY), 'ready', 'B squat')
    expect(records.get(SQUAT_KEY)).toMatchObject({ user_id: users.b })
    expectStatus(records.get(SESSION_SUMMARY_CONTEXT_KEY), 'ready', 'B summary')
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-02: a duplicate completion or a replayed refresh changes nothing and repeats no increment', async () => {
    const s3 = need('2026-11-09').session.id
    const before = await recordsOf()
    // The retried completion finds the session completed and stores the same refresh: nothing moves.
    const recomputed = computedOf(await forCompletion(s3), 'recomputed 11-09')
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const retried = await completeWith(s3, recomputed)
      expect(okBody(retried, 'retried completion')).toMatchObject({ outcome: 'invalid_transition', state: 'completed', training_context: { status: 'refreshed', written: 0 } })
    }
    const after = await recordsOf()
    for (const key of before.keys()) {
      expect(after.get(key)).toEqual(before.get(key))
    }
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-02: a supported late actual refreshes only its contexts in the call that confirms it; replaying it changes nothing', async () => {
    const s3 = need('2026-11-09')
    const before = await recordsOf()
    const late = insertMutation(s3.sections[0].blocks[0].exercises[0].exercise.id, 3, { actual_reps: 5, weight: 100, effort: 'about_right' })
    sentByA.length = 0
    // The durable queue names the request's own session when it is not the workout on screen.
    const ack = must(await timed('late set', () => workout.a.setLogs.mutate(late, { sessionId: s3.session.id })), 'late set')
    expect(ack.outcome).toBe('applied')
    expect(sentByA.filter((request) => request.method !== 'GET' && /mutate_set_observation|training_context/.test(request.path)).map((request) => request.path)).toEqual([
      '/rpc/mutate_set_observation_with_context',
    ])

    const after = await recordsOf()
    const squatRow = after.get(SQUAT_KEY)!
    // Three complete upper-target dates within 14 days: one step up, recorded once.
    expectStatus(squatRow, 'ready', 'squat after the late set')
    expect(squatRow).toMatchObject({ source_revision: 2 })
    expect(squatRow.payload).toMatchObject({
      evidence: { complete_attempt_count: 3, observation_count: 9 },
      decision: { kind: 'increase', suggested: { value: 105, unit: 'lb', per_hand: false }, evidence: { source_revision: 2 } },
    })
    expect(squatRow.evidence_digest).not.toBe(before.get(SQUAT_KEY)?.evidence_digest)
    // Curls were not touched by that set: their record is not rewritten.
    expect(after.get(CURL_KEY)).toEqual(before.get(CURL_KEY))

    // The same request again (its answer lost): replayed, and no second increment.
    expect(must(await workout.a.setLogs.mutate(late, { sessionId: s3.session.id }), 'replayed late set').outcome).toBe('replayed')
    const replayed = await recordsOf()
    expect(replayed.get(SQUAT_KEY)).toEqual(squatRow)
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-02: a refresh computed before another save stored the same record never overwrites it; the record waits for the next save', async () => {
    const s3 = need('2026-11-09').session.id
    const stored = await recordOf(SQUAT_KEY)
    const recomputed = computedOf(await forCompletion(s3), 'recomputed 11-09')
    // As if read before the last save stored the squat record: an older base and a different reading.
    const older = {
      ...recomputed,
      records: recomputed.records.map((record) =>
        record.context_key === SQUAT_KEY ? { ...record, base_revision: stored.source_revision - 1, evidence_digest: 'f'.repeat(64) } : record,
      ),
    }
    const answer = await completeWith(s3, older)
    expect(okBody(answer, 'older-based refresh')).toMatchObject({ outcome: 'invalid_transition', state: 'completed', training_context: { status: 'refreshed', written: 0, marked: 1 } })
    const kept = await recordOf(SQUAT_KEY)
    expect(kept).toMatchObject({ status: 'invalidated', source_revision: stored.source_revision, evidence_digest: stored.evidence_digest, payload: stored.payload })
    expect(preparedMovementGuidance(kept, '2026-11-10')).toEqual({ kind: 'defaults', reason: 'invalidated' })

    // The next save with a current reading refreshes it, one revision on.
    const current = computedOf(await forCompletion(s3), 'current 11-09')
    expect(okBody(await completeWith(s3, current), 'current refresh')).toMatchObject({ training_context: { status: 'refreshed', written: 1 } })
    const refreshed = await recordOf(SQUAT_KEY)
    expectStatus(refreshed, 'ready', 'squat after the next save')
    expect(refreshed).toMatchObject({ source_revision: stored.source_revision + 1, evidence_digest: stored.evidence_digest })
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-02/03: a clear landing under the computation invalidates instead of storing and suppresses the number; the next save reads a corrected set at its final revision', async () => {
    await ensureRecord(SQUAT_KEY, '2026-11-11')
    const s4 = await perform(workout.a, users.a, '2026-11-12', [5, 5, 5], { load: 105 })
    const refresh = computedOf(await forCompletion(s4.session.id), '11-12')
    // The athlete clears a set (confirmed while the workout is active) after the refresh was computed.
    must(await workout.a.setLogs.mutate(clearOf(logged[s4.session.id][2])), 'clear set 3')
    const finished = await completeWith(s4.session.id, refresh)
    // The completion stands; the stale computation is not stored.
    expect(okBody(finished, 'completion 11-12')).toMatchObject({ outcome: 'completed', training_context: { status: 'stale' } })
    const squatRow = await recordOf(SQUAT_KEY)
    expectStatus(squatRow, 'invalidated', 'squat after the stale save')
    expectStatus(await recordOf(SESSION_SUMMARY_CONTEXT_KEY), 'invalidated', 'summary after the stale save')
    expect(preparedMovementGuidance(squatRow, '2026-11-13')).toEqual({ kind: 'defaults', reason: 'invalidated' })

    // The next save refreshes it from the confirmed observations: without the cleared set, and with a
    // set corrected during the workout read once, at its final revision (5 reps saved, corrected to 4,
    // too hard). As first saved, 105 × 5 × 3 would have been recognized at once; corrected, it is a
    // miss, so the demonstrated 100 is held.
    const s5 = await perform(workout.a, users.a, '2026-11-14', [5, 5, 5], { load: 105 })
    must(await workout.a.setLogs.mutate(correctionOf(logged[s5.session.id][1], { actual_reps: 4, weight: 105, effort: 'too_hard' })), 'correct set 2')
    const completed = await finish(s5.session.id, '11-14')
    const refreshed = await recordOf(SQUAT_KEY)
    expectStatus(refreshed, 'ready', `squat after Finish 11-14 (refresh outcome ${JSON.stringify(completed.trainingContext)})`)
    expect(refreshed.payload).toMatchObject({
      evidence: { last_date: '2026-11-14' },
      reference: { load: { value: 100 } },
      decision: { kind: 'hold', suggested: { value: 100, unit: 'lb' } },
    })
    expect(refreshed.source_revision).toBeGreaterThan(squatRow.source_revision)
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-03: completion succeeds when the refresh fails; failed records hold the demonstrated reference and never increase', async () => {
    await ensureRecord(SQUAT_KEY, '2026-11-15')
    // The app could not compute (a timeout): the completion carries the failure.
    const s6 = await perform(workout.a, users.a, '2026-11-16', [5, 5, 5], { load: 105 })
    const failed = await completeWith(s6.session.id, failedRefresh(s6.session.id, 'refresh_timeout'))
    expect(okBody(failed, 'completion 11-16')).toMatchObject({ outcome: 'completed', state: 'completed', training_context: { status: 'failed', error_code: 'refresh_timeout' } })
    const squatRow = await recordOf(SQUAT_KEY)
    expectStatus(squatRow, 'failed', 'squat after the failed refresh')
    expect(squatRow).toMatchObject({ error_code: 'refresh_timeout' })
    expect(preparedMovementGuidance(squatRow, '2026-11-17')).toMatchObject({ kind: 'reference', load: { value: 100, unit: 'lb' }, reason: 'refresh_failed' })

    // The database refuses what it was sent (a payload that is not an object): the completion still commits.
    const s7 = await perform(workout.a, users.a, '2026-11-18', [5, 5, 5], { load: 105 })
    const computed = computedOf(await forCompletion(s7.session.id), '11-18')
    const broken = { ...computed, records: computed.records.map((record, index) => (index === 0 ? { ...record, payload: 'not an object' } : record)) }
    const refused = await completeWith(s7.session.id, broken)
    expect(okBody(refused, 'completion 11-18')).toMatchObject({ outcome: 'completed', training_context: { status: 'failed' } })
    expect(must(await workout.a.sessions.snapshot(s7.session.id), 'snapshot 11-18').session.completed_at).not.toBeNull()
    const stillFailed = await recordOf(SQUAT_KEY)
    expectStatus(stillFailed, 'failed', 'squat after the refused refresh')
    expect(preparedMovementGuidance(stillFailed, '2026-11-19').kind).not.toBe('decision')
  }, SEEDING_TIMEOUT)

  it('AC-V4-011-02/05: after a policy change an older record stays as it is until the next save; accepted workouts stay as accepted', async () => {
    await ensureRecord(CURL_KEY, '2026-11-19')
    // A record left by an older policy version, as an older build stored it.
    const curl = await recordOf(CURL_KEY)
    const olderPayload = { ...(curl.payload as Record<string, unknown>), decision: { ...((curl.payload as { decision: Record<string, unknown> }).decision), rule_version: 'v4-advisory-load.0' } }
    const aged = await admin.updateAs('training_contexts', { id: `eq.${curl.id}` }, { policy_version: 'v4-advisory-load.0', payload: olderPayload }, tokens.a)
    okBody(aged, 'age the curls record')
    // Nothing runs in the background: it stays exactly as stored.
    const waited = await recordOf(CURL_KEY)
    expect(waited).toMatchObject({ policy_version: 'v4-advisory-load.0', status: 'ready' })
    expect(preparedMovementGuidance(waited, '2026-11-19')).toMatchObject({ kind: 'reference', reason: 'older_policy' })

    // An accepted, not yet started workout, and the one being finished.
    const upcoming = must(await workout.a.sessions.accept(users.a, acceptance('2026-11-22', 100, true)), 'accept upcoming')
    const s8 = await perform(workout.a, users.a, '2026-11-20', [5, 5, 5], { load: 105 })
    const atStart = must(await workout.a.sessions.asIntendedAtStart(s8.session.id), 'as intended at start')

    // The next save (a squat-only session) repairs the failed record and rewrites the older one.
    const completed = await finish(s8.session.id, '11-20')
    const records = await recordsOf()
    const outcome = `refresh outcome ${JSON.stringify(completed.trainingContext)}`
    expectStatus(records.get(SQUAT_KEY), 'ready', `squat after Finish 11-20 (${outcome})`)
    expect(records.get(SQUAT_KEY)).toMatchObject({ error_code: null })
    expectStatus(records.get(CURL_KEY), 'ready', `curls after Finish 11-20 (${outcome})`)
    expect(records.get(CURL_KEY)).toMatchObject({ policy_version: ADVISORY_POLICY_VERSION })
    expect(records.get(CURL_KEY)?.payload).toMatchObject({ decision: { rule_version: ADVISORY_POLICY_VERSION } })
    expectStatus(records.get(SESSION_SUMMARY_CONTEXT_KEY), 'ready', `summary after Finish 11-20 (${outcome})`)

    // The refresh changed no accepted prescription: not the upcoming workout's, not the finished one's.
    expect(must(await workout.a.sessions.snapshot(upcoming.session.id), 'upcoming again').sections).toEqual(upcoming.sections)
    expect(must(await workout.a.sessions.asIntendedAtStart(s8.session.id), 'as intended at start again').sections).toEqual(atStart.sections)
    expect(upcoming.sections[0].blocks[0].exercises[0].exercise.load_value).toBe(100)
    must(await workout.a.sessions.abandon(upcoming.session.id), 'abandon upcoming')
  }, SEEDING_TIMEOUT)

  it('the window read in one request holds exactly what session_as_performed returns for every completed session', async () => {
    await ensureRecord(SQUAT_KEY, '2026-11-21')
    const window = await admin.selectAs(
      'workout_sessions',
      { select: WINDOW_TREE, user_id: `eq.${users.a}`, order: 'date.desc,created_at.desc', limit: String(PREPARED_CONTEXT_WINDOW + 1) },
      tokens.a,
    )
    const trees = okBody(window, 'window read') as Record<string, unknown>[]
    const completed = trees.filter((tree) => tree.completed_at !== null && tree.abandoned_at === null)
    // Corrected, cleared, late and failed-refresh sessions are all among them by now.
    expect(completed.length).toBeGreaterThan(0)
    for (const tree of completed) {
      const fromTree = performedFromTree(tree, 'unused')
      const fromRpc = okBody(await admin.rpcAs('session_as_performed', { p_session_id: tree.id }, tokens.a), `session_as_performed ${String(tree.date)}`)
      expect(fromTree.ok, JSON.stringify(fromTree)).toBe(true)
      expect(fromTree.ok && fromTree.value, `session ${String(tree.date)}`).toEqual(performedEvidenceSchema.parse(fromRpc))
    }
  }, SEEDING_TIMEOUT)

  it('a save reads the same few requests however long the history is — no per-session reconstruction', async () => {
    const running = await perform(workout.a, users.a, '2026-11-22', [5, 5, 5])
    const history = okBody(await admin.selectAs('workout_sessions', { select: 'id', user_id: `eq.${users.a}` }, tokens.a), 'history ids') as unknown[]
    sentByA.length = 0
    const refresh = computedOf(await forCompletion(running.session.id), `refresh over ${history.length} sessions`)
    expect(refresh.records.length).toBeGreaterThan(0)
    const requests = sentByA.map((request) => `${request.method} ${request.path}`)
    expect(requests.filter((request) => request.includes('/rpc/')), requests.join(', ')).toEqual([])
    expect(new Set(requests)).toEqual(new Set(['GET /workout_sessions', 'GET /training_contexts', ...(requests.includes('GET /exercise_pattern_weights') ? ['GET /exercise_pattern_weights'] : [])]))
    expect(requests.length).toBeLessThanOrEqual(3 * READ_RETRY_ATTEMPTS)
  }, SEEDING_TIMEOUT)

  it('RLS: B cannot read, change or refresh A’s prepared context, and anon cannot reach any of it', async () => {
    // Its own preconditions: records for both users, and a session of A's for B to aim at.
    await ensureRecord(SQUAT_KEY, '2026-11-23')
    if ((await recordsOf('b')).size === 0) {
      const b2 = await perform(workout.b, users.b, '2026-11-23', [5, 5, 5])
      await completeWith(b2.session.id, computedOf(await forCompletion(b2.session.id, 'b'), 'B 11-23'), tokens.b)
    }
    const target = await perform(workout.a, users.a, '2026-11-24', [5, 5, 5])
    const before = await recordsOf()
    expect(before.size).toBeGreaterThan(0)
    const aSquat = before.get(SQUAT_KEY)!

    // Reads: nothing of A's for B or anon.
    expectDenied(await admin.selectAs('training_contexts', { user_id: `eq.${users.a}` }, tokens.b), 'B reads A')
    const bOwn = trainingContextListSchema.parse(okBody(await admin.selectAs('training_contexts', {}, tokens.b), 'B reads its own'))
    expect(bOwn.length).toBeGreaterThan(0)
    expect(bOwn.every((row) => row.user_id === users.b)).toBe(true)
    expectDenied(await admin.selectAs('training_contexts', {}, env.anonKey!), 'anon reads')

    // Direct writes to A's rows.
    expectDenied(await admin.updateAs('training_contexts', { id: `eq.${aSquat.id}` }, { status: 'invalidated' }, tokens.b), 'B updates A')
    expectDenied(await admin.deleteAs('training_contexts', { id: `eq.${aSquat.id}` }, tokens.b), 'B deletes A')
    const forged = await admin.insertAs('training_contexts', { user_id: users.a, kind: 'session_summary', context_key: 'forged', policy_version: 'x', status: 'pending' }, tokens.b)
    expect([401, 403], `B forges a row for A (status ${forged.status})`).toContain(forged.status)

    // The saving calls, on A's session or prescription, as B: refused, nothing written.
    const aSession = target.session.id
    const refresh = computedOf(await forCompletion(aSession), 'A 11-24')
    const asB = await completeWith(aSession, refresh, tokens.b)
    expect(okBody(asB, 'B completes A’s session')).toMatchObject({ outcome: 'not_found', training_context: { status: 'skipped' } })
    const aPrescription = target.sections[0].blocks[0].exercises[0].exercise.id
    const bLate = insertMutation(aPrescription, 4, { actual_reps: 5, weight: 105 })
    const lateAsB = await admin.rpcAs(
      'mutate_set_observation_with_context',
      { p_observation_id: bLate.observation_id, p_mutation_id: bLate.mutation_id, p_revision: 1, p_expected_revision: 0, p_operation: 'insert', p_exercise_id: aPrescription, p_set_number: 4, p_values: bLate.values, p_training_context: refresh },
      tokens.b,
    )
    expect(okBody(lateAsB, 'B confirms a set on A’s prescription')).toMatchObject({ outcome: 'not_found', training_context: { status: 'skipped' } })
    // The shared body never runs on its own — not for B, not for A.
    for (const token of [tokens.b, tokens.a]) {
      const alone = await admin.rpcAs('apply_training_context_refresh', { p_session_id: aSession, p_refresh: refresh }, token)
      expect([401, 403], `a refresh on its own (status ${alone.status})`).toContain(alone.status)
    }
    // Anon cannot call the saving calls at all.
    const anon = await completeWith(aSession, refresh, env.anonKey!)
    expect([401, 403, 404], `anon completes (status ${anon.status})`).toContain(anon.status)

    const after = await recordsOf()
    for (const key of before.keys()) expect(after.get(key)).toEqual(before.get(key))
  }, SEEDING_TIMEOUT)

  it('reads its own errors the way callers do (sanity for the harness)', async () => {
    const answer = await createPreparedContextClient({ auth: authFor(null, users.a), supabase }).records(users.a)
    expect(isErr(answer) && answer.error.code).toBe(ErrorCode.AUTH_UNAUTHENTICATED)
  })
})
