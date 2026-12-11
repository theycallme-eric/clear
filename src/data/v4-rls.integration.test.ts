/**
 * Workout v4 TASK-002 (AC-V4-002-03, with AC-V4-002-01/02 against a real
 * database) — the V4 additive schema on the disposable test backend.
 *
 * Runs for real whenever `scripts/e2e/env.mjs` finds the disposable backend
 * (the controller's `.env.runner.local` during verification, or a developer's
 * own test configuration) and skips otherwise, saying why. A skipped run is
 * not proof. With a backend present, a missing migration is a failure that
 * names the migration, never a skip.
 *
 * What it proves, through the same PostgREST surface the app uses:
 *
 *   * `training_contexts` (the one new user-derived table) is user-scoped under
 *     RLS: its owner reads and writes their own record; another user reads
 *     none of it and cannot insert, update or delete it; anon reads nothing.
 *     Every refused write is checked at the row with the service role.
 *   * `persist_session` stores the V4 documents — request meaning, a guide-only
 *     Warm-up, a range and accepted-recommendation provenance — and the
 *     snapshot it answers reads back through the V4 readers; a legacy payload
 *     still stores NULL in every new column. Another user cannot read either.
 *   * `complete_setup` commits the place and the setup defaults with their
 *     provenance and leaves Experience unset (NULL, not fabricated).
 *
 * Its own namespace (`clear-e2e-v4t002-…@example.com`), so it never touches the
 * standing suite's users; it deletes both users afterwards, and an abandoned
 * run is removed by the harness's stale sweep.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { TABLE_DISPOSITIONS } from '../../scripts/e2e/dispositions.mjs'
import { createAdminClient } from '../../scripts/e2e/client.mjs'
import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import { emailForSlot, isHarnessEmail } from '../../scripts/e2e/namespace.mjs'
import { readSchema } from '../../scripts/gen-types/schema.mjs'
import {
  CONTRACT_VERSION,
  V4_CONTRACT_VERSION,
  V4_SETUP_DEFAULTS,
  profileSchema,
  sessionAcceptanceSchema,
  sessionSnapshotSchema,
  trainingContextRowSchema,
  type LoadRecommendation,
  type RequestMeaning,
  type SavedPreparationGuide,
} from '../state/schemas'
import {
  acceptedTargetOf,
  prescribedLoadTarget,
  requestMeaningOf,
  sectionPreparation,
  trainingContextReading,
} from '../state/v4-contracts'
import { retryingAdminFetch } from '../test/retrying-admin-fetch'

const MIGRATION = '20261203000031_v4_additive_contracts.sql'

/** The user-derived tables the V4 migration creates; each gets the matrix below. */
const V4_USER_TABLES = ['training_contexts'] as const

const env = readE2eEnv()
const TIMEOUT = 60_000

// ─────────────────────────────────────────────────────────────────────────────
// Offline: the matrix below covers what the migration actually creates
// ─────────────────────────────────────────────────────────────────────────────

describe('the V4 cross-user matrix covers the migration (offline)', () => {
  it('drives every user-derived table migration 31 creates, each disposed cross-user', () => {
    const created = readSchema()
      .tables.map((table) => table.name)
      .filter((name) => new RegExp(`create table if not exists public\\.${name}\\b`).test(migrationText()))
    expect(created).toEqual([...V4_USER_TABLES])
    for (const table of V4_USER_TABLES) {
      expect(TABLE_DISPOSITIONS.find((entry) => entry.table === table)).toMatchObject({ standing: 'cross-user', ownerColumn: 'user_id' })
    }
  })
})

function migrationText(): string {
  return readFileSync(resolve(import.meta.dirname, '../..', `supabase/migrations/${MIGRATION}`), 'utf8')
}

// ─────────────────────────────────────────────────────────────────────────────
// Against the disposable backend
// ─────────────────────────────────────────────────────────────────────────────

