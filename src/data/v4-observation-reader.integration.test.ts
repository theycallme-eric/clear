/**
 * Workout v4 TASK-008 (REQ-010; AC-V4-010-01 … 04) — the confirmed
 * observation evidence reader, against the disposable test backend.
 *
 * Runs for real whenever `scripts/e2e/env.mjs` finds the disposable backend
 * (the controller's `.env.runner.local` during verification) and skips the
 * backend half otherwise, saying why. A skipped run is not proof.
 *
 * Offline half (always runs):
 *
 *   · the reader consumes TASK-030's field matrix — every column the matrix
 *     names for the evidence tables is read, or refused with its reason;
 *   · it is made of existing reads only (no writer, no draft, no queue), and
 *     the anchor read it fills the gaps of is unchanged;
 *   · a rehearsal over the migration-transcribed double: the product's own
 *     writers save, correct, clear and retry, and the reader sends only reads.
 *
 * Backend half — two namespaced throwaway users (`clear-e2e-v4t008-…`), every
 * observation written through the product's own writers (`createWorkoutClients`:
 * `persist_session`, `start_session`, `mutate_set_observation`, `block_results`,
 * `block_movement_results`, the swap, the movement note, `complete_session`;
 * the debrief; `mark_rest_day`). The only direct write is the one the data
 * model supports and no shipped screen offers: marking a prescription skipped.
 * Both users are deleted afterwards; an abandoned run is removed by the
 * harness's stale sweep.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createAdminClient } from '../../scripts/e2e/client.mjs'
import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import { emailForSlot, isHarnessEmail } from '../../scripts/e2e/namespace.mjs'
import type { AuthSession } from './auth'
import type { Enums } from './database.types'
import { LOGGING_FIELDS } from './refinement-logging-contract'
import { createRestDayClient } from './rest-days'
import { createSummaryClient } from './summary'
import { createObservationReader, OBSERVATION_WINDOW_MAX, type ObservationReader } from './v4-observation-reader'
import { createWorkoutClients, type WorkoutClients } from './workout'
import { ErrorCode, isErr, ok, type Result } from '../state/errors'
import {
  anchorEvidenceSchema,
  sessionAcceptanceSchema,
  V4_CONTRACT_VERSION,
  type LoadRange,
  type LoadRecommendation,
  type SessionSnapshot,
} from '../state/schemas'
import type { SetObservationMutation, SetObservationValues } from '../state/set-observation-mutation'
import { prescriptionFor } from '../state/swap'
import { canonicalEvidence } from '../state/v4-contracts'
import {
  EVIDENCE_SOURCES,
  evidenceIdentities,
  setEvidence,
  type BlockEvidence,
  type ObservationEvidence,
  type PrescriptionEvidence,
  type SessionEvidence,
} from '../state/v4-observation-evidence'
import {
  createLoggingDouble,
  LOGGING_DOUBLE_ANON_KEY,
  LOGGING_DOUBLE_TOKEN,
  LOGGING_DOUBLE_URL,
} from '../test/logging-contract-double'
import { retryingAdminFetch } from '../test/retrying-admin-fetch'
import { snapshotFixture } from '../test/workout-double'

const REPO_ROOT = join(import.meta.dirname, '..', '..')
const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8')

const env = readE2eEnv()
const TIMEOUT = 60_000
const SEEDING_TIMEOUT = 240_000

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
  weight_unit: 'kg',
  effort: null,
}

/** The exact insert request the durable set path sends (`setObservationMutation`'s shape). */
function insertMutation(
  exerciseId: string,
  setNumber: number,
  values: SetObservationValues,
  options: { readonly warmup?: boolean; readonly rpe?: number | null } = {},
): SetObservationMutation {
  const id = randomUUID()
  return {
    observation_id: id,
    mutation_id: id,
    revision: 1,
    expected_revision: 0,
    operation: 'insert',
    exercise_id: exerciseId,
    set_number: setNumber,
    values: { ...blank, ...values, is_warmup_set: options.warmup ?? false, rpe: options.rpe ?? null },
  }
}