describe.skipIf(!env.hasBackend)('V4 schema on the disposable backend (TASK-002)', () => {
  type Client = ReturnType<typeof createAdminClient>
  type Response = Awaited<ReturnType<Client['selectAs']>>

  const namespace = `v4t002-${randomUUID().slice(0, 8)}`
  const email = (slot: 'a' | 'b') => emailForSlot(slot, namespace)

  let client: Client
  let users: Record<'a' | 'b', string>
  let tokens: Record<'a' | 'b', string>

  /** A denial is a 401/403, or a 200/204 that touched nothing. Never a row. */
  const expectDenied = (response: Response, what: string) => {
    if (response.status === 200 || response.status === 201) {
      expect(response.body, what).toEqual([])
    } else if (response.status !== 204) {
      expect([401, 403], `${what} (status ${response.status})`).toContain(response.status)
    }
  }

  const missingMigration = (what: string, response: Response) =>
    `${what}: the disposable backend answered ${response.status} — migration ${MIGRATION} is not applied there ` +
    `(${JSON.stringify(response.body)?.slice(0, 200)})`

  beforeAll(async () => {
    const { url, anonKey, serviceRoleKey } = env
    if (url === null || anonKey === null || serviceRoleKey === null) throw new Error(env.missingReason)
    // The test's own raw reads (`selectAs`, `selectAsService` and the read-only
    // `session_snapshot`) retry a cancelled statement, a gateway error or a
    // dropped connection as the product's reads do (`src/data/read-retry.ts`);
    // writes (`persist_session`, inserts, updates, deletes) still go out once.
    client = createAdminClient({ url, anonKey, serviceRoleKey, fetch: retryingAdminFetch(['session_snapshot']) })

    for (const slot of ['a', 'b'] as const) expect(isHarnessEmail(email(slot))).toBe(true)
    const a = await client.ensureConfirmedUser(email('a'))
    const b = await client.ensureConfirmedUser(email('b'))
    users = { a: a.id, b: b.id }
    tokens = {
      a: (await client.mintSession(email('a'))).accessToken,
      b: (await client.mintSession(email('b'))).accessToken,
    }
  }, TIMEOUT)

  afterAll(async () => {
    if (client === undefined) return
    for (const slot of ['a', 'b'] as const) {
      const user = await client.findUserByEmail(email(slot))
      if (user !== null) await client.deleteUser(user.id)
    }
  }, TIMEOUT)

  it('has migration 31 applied: the new table and every new column are readable by the service role', async () => {
    const table = await client.selectAsService('training_contexts', { limit: '1' })
    expect(table.ok, missingMigration('training_contexts', table)).toBe(true)
    for (const [name, columns] of [
      ['workout_sessions', 'request_meaning'],
      ['workout_sections', 'preparation_guide'],
      ['workout_exercises', 'load_range,load_recommendation'],
      ['profiles', 'program_defaults_version'],
    ] as const) {
      const response = await client.selectAsService(name, { select: columns, limit: '1' })
      expect(response.ok, missingMigration(`${name}.${columns}`, response)).toBe(true)
    }
  }, TIMEOUT)

  describe('training_contexts is user-scoped under RLS', () => {
    const contextKey = 'movement:bench-press:barbell:primary'
    let ownRowId: string

    /** B's rows exactly as the database holds them — past every policy. */
    const bRows = async () => {
      const response = await client.selectAsService('training_contexts', { user_id: `eq.${users.b}`, order: 'context_key' })
      expect(response.ok, 'privileged read').toBe(true)
      return response.body as Record<string, unknown>[]
    }

    it('lets its owner write and read their own record (the positive control)', async () => {
      const inserted = await client.insertAs(
        'training_contexts',
        {
          user_id: users.b,
          kind: 'movement',
          context_key: contextKey,
          exercise_id: 'bench-press',
          equipment_used: 'barbell',
          policy_version: 'advisory.1',
        },
        tokens.b,
      )
      expect(inserted.status, JSON.stringify(inserted.body)).toBe(201)
      ownRowId = (inserted.body as { id: string }[])[0].id

      const updated = await client.updateAs(
        'training_contexts',
        { id: `eq.${ownRowId}` },
        {
          status: 'ready',
          source_revision: 3,
          evidence_digest: 'ab'.repeat(32),
          processed_at: new Date().toISOString(),
          payload: {
            version: 1,
            role: 'primary',
            structure_type: 'standard',
            evidence: { first_date: '2026-11-01', last_date: '2026-11-28', session_count: 4, complete_attempt_count: 3, observation_count: 12 },
            reference: { load: { value: 130, unit: 'lb', per_hand: false }, reps: 5, date: '2026-11-28' },
            decision: null,
            conditioning_range: null,
          },
        },
        tokens.b,
      )
      expect(updated.status, JSON.stringify(updated.body)).toBe(200)
      expect(updated.body).toHaveLength(1)

      const read = await client.selectAs('training_contexts', { user_id: `eq.${users.b}` }, tokens.b)
      expect(read.status).toBe(200)
      expect(read.body).toHaveLength(1)
      const row = trainingContextRowSchema.parse((read.body as unknown[])[0])
      expect(trainingContextReading(row)).toMatchObject({ status: 'ready', usable: true })
    }, TIMEOUT)

    it('shows another user none of it', async () => {
      const byOwner = await client.selectAs('training_contexts', { user_id: `eq.${users.b}` }, tokens.a)
      expectDenied(byOwner, 'A read B’s records by owner')
      const byId = await client.selectAs('training_contexts', { id: `eq.${ownRowId}` }, tokens.a)
      expectDenied(byId, 'A read B’s record by id')
      const everything = await client.selectAs('training_contexts', {}, tokens.a)
      if (everything.status === 200) {
        expect((everything.body as { user_id: string }[]).every((row) => row.user_id === users.a)).toBe(true)
      }
    }, TIMEOUT)

    it('refuses another user’s update and delete, and the row is unchanged', async () => {
      const before = await bRows()
      expect(before).toHaveLength(1)

      expectDenied(
        await client.updateAs('training_contexts', { id: `eq.${ownRowId}` }, { status: 'invalidated', source_revision: 99 }, tokens.a),
        'A updated B’s record',
      )
      expect(await bRows(), 'B’s record changed despite the refusal').toEqual(before)

      expectDenied(await client.deleteAs('training_contexts', { id: `eq.${ownRowId}` }, tokens.a), 'A deleted B’s record')
      expect(await bRows(), 'B’s record is gone despite the refusal').toEqual(before)
    }, TIMEOUT)

    it('refuses a record forged for another user', async () => {
      const forged = await client.insertAs(
        'training_contexts',
        { user_id: users.b, kind: 'session_summary', context_key: 'forged-by-a', policy_version: 'forged' },
        tokens.a,
      )
      expect(forged.ok, 'A inserted a record owned by B').toBe(false)
      expect([401, 403]).toContain(forged.status)
      expect((await bRows()).map((row) => row.context_key)).toEqual([contextKey])

      // A's own record is A's to write, and stays invisible to B.
      const own = await client.insertAs(
        'training_contexts',
        { user_id: users.a, kind: 'session_summary', context_key: 'summary', policy_version: 'summary.1' },
        tokens.a,
      )
      expect(own.status, JSON.stringify(own.body)).toBe(201)
      expectDenied(await client.selectAs('training_contexts', { user_id: `eq.${users.a}` }, tokens.b), 'B read A’s record')
    }, TIMEOUT)

    it('shows anon nothing', async () => {
      const anon = await client.selectAs('training_contexts', { user_id: `eq.${users.b}` }, env.anonKey as string)
      expectDenied(anon, 'anon read B’s record')
    }, TIMEOUT)
  })

  describe('persist_session stores the V4 documents and a legacy payload unchanged', () => {
    const guide: SavedPreparationGuide = {
      version: 1,
      title: 'Warm-up',
      approx_duration_mins: 6,
      movements: [{ exercise_id: 'arm-circles', equipment: 'bodyweight' }],
      anchor_rehearsal: { exercise_id: 'bench-press', equipment: 'barbell' },
    }
    const recommendation: LoadRecommendation = {
      version: 1,
      decision: {
        rule_version: 'advisory.1',
        kind: 'hold',
        suggested: { value: 135, unit: 'lb', per_hand: false },
        evidence: { context_key: 'movement:bench-press:barbell:primary', source_revision: 3, digest: null },
      },
      accepted: { source: 'override', load: { value: 140, unit: 'lb', per_hand: false } },
    }
    const meaning: RequestMeaning = {
      version: 1,
      program: 'balanced',
      program_source: 'default',
      recovery: false,
      intensity_meaning: 'conditioning_demand',
      policy_version: 'balanced-policy.1',
    }
    const range = { version: 1, lower: 20, upper: 25, unit: 'lb', per_hand: true, source_version: 'range.1' } as const

    const common = {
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
      is_interval_exercise: false,
    } as const
    const plainBlock = { structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null, round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null } as const

    const base = {
      date: '2026-12-03',
      location_id: null,
      session_focus: 'upper_body',
      goal_preset: 'balanced',
      requested_duration_mins: 45,
      effective_duration_target_mins: 45,
      computed_duration_mins: 44,
      requested_intensity: 6,
      effective_intensity: 6,
      adjustment_reason: null,
      generation_notes: null,
      prompt_version: '5.4.0',
      is_deload: false,
    } as const

    const v4Acceptance = sessionAcceptanceSchema.parse({
      ...base,
      contract_version: V4_CONTRACT_VERSION,
      request_meaning: meaning,
      workout: {
        title: 'V4 probe',
        overview: null,
        estimated_duration_mins: 44,
        sections: [
          { section_type: 'warmup', section_title: 'Warm-up', section_notes: null, blocks: [], preparation_guide: guide },
          {
            section_type: 'primary_lift',
            section_title: 'Press',
            section_notes: null,
            blocks: [{ ...plainBlock, exercises: [{ ...common, exercise_id: 'bench-press', equipment: 'barbell', load_type: 'absolute', load_value: 140, load_recommendation: recommendation }] }],
          },
          {
            section_type: 'conditioning',
            section_title: 'Finish',
            section_notes: null,
            blocks: [
              {
                ...plainBlock,
                structure_type: 'emom',
                timer_type: 'countdown',
                timer_seconds: 600,
                exercises: [{ ...common, exercise_id: 'goblet-squat', equipment: 'dumbbells', session_function: 'conditioning', anchor_relationship: 'neutral', sets: null, target_value: 8, rest_seconds: null, is_interval_exercise: true, load_type: 'none', load_value: null, load_range: range }],
              },
            ],
          },
        ],
      },
    })

    const legacyAcceptance = sessionAcceptanceSchema.parse({
      ...base,
      goal_preset: 'strength',
      contract_version: CONTRACT_VERSION,
      workout: {
        title: 'Legacy probe',
        overview: null,
        estimated_duration_mins: 30,
        sections: [
          {
            section_type: 'warmup',
            section_title: 'Prepare',
            section_notes: null,
            blocks: [{ ...plainBlock, exercises: [{ ...common, exercise_id: 'arm-circles', equipment: 'bodyweight', session_function: 'prep', anchor_relationship: 'neutral', rest_seconds: null, load_type: 'bodyweight', load_value: null }] }],
          },
        ],
      },
    })

    let v4SessionId: string

    it('stores and reads back the request meaning, a guide-only Warm-up, the provenance and the range', async () => {
      const response = await client.rpcAs('persist_session', { p_user_id: users.b, p_session: v4Acceptance }, tokens.b)
      expect(response.status, JSON.stringify(response.body)).toBe(200)
      const snapshot = sessionSnapshotSchema.parse(response.body)
      v4SessionId = snapshot.session.id

      expect(requestMeaningOf(snapshot.session)).toEqual({ kind: 'v4', meaning, requestedIntensity: 6 })
      const [warmup, press, finish] = snapshot.sections
      expect(sectionPreparation(warmup.section)).toEqual({ kind: 'guide', guide })
      expect(warmup.blocks).toEqual([])
      expect(acceptedTargetOf(press.blocks[0].exercises[0].exercise)).toEqual({ kind: 'recommendation', recommendation, target: 140 })
      expect(prescribedLoadTarget(finish.blocks[0].exercises[0].exercise)).toEqual({ kind: 'range', range })
      expect(finish.blocks[0].exercises[0].exercise).toMatchObject({ load_type: 'none', load_value: null })
    }, TIMEOUT)

    it('stores NULL in every new column for a legacy payload', async () => {
      const response = await client.rpcAs('persist_session', { p_user_id: users.b, p_session: legacyAcceptance }, tokens.b)
      expect(response.status, JSON.stringify(response.body)).toBe(200)
      const raw = response.body as {
        session: Record<string, unknown>
        sections: { section: Record<string, unknown>; blocks: { exercises: { exercise: Record<string, unknown> }[] }[] }[]
      }
      expect(raw.session.request_meaning).toBeNull()
      expect(raw.sections[0].section.preparation_guide).toBeNull()
      expect(raw.sections[0].blocks[0].exercises[0].exercise).toMatchObject({ load_range: null, load_recommendation: null, load_type: 'bodyweight' })
      const snapshot = sessionSnapshotSchema.parse(raw)
      expect(requestMeaningOf(snapshot.session)).toMatchObject({ kind: 'legacy', goalPreset: 'strength', intensityMeaning: 'legacy_global' })
      expect(sectionPreparation(snapshot.sections[0].section)).toEqual({ kind: 'structured' })
    }, TIMEOUT)

    it('shows another user none of the V4 session', async () => {
      expectDenied(await client.selectAs('workout_sessions', { id: `eq.${v4SessionId}` }, tokens.a), 'A read B’s V4 session')
      expectDenied(
        await client.selectAs('workout_sections', { session_id: `eq.${v4SessionId}`, select: 'id,preparation_guide' }, tokens.a),
        'A read B’s saved guide',
      )
      const snapshot = await client.rpcAs('session_snapshot', { p_session_id: v4SessionId }, tokens.a)
      expect(snapshot.status).toBe(200)
      // Under RLS the function finds no session for A: it answers null.
      expect(snapshot.body).toBeNull()
    }, TIMEOUT)
  })

  describe('complete_setup commits setup defaults without a fabricated Experience', () => {
    it('stamps the defaults version, leaves experience_level NULL and completes onboarding', async () => {
      const catalog = await client.selectAsService('exercise_definitions', { select: 'equipment_options' })
      expect(catalog.ok).toBe(true)
      const equipment = [...new Set((catalog.body as { equipment_options: string[] }[]).flatMap((row) => row.equipment_options))]

      const before = await client.selectAs('profiles', { id: `eq.${users.a}` }, tokens.a)
      expect(profileSchema.parse((before.body as unknown[])[0])).toMatchObject({ onboarded_at: null, experience_level: null })

      const response = await client.rpcAs(
        'complete_setup',
        {
          p_location_name: 'V4 probe place',
          p_location_tier: 'full',
          p_equipment: equipment,
          p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
          p_sections: V4_SETUP_DEFAULTS.enabled_sections,
          p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
        },
        tokens.a,
      )
      expect(response.status, JSON.stringify(response.body)).toBe(200)
      const profile = profileSchema.parse((response.body as { profile: unknown }).profile)
      expect(profile).toMatchObject({
        experience_level: null,
        goal_preset: V4_SETUP_DEFAULTS.goal_preset,
        program_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
      })
      expect(profile.onboarded_at).not.toBeNull()

      // Anon cannot call it at all.
      const anon = await client.rpcAs(
        'complete_setup',
        { p_location_name: 'x', p_location_tier: 'home', p_equipment: [], p_goal_preset: 'balanced', p_sections: ['warmup'], p_defaults_version: 'v' },
        env.anonKey as string,
      )
      expect(anon.ok).toBe(false)
    }, TIMEOUT)
  })
})