function followUp(
  previous: SetObservationMutation,
  operation: 'correct' | 'clear',
  values: SetObservationValues = {},
): SetObservationMutation {
  return {
    observation_id: previous.observation_id,
    mutation_id: randomUUID(),
    revision: previous.revision + 1,
    expected_revision: previous.revision,
    operation,
    exercise_id: previous.exercise_id,
    set_number: previous.set_number,
    values: operation === 'clear' ? {} : { ...blank, ...values },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The probe sessions, in the generation contract's own shape
// ─────────────────────────────────────────────────────────────────────────────

const range: LoadRange = { version: 1, lower: 12, upper: 16, unit: 'kg', per_hand: true, source_version: 'range.1' }
const recommendation: LoadRecommendation = {
  version: 1,
  decision: {
    rule_version: 'advisory.1',
    kind: 'increase',
    suggested: { value: 57.5, unit: 'kg', per_hand: false },
    evidence: { context_key: 'movement:bench-press:barbell:primary', source_revision: 4, digest: null },
  },
  accepted: { source: 'override', load: { value: 60, unit: 'kg', per_hand: false } },
}

const rx = (overrides: Record<string, unknown> = {}) => ({
  exercise_id: 'bench-press',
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
  rest_seconds: 120,
  tempo: null,
  load_type: 'absolute',
  load_value: 60,
  is_interval_exercise: false,
  ...overrides,
})
const conditioningRx = (overrides: Record<string, unknown>) =>
  rx({ session_function: 'conditioning', anchor_relationship: 'neutral', sets: null, rest_seconds: null, is_interval_exercise: true, ...overrides })
const burpees = (overrides: Record<string, unknown> = {}) =>
  conditioningRx({ exercise_id: 'burpees', equipment: 'bodyweight', target_value: 10, load_type: 'bodyweight', load_value: null, ...overrides })
const block = (exercises: unknown[], overrides: Record<string, unknown> = {}) => ({
  structure_type: 'standard',
  rounds: null,
  timer_type: 'none',
  timer_seconds: null,
  round_rest_seconds: null,
  rep_scheme: 'fixed',
  block_notes: null,
  exercises,
  ...overrides,
})
const section = (section_type: Enums<'section_type'>, blocks: unknown[]) => ({ section_type, section_title: section_type, section_notes: null, blocks })
const acceptance = (date: string, sections: unknown[], overrides: Record<string, unknown> = {}) =>
  sessionAcceptanceSchema.parse({
    date,
    location_id: null,
    session_focus: 'upper_body',
    goal_preset: 'balanced',
    requested_duration_mins: 60,
    effective_duration_target_mins: 60,
    computed_duration_mins: 58,
    requested_intensity: 6,
    effective_intensity: 6,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.4.0',
    contract_version: V4_CONTRACT_VERSION,
    is_deload: false,
    workout: { title: 'V4 evidence probe', overview: null, estimated_duration_mins: 58, sections },
    ...overrides,
  })
const benchOnly = (date: string, overrides: Record<string, unknown> = {}) =>
  acceptance(date, [section('primary_lift', [block([rx({ sets: 1 })])])], overrides)


/**
 * S1: the full spread — every set moment, every timed family, a range, an
 * accepted recommendation, a swap target, a skipped and an unreached block.
 */
function evidenceProbe() {
  return acceptance(
    '2026-11-02',
    [
      section('warmup', [block([rx({ session_function: 'prep', anchor_relationship: 'direct', sets: 2, load_type: 'none', load_value: null })])]),
      section('primary_lift', [block([rx({ load_recommendation: recommendation })])]),
      section('accessory', [
        block(
          [
            rx({ exercise_id: 'bicep-curls', equipment: 'dumbbells', session_function: 'accessory', anchor_relationship: 'complementary', sets: 2, target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_value: 12 }),
            rx({ exercise_id: 'goblet-squat', equipment: 'dumbbells', session_function: 'accessory', anchor_relationship: 'complementary', sets: 2, target_value: 10, load_value: 16 }),
          ],
          { structure_type: 'superset', rounds: 2 },
        ),
        block([rx({ exercise_id: 'goblet-squat', equipment: 'dumbbells', session_function: 'accessory', anchor_relationship: 'complementary', sets: 2, target_value: 10, load_value: 16 })]),
      ]),
      section('core', [
        block([rx({ exercise_id: 'plank', equipment: 'bodyweight', session_function: 'core', anchor_relationship: 'neutral', modality: 'time', sets: 2, target_value: 30, load_type: 'bodyweight', load_value: null })]),
        block([rx({ exercise_id: 'farmers-carry', equipment: 'dumbbells', session_function: 'core', anchor_relationship: 'neutral', modality: 'time', sets: 1, target_value: 40, load_value: 24 })]),
      ]),
      section('conditioning', [
        block([burpees(), conditioningRx({ exercise_id: 'goblet-squat', equipment: 'dumbbells', target_value: 12, load_type: 'none', load_value: null, load_range: range })], {
          structure_type: 'circuit',
          rounds: 3,
        }),
        block([burpees({ target_value: 20 }), conditioningRx({ exercise_id: 'goblet-squat', equipment: 'dumbbells', target_value: 15, load_value: 16 })], {
          structure_type: 'for_time',
          timer_type: 'count_up',
          timer_seconds: 600,
        }),
        block([burpees({ target_value: 5 })], { structure_type: 'amrap', timer_type: 'countdown', timer_seconds: 480 }),
        block([conditioningRx({ exercise_id: 'goblet-squat', equipment: 'dumbbells', target_value: 8, load_value: 16 })], {
          structure_type: 'emom',
          timer_type: 'per_minute',
          timer_seconds: 300,
        }),
        block([burpees({ target_kind: 'sequence', target_value: null, target_sequence: [1, 2, 3, 4, 5] })], {
          structure_type: 'for_time',
          timer_type: 'count_up',
          timer_seconds: 600,
          rep_scheme: 'ladder_up',
          ladder_timing: { mode: 'for_time', rounds: 5, interval_seconds: null, cap_seconds: null },
        }),
        block([burpees()], { structure_type: 'for_time', timer_type: 'count_up', timer_seconds: 300 }),
        block([conditioningRx({ exercise_id: 'rowing-machine', equipment: 'rowing_machine', modality: 'distance', sets: 2, target_value: 500, distance_unit: 'm', load_type: 'none', load_value: null, is_interval_exercise: false })]),
      ]),
    ],
    {
      request_meaning: {
        version: 1,
        program: 'balanced',
        program_source: 'default',
        recovery: false,
        intensity_meaning: 'conditioning_demand',
        policy_version: 'balanced-policy.1',
      },
    },
  )
}

const primaryOf = (session: SessionEvidence) => session.blocks.filter((block) => block.role === 'primary_lift')[0]
const blocksIn = (session: SessionEvidence, role: Enums<'section_type'>): BlockEvidence[] =>
  session.blocks.filter((block) => block.role === role)
const first = (block: BlockEvidence): PrescriptionEvidence => block.prescriptions[0]

// ─────────────────────────────────────────────────────────────────────────────
// Offline: what the reader consumes, and what it never does
// ─────────────────────────────────────────────────────────────────────────────

describe('the reader consumes the delivered interfaces and adds no writer (offline)', () => {
  it('reads every column TASK-030’s field matrix names for the evidence tables, or says why not', () => {
    const tables = new Set(['exercise_set_logs', 'block_results', 'block_movement_results', 'workout_sessions', 'workout_exercises', 'rest_days'])
    const delivered = LOGGING_FIELDS.filter((field) => field.status !== 'proposed-migration' && tables.has(field.table))
    expect(delivered.map((field) => field.id).sort()).toEqual(Object.keys(EVIDENCE_SOURCES).sort())
    // The one refused column says so, and why.
    const refused = Object.entries(EVIDENCE_SOURCES).filter(([, path]) => path.startsWith('not read'))
    expect(refused.map(([id]) => id)).toEqual(['rest_days.note'])
  })

  it('is made of existing reads only: no writer, no draft, no queue, and the anchor read is unchanged', () => {
    const reader = read('src/data/v4-observation-reader.ts')
    const evidence = read('src/state/v4-observation-evidence.ts')
    for (const source of [reader, evidence]) {
      expect(source).not.toMatch(/\.(?:insert|update|delete)\(/)
      expect(source).not.toMatch(/localStorage|sessionStorage|clear\.(?:set-log-queue|workout-)/)
      expect(source).not.toMatch(/from '[^']*(?:set-logging-provider|ladder-recovery|workout-persistence|timed-results)'/)
    }
    // The one RPC it calls is the reconstruction History reads.
    expect([...reader.matchAll(/\.rpc\('([a-z_]+)'/g)].map((match) => match[1])).toEqual(['session_as_performed'])
    expect(reader).toMatch(/createHistoryClient\(config\)\.page\(/)
    expect(reader).toMatch(/readRestDays\(db, userId\)/)

    // `anchor_evidence` keeps the definition OVR-01a/EXE-06 gave it: the same
    // eleven columns, numeric RPE and no category. The reader fills its gaps
    // beside it, without a migration of its own.
    const migrations = readdirSync(join(REPO_ROOT, 'supabase/migrations')).filter((file) => file.endsWith('.sql')).sort()
    const definers = migrations.filter((file) => /create or replace function public\.anchor_evidence\(/.test(read(`supabase/migrations/${file}`)))
    expect(definers.at(-1)).toBe('20260921000014_swap_anchor_exclusion.sql')
    expect(read('src/data/database.types.ts')).toMatch(
      /anchor_evidence: \{\s*Args: \{\s*p_user_id: string\s*\}\s*Returns: \{ session_id: string; session_date: string; logged_at: string; exercise_id: string; equipment_used: string; set_number: number; actual_reps: number; prescribed_reps: number; weight: number; weight_unit: Database\['public'\]\['Enums'\]\['weight_unit'\]; rpe: number \}\[\]/,
    )
  })

  it('builds every backend probe session as a valid acceptance', () => {
    const probe = evidenceProbe()
    expect(probe.workout.sections.map((entry) => [entry.section_type, entry.blocks.length])).toEqual([
      ['warmup', 1],
      ['primary_lift', 1],
      ['accessory', 2],
      ['core', 2],
      ['conditioning', 7],
    ])
    expect(benchOnly('2026-11-04', { is_deload: true }).is_deload).toBe(true)
    expect(benchOnly('2026-11-05').workout.sections).toHaveLength(1)
  })

  it('refuses an unbounded window and an anonymous caller before sending anything', async () => {
    const sent: string[] = []
    const fetchSpy: typeof globalThis.fetch = (input) => {
      sent.push(String(input))
      return Promise.reject(new Error('nothing should be sent'))
    }
    const signedIn = createObservationReader({ auth: authFor('token', 'u'), supabase: { url: 'https://reader.test', anonKey: 'anon', fetch: fetchSpy } })
    for (const limit of [0, OBSERVATION_WINDOW_MAX + 1, 1.5]) {
      const refused = await signedIn.read('u', { limit })
      expect(isErr(refused) && refused.error.code).toBe(ErrorCode.VALIDATION_OUT_OF_RANGE)
    }
    const negative = await signedIn.read('u', { offset: -1 })
    expect(isErr(negative) && negative.error.code).toBe(ErrorCode.VALIDATION_OUT_OF_RANGE)

    const anonymous = createObservationReader({ auth: authFor(null, 'u'), supabase: { url: 'https://reader.test', anonKey: 'anon', fetch: fetchSpy } })
    const answer = await anonymous.read('u')
    expect(isErr(answer) && answer.error.code).toBe(ErrorCode.AUTH_UNAUTHENTICATED)
    expect(sent).toEqual([])
  })

  it('reads what the product’s writers confirmed on the migration-transcribed double, sending only reads', async () => {
    const owner = 'a0000001-0000-4000-8000-000000000000'
    const fixture = snapshotFixture({
      userId: owner,
      state: 'active',
      sections: [
        {
          title: 'Primary',
          sectionType: 'primary_lift',
          blocks: [{ exercises: [{ prescription: { exercise_id: 'bench-press', equipment_used: 'barbell', sets: 2, target_value: 5, load_type: 'absolute', load_value: 60 } }] }],
        },
        {
          title: 'Conditioning',
          sectionType: 'conditioning',
          blocks: [
            {
              structureType: 'amrap',
              timerType: 'countdown',
              timerSeconds: 480,
              exercises: [{ prescription: { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', sets: null, target_value: 10, load_type: 'absolute', load_value: 16 } }],
            },
          ],
        },
      ],
    })
    // The row as the table holds it: `is_deload` is NOT NULL on every session.
    const snapshot = { ...fixture, session: { ...fixture.session, is_deload: false } } as SessionSnapshot
    const double = createLoggingDouble({ snapshot })

    let reading = false
    const sent: string[] = []
    const fetchImpl: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      const path = url.pathname.replace(/^\/rest\/v1/, '')
      if (reading) sent.push(`${method} ${path}`)
      if (method === 'GET' && path === '/workout_sessions') {
        // HIST-01's page over the double's one session, narrowed to its owner as RLS would.
        const ownerFilter = (url.searchParams.get('user_id') ?? '').replace(/^eq\./, '')
        const rows = ownerFilter === double.session().user_id ? [double.session()] : []
        return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return double.fetch(input, init)
    }
    const config = { url: LOGGING_DOUBLE_URL, anonKey: LOGGING_DOUBLE_ANON_KEY, fetch: fetchImpl }
    const auth = authFor(LOGGING_DOUBLE_TOKEN, owner)
    const workout = createWorkoutClients({ auth, supabase: config })
    const reader = createObservationReader({ auth, supabase: config })

    const bench = snapshot.sections[0].blocks[0].exercises[0].exercise
    const amrap = snapshot.sections[1].blocks[0]
    const goblet = amrap.exercises[0].exercise

    const opening = insertMutation(bench.id, 1, { actual_reps: 5, weight: 60, effort: 'about_right' })
    expect((await workout.setLogs.mutate(opening)).ok).toBe(true)
    const replay = await workout.setLogs.mutate(opening)
    expect(replay.ok && replay.value.outcome).toBe('replayed')
    const second = insertMutation(bench.id, 2, { actual_reps: 5, weight: 60, effort: 'about_right' })
    expect((await workout.setLogs.mutate(second)).ok).toBe(true)
    const correction = followUp(second, 'correct', { actual_reps: 4, weight: 62.5, effort: 'too_hard' })
    expect((await workout.setLogs.mutate(correction)).ok).toBe(true)
    const extra = insertMutation(bench.id, 3, { actual_reps: 3, weight: 60 })
    expect((await workout.setLogs.mutate(extra)).ok).toBe(true)
    expect((await workout.setLogs.mutate(followUp(extra, 'clear'))).ok).toBe(true)

    expect((await workout.blockResults.record({ blockId: amrap.block.id, outcome: { elapsedSeconds: 480, roundsCompleted: 0, effort: 'too_hard' } })).ok).toBe(true)
    const movement = { workoutExerciseId: goblet.id, row: { id: randomUUID(), workout_exercise_id: goblet.id, round_number: 1, actual_reps: 4, weight: 16, weight_unit: 'kg' as const } }
    expect((await workout.blockResults.recordMovements([movement])).ok).toBe(true)
    expect((await workout.blockResults.recordMovements([movement])).ok).toBe(true)

    // Not final yet: an active session can still be corrected.
    reading = true
    const active = await reader.read(owner)
    expect(active.ok && active.value.sessions).toEqual([])
    expect(active.ok && active.value.window.sessionsRead).toBe(1)
    // Its reconstruction is not even requested.
    expect(sent).toEqual(['GET /workout_sessions', 'GET /rest_days'])
    reading = false

    // complete_session stamps the completion; the double takes it as a row patch.
    const completed = await double.fetch(`${LOGGING_DOUBLE_URL}/rest/v1/workout_sessions?id=eq.${snapshot.session.id}`, {
      method: 'PATCH',
      headers: { apikey: LOGGING_DOUBLE_ANON_KEY, Authorization: `Bearer ${LOGGING_DOUBLE_TOKEN}` },
      body: JSON.stringify({ completed_at: '2026-09-24T10:00:00+00:00' }),
    })
    expect(completed.status).toBe(200)

    sent.length = 0
    reading = true
    const answer = await reader.read(owner)
    reading = false
    expect(sent).toEqual(['GET /workout_sessions', 'POST /rpc/session_as_performed', 'GET /rest_days'])
    if (!answer.ok) throw new Error(JSON.stringify(answer.error))

    const [session] = answer.value.sessions
    const sets = first(primaryOf(session)).sets
    expect(sets.map((set) => [set.id, set.setNumber, set.reps, set.load?.value, set.effort, set.revision, set.corrected])).toEqual([
      [opening.observation_id, 1, 5, 60, 'about_right', 1, false],
      [second.observation_id, 2, 4, 62.5, 'too_hard', 2, true],
    ])
    expect(sets[1].mutationId).toBe(correction.mutation_id)
    expect(sets.every((set) => set.evidence.comparableLoad)).toBe(true)

    const amrapEvidence = blocksIn(session, 'conditioning')[0]
    expect(amrapEvidence.result).toMatchObject({ context: 'amrap', roundsCompleted: 0, effort: 'too_hard', perceivedEffort: null })
    expect(amrapEvidence.prescriptions[0].movementResult).toMatchObject({ round: 1, reps: 4, load: { value: 16, unit: 'kg' }, evidence: { comparableLoad: false } })
    expect(double.movementResults()).toHaveLength(1)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Against the disposable backend
// ─────────────────────────────────────────────────────────────────────────────

describe.skipIf(!env.hasBackend)('confirmed observation evidence on the disposable backend (TASK-008)', () => {
  type Admin = ReturnType<typeof createAdminClient>
  type Response = Awaited<ReturnType<Admin['selectAs']>>

  const namespace = `v4t008-${randomUUID().slice(0, 8)}`
  const email = (slot: 'a' | 'b') => emailForSlot(slot, namespace)

  let admin: Admin
  let users: Record<'a' | 'b', string>
  let tokens: Record<'a' | 'b', string>
  let workout: Record<'a' | 'b', WorkoutClients>
  let reader: Record<'a' | 'b', ObservationReader>
  let supabase: { url: string; anonKey: string }

  /** What A wrote, for the assertions to compare against. */
  const seeded = {
    s1: '',
    deload: '',
    abandoned: '',
    b: '',
    bench: { first: null as SetObservationMutation | null, corrected: null as SetObservationMutation | null, correction: null as SetObservationMutation | null, missingEffort: null as SetObservationMutation | null, zero: null as SetObservationMutation | null, cleared: null as SetObservationMutation | null },
    curlUnmeasured: null as SetObservationMutation | null,
  }

  /** A denial is a 401/403, or a 200/204 that touched nothing. Never a row. */
  const expectDenied = (response: Response, what: string) => {
    if (response.status === 200 || response.status === 201) {
      expect(response.body, what).toEqual([])
    } else if (response.status !== 204) {
      expect([401, 403, 404], `${what} (status ${response.status})`).toContain(response.status)
    }
  }

  const must = <T,>(result: Result<T>, what: string): T => {
    if (!result.ok) throw new Error(`${what} failed: ${JSON.stringify(result.error)}`)
    return result.value
  }

  beforeAll(async () => {
    const { url, anonKey, serviceRoleKey } = env
    if (url === null || anonKey === null || serviceRoleKey === null) throw new Error(env.missingReason)
    // The test's own raw reads (`selectAs`, `rpcAs('session_as_performed')` and
    // the read-only `anchor_evidence`) retry a cancelled statement, a gateway
    // error or a dropped connection as the product's reads do
    // (`src/data/read-retry.ts`); writes still go out once.
    admin = createAdminClient({ url, anonKey, serviceRoleKey, fetch: retryingAdminFetch(['anchor_evidence']) })
    supabase = { url, anonKey }

    for (const slot of ['a', 'b'] as const) expect(isHarnessEmail(email(slot))).toBe(true)
    const a = await admin.ensureConfirmedUser(email('a'))
    const b = await admin.ensureConfirmedUser(email('b'))
    users = { a: a.id, b: b.id }
    tokens = {
      a: (await admin.mintSession(email('a'))).accessToken,
      b: (await admin.mintSession(email('b'))).accessToken,
    }
    workout = {
      a: createWorkoutClients({ auth: authFor(tokens.a, users.a), supabase }),
      b: createWorkoutClients({ auth: authFor(tokens.b, users.b), supabase }),
    }
    reader = {
      a: createObservationReader({ auth: authFor(tokens.a, users.a), supabase }),
      b: createObservationReader({ auth: authFor(tokens.b, users.b), supabase }),
    }
  }, TIMEOUT)

  afterAll(async () => {
    if (admin === undefined) return
    for (const slot of ['a', 'b'] as const) {
      const user = await admin.findUserByEmail(email(slot))
      if (user !== null) await admin.deleteUser(user.id)
    }
  }, TIMEOUT)

  it('records A’s sessions and B’s through the product’s own writers', async () => {
    const w = workout.a
    const log = async (mutation: SetObservationMutation) => {
      const ack = must(await w.setLogs.mutate(mutation), `set ${mutation.operation} ${mutation.set_number}`)
      return { mutation, ack }
    }

    // ── S1: the full spread, completed ──────────────────────────────────────
    const s1 = must(
      await w.sessions.accept(
        users.a,
        evidenceProbe(),
      ),
      'accept S1',
    )
    seeded.s1 = s1.session.id
    must(await w.sessions.start(s1.session.id), 'start S1')
    const at = (s: number, b: number, e = 0) => s1.sections[s].blocks[b].exercises[e].exercise
    const blockAt = (s: number, b: number) => s1.sections[s].blocks[b].block

    // Warm-up: a rehearsal set and a set in the preparation section.
    await log(insertMutation(at(0, 0).id, 1, { actual_reps: 5, weight: 20 }, { warmup: true }))
    await log(insertMutation(at(0, 0).id, 2, { actual_reps: 5, weight: 40 }))

    // The anchor: an older queued entry with numeric RPE, replayed; a corrected
    // set, its correction replayed; missing Effort; a zero; a cleared extra set.
    const bench = at(1, 0).id
    seeded.bench.first = insertMutation(bench, 1, { actual_reps: 5, weight: 60, effort: 'about_right' }, { rpe: 8 })
    await log(seeded.bench.first)
    expect((await log(seeded.bench.first)).ack.outcome).toBe('replayed')
    seeded.bench.corrected = insertMutation(bench, 2, { actual_reps: 5, weight: 60, effort: 'about_right' })
    await log(seeded.bench.corrected)
    seeded.bench.correction = followUp(seeded.bench.corrected, 'correct', { actual_reps: 4, weight: 62.5, effort: 'too_hard' })
    await log(seeded.bench.correction)
    expect((await log(seeded.bench.correction)).ack.outcome).toBe('replayed')
    seeded.bench.missingEffort = insertMutation(bench, 3, { actual_reps: 5, weight: 60 })
    await log(seeded.bench.missingEffort)
    seeded.bench.zero = insertMutation(bench, 4, { actual_reps: 0, weight: 60, effort: 'too_hard' })
    await log(seeded.bench.zero)
    seeded.bench.cleared = insertMutation(bench, 5, { actual_reps: 3, weight: 60 })
    await log(seeded.bench.cleared)
    await log(followUp(seeded.bench.cleared, 'clear'))
    must(await w.exercises.saveNotes(bench, 'Felt heavy, maybe 70 next time'), 'movement note')

    // Superset: round 1 both performed; round 2 the curl performed unmeasured, the squat omitted.
    await log(insertMutation(at(2, 0, 0).id, 1, { actual_reps: 10, weight: 12, effort: 'too_easy' }))
    seeded.curlUnmeasured = insertMutation(at(2, 0, 0).id, 2, {})
    await log(seeded.curlUnmeasured)
    await log(insertMutation(at(2, 0, 1).id, 1, { actual_reps: 10, weight: 16, effort: 'about_right' }))

    // A set, then a swap: the outgoing prescription keeps it; the substitute gets the next.
    const outgoing = at(2, 1)
    await log(insertMutation(outgoing.id, 1, { actual_reps: 10, weight: 16 }))
    const replacement = prescriptionFor(outgoing, { exerciseId: 'goblet-squat', equipment: 'kettlebells' }, 'accessory')
    expect(replacement).not.toBeNull()
    const swapped = must(await w.sessions.swap(outgoing.id, replacement!), 'swap')
    await log(insertMutation(swapped.exercise.id, 1, { actual_reps: 9, weight: 16 }))

    // Core: the plank is skipped (the data model's own status); the carry is timed.
    const skipped = await admin.updateAs('workout_exercises', { id: `eq.${at(3, 0).id}` }, { execution_status: 'skipped' }, tokens.a)
    expect(skipped.status, JSON.stringify(skipped.body)).toBe(200)
    expect(skipped.body).toHaveLength(1)
    await log(insertMutation(at(3, 1).id, 1, { actual_duration_seconds: 40, weight: 24 }))

    // Conditioning.
    await log(insertMutation(at(4, 0, 0).id, 1, { actual_reps: 10 }))
    await log(insertMutation(at(4, 0, 0).id, 2, { actual_reps: 8 }))
    await log(insertMutation(at(4, 0, 1).id, 1, { actual_reps: 12, weight: 14 }))
    must(await w.blockResults.record({ blockId: blockAt(4, 0).id, outcome: { roundsCompleted: 2, elapsedSeconds: 300 }, perceivedEffort: null }), 'circuit result')

    const forTime = { blockId: blockAt(4, 1).id, outcome: { elapsedSeconds: 420, completedUnderCap: false, effort: 'too_hard' as const }, perceivedEffort: null }
    must(await w.blockResults.record(forTime), 'for time result')
    // A retried insert is refused as already recorded — never a second row.
    const retried = await w.blockResults.record(forTime)
    expect(isErr(retried) && retried.error.code).toBe(ErrorCode.PERSISTENCE_CONFLICT)
    const forTimeMovements = [
      { workoutExerciseId: at(4, 1, 0).id, row: { id: randomUUID(), workout_exercise_id: at(4, 1, 0).id, round_number: 1, actual_reps: 12, weight_unit: 'kg' as const } },
      { workoutExerciseId: at(4, 1, 1).id, row: { id: randomUUID(), workout_exercise_id: at(4, 1, 1).id, weight: 16, weight_unit: 'kg' as const } },
    ]
    must(await w.blockResults.recordMovements(forTimeMovements), 'for time movements')
    must(await w.blockResults.recordMovements(forTimeMovements), 'for time movements, retried')

    must(await w.blockResults.record({ blockId: blockAt(4, 2).id, outcome: { elapsedSeconds: 480, roundsCompleted: 0 }, perceivedEffort: null }), 'amrap result')
    must(
      await w.blockResults.recordMovements([{ workoutExerciseId: at(4, 2).id, row: { id: randomUUID(), workout_exercise_id: at(4, 2).id, round_number: 1, actual_reps: 3, weight_unit: 'kg' } }]),
      'amrap movements',
    )
    must(await w.blockResults.record({ blockId: blockAt(4, 3).id, outcome: { notes: 'Missed minute four', effort: 'about_right' }, perceivedEffort: null }), 'emom result')
    must(
      await w.blockResults.recordMovements([{ workoutExerciseId: at(4, 3).id, row: { id: randomUUID(), workout_exercise_id: at(4, 3).id, weight: 16, weight_unit: 'kg' } }]),
      'emom movements',
    )
    must(await w.blockResults.record({ blockId: blockAt(4, 4).id, outcome: { highestRung: 3, elapsedSeconds: 600, completedUnderCap: false }, perceivedEffort: null }), 'ladder result')
    must(
      await w.blockResults.recordMovements([{ workoutExerciseId: at(4, 4).id, row: { id: randomUUID(), workout_exercise_id: at(4, 4).id, round_number: 4, actual_reps: 2, weight_unit: 'kg' } }]),
      'ladder movements',
    )
    // Block 5 (a For Time) is never reached: the session finishes before it.
    await log(insertMutation(at(4, 6).id, 1, { actual_distance: 480, actual_distance_unit: 'm' }))

    must(await w.sessions.complete(s1.session.id, 52), 'complete S1')
    must(
      await createSummaryClient({ auth: authFor(tokens.a, users.a), supabase, timeZone: 'UTC' }).saveDebrief(s1.session.id, { mood: 4, session_notes: 'Good day' }),
      'debrief',
    )
    must(await createRestDayClient({ auth: authFor(tokens.a, users.a), supabase }).mark({ day: '2026-11-01', reason: 'injury', note: null }), 'rest day')

    // ── S2: a deload, completed ─────────────────────────────────────────────
    const deload = must(await w.sessions.accept(users.a, benchOnly('2026-11-04', { is_deload: true })), 'accept deload')
    seeded.deload = deload.session.id
    must(await w.sessions.start(deload.session.id), 'start deload')
    await log(insertMutation(deload.sections[0].blocks[0].exercises[0].exercise.id, 1, { actual_reps: 5, weight: 50 }))
    must(await w.sessions.complete(deload.session.id), 'complete deload')

    // ── S3: abandoned — not a final, confirmed session ───────────────────────
    const abandoned = must(await w.sessions.accept(users.a, benchOnly('2026-11-05')), 'accept abandoned')
    seeded.abandoned = abandoned.session.id
    must(await w.sessions.start(abandoned.session.id), 'start abandoned')
    await log(insertMutation(abandoned.sections[0].blocks[0].exercises[0].exercise.id, 1, { actual_reps: 5, weight: 70 }))
    must(await w.sessions.abandon(abandoned.session.id), 'abandon')

    // ── B: one completed session of B's own ─────────────────────────────────
    const theirs = must(await workout.b.sessions.accept(users.b, benchOnly('2026-11-03')), 'accept B')
    seeded.b = theirs.session.id
    must(await workout.b.sessions.start(theirs.session.id), 'start B')
    must(await workout.b.setLogs.mutate(insertMutation(theirs.sections[0].blocks[0].exercises[0].exercise.id, 1, { actual_reps: 5, weight: 100 })), 'B set')
    must(await workout.b.sessions.complete(theirs.session.id), 'complete B')
  }, SEEDING_TIMEOUT)

  const readA = async (): Promise<ObservationEvidence> => must(await reader.a.read(users.a), 'read A')
  const s1Of = (evidence: ObservationEvidence) => {
    const session = evidence.sessions.find((candidate) => candidate.id === seeded.s1)
    if (session === undefined) throw new Error('S1 is missing from the evidence')
    return session
  }

  it('AC-V4-010-01: returns A’s final confirmed revisions with their immutable prescription context', async () => {
    const evidence = await readA()
    // Completed sessions only, newest first: the deload, then S1. The abandoned one is not final.
    expect(evidence.sessions.map((session) => session.date)).toEqual(['2026-11-04', '2026-11-02'])
    expect(evidence.window).toMatchObject({ offset: 0, sessionsRead: 3, hasMore: false })

    const s1 = s1Of(evidence)
    expect(s1).toMatchObject({ date: '2026-11-02', deload: false, recovery: false, actualDurationMins: 52, request: { kind: 'v4' } })
    const bench = first(primaryOf(s1))
    expect(bench).toMatchObject({
      exerciseId: 'bench-press',
      equipment: 'barbell',
      role: 'primary_lift',
      modality: 'reps',
      target: { kind: 'fixed', value: 5, sets: 3, perSide: false },
      load: { kind: 'scalar', loadType: 'absolute', value: 60 },
      accepted: { kind: 'recommendation', recommendation, target: 60 },
      revisionStatus: 'active',
      lineage: 'prescribed',
    })
    expect(primaryOf(s1).format).toMatchObject({ family: 'standard', structure: 'standard' })
    expect(bench.coverage).toEqual({
      prescribedSets: 3,
      workingSetNumbers: [1, 2, 3, 4],
      warmupSetNumbers: [],
      extraSetNumbers: [4],
      unmeasuredSetNumbers: [],
      absentSetNumbers: [],
      status: 'complete',
    })
    const { first: firstSet, corrected, correction, missingEffort, zero } = seeded.bench
    expect(bench.sets.map((set) => [set.id, set.setNumber, set.reps, set.load, set.effort, set.rpe, set.revision])).toEqual([
      [firstSet!.observation_id, 1, 5, { value: 60, unit: 'kg' }, 'about_right', 8, 1],
      [corrected!.observation_id, 2, 4, { value: 62.5, unit: 'kg' }, 'too_hard', null, 2],
      [missingEffort!.observation_id, 3, 5, { value: 60, unit: 'kg' }, null, null, 1],
      [zero!.observation_id, 4, 0, { value: 60, unit: 'kg' }, 'too_hard', null, 1],
    ])
    expect(bench.sets[1]).toMatchObject({ corrected: true, mutationId: correction!.mutation_id })

    // Units and range context: the range stays guidance; the actual is the one logged value.
    const circuitGoblet = blocksIn(s1, 'conditioning')[0].prescriptions[1]
    expect(circuitGoblet.load).toEqual({ kind: 'range', range })
    expect(circuitGoblet.sets[0].load).toEqual({ value: 14, unit: 'kg' })
    const row = first(blocksIn(s1, 'conditioning')[6])
    expect(row.sets[0]).toMatchObject({ context: 'distance-movement', distance: { value: 480, unit: 'm' }, load: null })

    // The swapped-out prescription keeps the set performed against it.
    const [outgoing, incoming] = blocksIn(s1, 'accessory')[1].prescriptions
    expect(outgoing).toMatchObject({ revisionStatus: 'superseded', lineage: 'replaced', equipment: 'dumbbells' })
    expect(outgoing.sets.map((set) => [set.reps, set.evidence.exclusions])).toEqual([[10, ['superseded_prescription']]])
    expect(incoming).toMatchObject({ revisionStatus: 'active', lineage: 'substituted', equipment: 'kettlebells' })
    expect(incoming.sets.map((set) => set.reps)).toEqual([9])
  }, TIMEOUT)

  it('AC-V4-010-02: keeps the 16 logging contexts distinct', async () => {
    const evidence = await readA()
    const s1 = s1Of(evidence)
    const contexts = new Set(setEvidence({ ...evidence, sessions: [s1] }).map(({ set }) => set.context))
    expect(contexts).toEqual(new Set(['other-lift', 'anchor', 'extra-set', 'superset', 'timed-movement', 'circuit-movement', 'distance-movement']))
    expect(blocksIn(s1, 'conditioning').map((block) => block.result?.context ?? null)).toEqual(['circuit-round', 'for_time', 'amrap', 'emom', 'ladder', null, null])
    expect(first(primaryOf(s1)).note).toEqual({ context: 'movement-note', text: 'Felt heavy, maybe 70 next time' })
    expect(s1.feedback).toEqual({ context: 'workout-feedback', mood: 4, notes: 'Good day' })
    expect(evidence.restDays).toEqual([{ context: 'rest-day', day: '2026-11-01', reason: 'injury' }])

    // Rehearsal and warm-up sets are not working-capacity evidence.
    expect(first(blocksIn(s1, 'warmup')[0]).sets.map((set) => set.evidence)).toEqual([
      { class: 'rehearsal', workingCapacity: false, comparableLoad: false, exclusions: ['warmup_set', 'preparation_section'] },
      { class: 'rehearsal', workingCapacity: false, comparableLoad: false, exclusions: ['preparation_section'] },
    ])

    // Nothing performed as a circuit, EMOM, AMRAP, For Time or ladder is comparable lifting-load evidence.
    for (const block of blocksIn(s1, 'conditioning')) {
      for (const prescription of block.prescriptions) {
        for (const set of prescription.sets) expect(set.evidence.comparableLoad).toBe(false)
        if (prescription.movementResult !== null) expect(prescription.movementResult.evidence).toMatchObject({ workingCapacity: false, comparableLoad: false })
      }
    }

    // A circuit's set ordinal is not a round; a superset's set number is; a timed round is the recorded one.
    expect(first(blocksIn(s1, 'conditioning')[0]).sets.map((set) => [set.setNumber, set.round])).toEqual([[1, null], [2, null]])
    expect(blocksIn(s1, 'accessory')[0].prescriptions.map((p) => p.sets.map((set) => set.round))).toEqual([[1, 2], [1]])
    expect(first(blocksIn(s1, 'conditioning')[4]).movementResult).toMatchObject({ context: 'ladder', round: 4, reps: 2 })

    // No timer, rest, prescription or schedule fills a missing actual.
    expect(blocksIn(s1, 'accessory')[0].prescriptions[0].sets[1]).toMatchObject({ reps: null, load: null, measured: false })
    expect(blocksIn(s1, 'conditioning')[1].prescriptions[1].movementResult).toMatchObject({ round: null, reps: null, load: { value: 16, unit: 'kg' } })
    expect(blocksIn(s1, 'conditioning')[3].time).toEqual({ scheduledSeconds: 300, performedSeconds: null, basis: 'schedule_assumed' })
    expect(first(blocksIn(s1, 'conditioning')[5])).toMatchObject({ sets: [], movementResult: null })
  }, TIMEOUT)

  it('AC-V4-010-03: null, zero, unmeasured and absent stay distinct; Effort stays a category; revisions count once', async () => {
    const evidence = await readA()
    const s1 = s1Of(evidence)
    const bench = first(primaryOf(s1))
    expect(bench.sets[3]).toMatchObject({ reps: 0, measured: true })
    expect(bench.sets[2]).toMatchObject({ effort: null, reps: 5, load: { value: 60, unit: 'kg' } })
    expect(bench.sets[2].evidence).toEqual({ class: 'working', workingCapacity: true, comparableLoad: true, exclusions: [] })

    const [curls, squat] = blocksIn(s1, 'accessory')[0].prescriptions
    expect(curls.sets[1]).toMatchObject({ id: seeded.curlUnmeasured!.observation_id, measured: false, effort: null })
    expect(curls.coverage).toMatchObject({ unmeasuredSetNumbers: [2], absentSetNumbers: [], status: 'complete' })
    expect(squat.coverage).toMatchObject({ workingSetNumbers: [1], absentSetNumbers: [2], status: 'partial' })
    expect(blocksIn(s1, 'conditioning')[2].result).toMatchObject({ roundsCompleted: 0, partialRoundReps: null })

    // Numeric RPE preserved where it was sent; a category never becomes one.
    expect(bench.sets.map((set) => set.rpe)).toEqual([8, null, null, null])
    expect(blocksIn(s1, 'conditioning')[1].result).toMatchObject({ effort: 'too_hard', perceivedEffort: null })

    // The cleared set is gone; replays and the retried result added nothing.
    const ids = setEvidence(evidence).map(({ set }) => set.id)
    expect(ids).not.toContain(seeded.bench.cleared!.observation_id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(bench.sets.map((set) => set.setNumber)).toEqual([1, 2, 3, 4])
    const forTime = blocksIn(s1, 'conditioning')[1]
    expect(forTime.prescriptions.filter((p) => p.movementResult !== null)).toHaveLength(2)

    // The evidence identity is stable across reads and moves only with a revision.
    const again = await readA()
    expect(canonicalEvidence(evidenceIdentities(setEvidence(again)))).toBe(canonicalEvidence(evidenceIdentities(setEvidence(evidence))))
  }, TIMEOUT)

  it('AC-V4-010-04: skipped, partial and earlier-finished work is not performed scheduled time', async () => {
    const s1 = s1Of(await readA())
    const [skippedPlank, carry] = blocksIn(s1, 'core')
    expect(skippedPlank).toMatchObject({ performance: 'skipped', time: { performedSeconds: null, basis: 'not_performed' } })
    expect(first(skippedPlank).coverage).toMatchObject({ status: 'skipped', absentSetNumbers: [1, 2] })
    expect(first(carry).sets[0]).toMatchObject({ context: 'timed-movement', seconds: 40, load: { value: 24, unit: 'kg' } })

    const [circuit, forTime, amrap, emom, ladder, unreached] = blocksIn(s1, 'conditioning')
    expect(circuit.time).toEqual({ scheduledSeconds: null, performedSeconds: 300, basis: 'measured' })
    expect(forTime.time).toEqual({ scheduledSeconds: 600, performedSeconds: 420, basis: 'measured' })
    expect(forTime.result).toMatchObject({ completedUnderCap: false })
    expect(amrap.time).toEqual({ scheduledSeconds: 480, performedSeconds: 480, basis: 'measured' })
    expect(emom.time.performedSeconds).toBeNull()
    expect(ladder.time).toEqual({ scheduledSeconds: 600, performedSeconds: 600, basis: 'measured' })
    expect(unreached).toMatchObject({ performance: 'not_recorded', time: { scheduledSeconds: 300, performedSeconds: null, basis: 'not_performed' } })
    expect(s1.time).toMatchObject({ scheduledSeconds: 600 + 480 + 300 + 600 + 300, measuredSeconds: 300 + 420 + 480 + 600, notPerformedBlocks: 2 })
  }, TIMEOUT)

  it('keeps the deload outside capacity evidence and the abandoned session out entirely', async () => {
    const evidence = await readA()
    const deload = evidence.sessions.find((session) => session.id === seeded.deload)
    expect(deload).toMatchObject({ deload: true })
    expect(first(primaryOf(deload!)).sets[0].evidence).toMatchObject({ workingCapacity: false, exclusions: ['deload_session'] })
    expect(evidence.sessions.map((session) => session.id)).not.toContain(seeded.abandoned)
  }, TIMEOUT)

  it('isolates each user under RLS: B reads none of A’s evidence, and A’s is unchanged', async () => {
    const before = canonicalEvidence(evidenceIdentities(setEvidence(await readA())))

    // B asking for A's evidence reads nothing at all.
    const intruded = must(await reader.b.read(users.a), 'B reads A')
    expect(intruded.sessions).toEqual([])
    expect(intruded.restDays).toEqual([])
    expect(intruded.window.sessionsRead).toBe(0)

    // B's own evidence is B's session alone.
    const own = must(await reader.b.read(users.b), 'B reads B')
    expect(own.sessions.map((session) => session.id)).toEqual([seeded.b])
    const aIds = new Set(setEvidence(await readA()).map(({ set }) => set.id))
    expect(setEvidence(own).some(({ set }) => aIds.has(set.id))).toBe(false)

    // The reads underneath refuse B too.
    const reconstruction = await admin.rpcAs('session_as_performed', { p_session_id: seeded.s1 }, tokens.b)
    expect(reconstruction.status).toBe(200)
    expect(reconstruction.body).toBeNull()
    expectDenied(await admin.selectAs('exercise_set_logs', { id: `eq.${seeded.bench.first!.observation_id}` }, tokens.b), 'B read A’s set')
    expectDenied(await admin.selectAs('workout_sessions', { user_id: `eq.${users.a}` }, tokens.b), 'B listed A’s sessions')
    expectDenied(await admin.selectAs('rest_days', { user_id: `eq.${users.a}` }, tokens.b), 'B read A’s rest day')

    // Anon cannot call the reconstruction at all, and the reader refuses without a session.
    const anon = await admin.rpcAs('session_as_performed', { p_session_id: seeded.s1 }, env.anonKey as string)
    expect(anon.ok && anon.body !== null).toBe(false)
    const anonymous = await createObservationReader({ auth: authFor(null, users.a), supabase }).read(users.a)
    expect(isErr(anonymous) && anonymous.error.code).toBe(ErrorCode.AUTH_UNAUTHENTICATED)

    expect(canonicalEvidence(evidenceIdentities(setEvidence(await readA())))).toBe(before)
  }, TIMEOUT)

  it('fills the anchor read’s gaps without changing it: anchor rows carry no category, and comparable load is a subset', async () => {
    const response = await admin.rpcAs('anchor_evidence', { p_user_id: users.a }, tokens.a)
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    const rows = anchorEvidenceSchema.parse(response.body)
    for (const raw of response.body as Record<string, unknown>[]) {
      expect(Object.keys(raw).sort()).toEqual(
        ['actual_reps', 'equipment_used', 'exercise_id', 'logged_at', 'prescribed_reps', 'rpe', 'session_date', 'session_id', 'set_number', 'weight', 'weight_unit'].sort(),
      )
    }
    // One set per (session, movement, equipment, set number, logged instant): a
    // movement can appear in two blocks of one session at the same set number.
    const key = (sessionId: string, exerciseId: string, equipment: string, setNumber: number, loggedAt: string) =>
      `${sessionId}|${exerciseId}|${equipment}|${setNumber}|${Date.parse(loggedAt)}`
    const anchorKeys = new Map(rows.map((row) => [key(row.session_id, row.exercise_id, row.equipment_used, row.set_number, row.logged_at), row]))

    const comparable = setEvidence(await readA()).filter(({ set }) => set.evidence.comparableLoad)
    expect(comparable.length).toBeGreaterThan(0)
    for (const { session, prescription, set } of comparable) {
      const row = anchorKeys.get(key(session.id, prescription.exerciseId, prescription.equipment, set.setNumber, set.loggedAt))
      expect(row, `anchor_evidence lacks ${prescription.exerciseId} set ${set.setNumber}`).toBeDefined()
      // Same final revision, and the category never became a number.
      expect(row).toMatchObject({ actual_reps: set.reps, weight: set.load?.value ?? null, rpe: set.rpe })
    }
    // The circuit's loaded set is anchor evidence by the old rule, and not comparable load here.
    const s1 = s1Of(await readA())
    const circuitGoblet = blocksIn(s1, 'conditioning')[0].prescriptions[1]
    expect(anchorKeys.has(key(s1.id, 'goblet-squat', 'dumbbells', 1, circuitGoblet.sets[0].loggedAt))).toBe(true)
    expect(circuitGoblet.sets[0].evidence.exclusions).toContain('conditioning_format')
  }, TIMEOUT)
})
