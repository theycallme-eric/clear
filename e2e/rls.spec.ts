import { randomUUID } from 'node:crypto'

import { auditSchema, readSchema } from '../scripts/e2e/dispositions.mjs'
import { reset, seed } from '../scripts/e2e/lifecycle.mjs'
import {
  NAMESPACE,
  namespaceId,
  USER_TABLES,
  emailForSlot,
  forgedRow,
  rowSelector,
} from '../scripts/e2e/namespace.mjs'
import { hyroxActivitySchema } from '../src/state/schemas'
import { parseSetObservationAck } from '../src/state/set-observation-mutation'

import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { observationProbe } from './support/rls-observation'

/**
 * ENV-07 — row-level security as a standing check.
 *
 * DATA-01 proved the policies once, at authoring time, by reading them. This
 * runs on every pull request and proves them by *doing*: user A holds a real
 * access token, user B owns real rows, and for every owner-scoped table in the
 * schema A tries to read them, overwrite them, delete them, and forge one of
 * their own.
 *
 * Three properties make the result mean something.
 *
 *   * **The matrix is derived, not listed.** It is every `cross-user`
 *     disposition in `scripts/e2e/dispositions.mjs`, and that register is
 *     compared against the migrations by the first test in this file. A table
 *     added without a disposition fails the run rather than quietly leaving
 *     the matrix one table short.
 *   * **The seed is symmetric.** A policy that denied everybody would pass
 *     every "expect zero rows" assertion here, so each table is also read and
 *     written through its supported owner interface. Private receipts remain
 *     read-only; their owner can read them and the observation RPC creates
 *     them. Zero-for-A only means something next to one-for-B.
 *   * **Denial is checked at the row, not only in the response.** After every
 *     refused write, B's row is read back with the service role and compared
 *     against what it was. A 403 over a mutation that happened anyway is the
 *     failure this catches.
 *
 * Every cross-user table has a synthetic owner row.
 */

/**
 * Coverage needs no database, so it is asserted before the skip: a pull
 * request that adds a table without disposing of it fails the E2E suite even
 * on a machine with no credentials at all.
 */
test.describe('the standing matrix covers the schema', () => {
  test('every table in the migrations has an explicit disposition', () => {
    const audit = auditSchema(readSchema(process.cwd()))

    expect(
      audit.undisposed,
      'add each to scripts/e2e/dispositions.mjs as cross-user or shared-reference',
    ).toEqual([])
    expect(audit.absentFromSchema, 'a disposition outlived its table').toEqual([])
    expect(
      audit.unprotected,
      'called user-owned but its migration never enabled RLS',
    ).toEqual([])
  })

  test('drives at least the tables a person owns', () => {
    expect(USER_TABLES.length).toBeGreaterThanOrEqual(10)
  })
})

test.describe('row-level security', () => {
  test.skip(!backend.available, backend.reason)
  // One namespace per run, and the seed rewrites all of it: parallel workers
  // would seed over each other.
  test.describe.configure({ mode: 'serial' })

  // Built in `beforeAll`, not here: this body runs even when the describe is
  // skipped, and the client refuses to exist without credentials.
  let client: ReturnType<typeof backend.client>

  /** @see scripts/e2e/lifecycle.mjs — seeding resets first, so this is safe. */
  let users: Record<'a' | 'b', { id: string; email: string }>
  let tokens: Record<'a' | 'b', string>

  test.beforeAll(async () => {
    client = backend.client()
    ;({ users } = await seed(client))
    tokens = {
      a: (await client.mintSession(emailForSlot('a'))).accessToken,
      b: (await client.mintSession(emailForSlot('b'))).accessToken,
    }
  })

  // The suite leaves nothing behind even when it fails part-way: `afterAll`
  // runs whether the serial describe finished or aborted at the first failure.
  test.afterAll(async () => {
    if (client) await reset(client)
  })

  /** B's row exactly as the database holds it — past every policy. */
  const ownedRow = async (table: string) => {
    const response = await client.selectAsService(
      table,
      rowSelector(table, 'b', users.b.id),
    )
    expect(response.ok, `${table}: privileged read`).toBe(true)
    return response.body as Record<string, unknown>[]
  }

  /**
   * What a denial is allowed to look like.
   *
   * PostgREST answers a policy-*filtered* write with 200 and an empty
   * representation, or 204 when it returns none at all; a policy-*refused* one
   * with 401 or 403. All three are denials. A row in the response is not — and
   * the caller checks the row itself afterwards, which is what makes the 204
   * case provable rather than assumed.
   */
  const expectDenied = (
    response: { status: number; body: unknown },
    what: string,
  ) => {
    if (response.status === 200 || response.status === 201) {
      expect(response.body, what).toEqual([])
    } else if (response.status !== 204) {
      expect([401, 403], `${what} (status ${response.status})`).toContain(
        response.status,
      )
    }
  }

  const timestampPatch = (table: string, value: unknown) => {
    if (table === 'body_weights') return { amount: 89.5 }
    if (table === 'hyrox_tracks') return { revision: 3, paused: false }
    if (table === 'exercise_set_logs') return { actual_reps: value }
    // TASK-015: MIG-B grants the authenticated role no `created_at` update, so
    // the owner's real UPDATE restates the load it already holds.
    if (table === 'block_movement_results') return { weight: value }
    if (table === 'load_anchors') return { updated_at: value }
    if (table === 'saved_workout_completions') return { started_at: value }
    return { created_at: value }
  }

  const expectDirectOwnerWritesDenied = async (
    table: string,
    before: Record<string, unknown>,
  ) => {
    const query = rowSelector(table, 'b', users.b.id)
    const patch = timestampPatch(table,
      table === 'exercise_set_logs' ? before.actual_reps
        : table === 'block_movement_results' ? before.weight
        : before.created_at)
    expectDenied(await client.updateAs(table, query, patch, tokens.b),
      `${table}: owner bypassed the supported write interface`)
    expect(await ownedRow(table), `${table}: denied owner PATCH changed the row`).toEqual([before])
    expectDenied(await client.deleteAs(table, query, tokens.b),
      `${table}: owner bypassed the supported clear interface`)
    expect(await ownedRow(table), `${table}: denied owner DELETE changed the row`).toEqual([before])
  }

  for (const { table, seeded, ownerWrite } of USER_TABLES) {
    test.describe(table, () => {
      test('its owner can read their own row', async () => {
        expect(seeded, table + ': missing positive control').toBe(true)

        const response = await client.selectAs(
          table,
          rowSelector(table, 'b', users.b.id),
          tokens.b,
        )

        expect(response.status, `${table}: owner read`).toBe(200)
        expect(response.body, `${table}: owner sees their own row`).toHaveLength(
          1,
        )
      })

      test(ownerWrite === 'read-only'
        ? 'its owner can read but cannot directly rewrite or delete its receipt'
        : 'its owner can write through the supported interface', async () => {
        expect(seeded, table + ': missing positive control').toBe(true)

        const [before] = await ownedRow(table)

        if (ownerWrite === 'read-only') {
          await expectDirectOwnerWritesDenied(table, before)
          return
        }

        if (ownerWrite === 'weight-rpc') {
          await expectDirectOwnerWritesDenied(table, before)
          const p_request = { action: 'correct', userId: users.b.id, date: before.measured_on,
            amount: 148.625, unit: 'lb', revision: before.revision }
          const response = await client.rpcAs('save_body_weight', { p_request }, tokens.b)
          expect(response.status).toBe(200)
          expect(response.body).toMatchObject({ user_id: users.b.id, amount: 148.625, unit: 'lb', revision: 2 })
          expect(await ownedRow(table)).toEqual([response.body])
          return
        }

        if (ownerWrite === 'observation-rpc') {
          // The fixture is a pending workout's legacy observation. Exact
          // insert/bootstrap is supported without pretending it is active.
          const { mutation, args } = observationProbe(before, randomUUID())
          expect(mutation.expected_revision).toBe(0)
          const response = await client.rpcAs('mutate_set_observation', args, tokens.b)
          expect(response.status, 'owner observation RPC').toBe(200)
          const applied = parseSetObservationAck(response.body, mutation)
          expect(applied.ok, 'owner RPC returned an exact applied acknowledgement').toBe(true)
          if (!applied.ok) throw new Error('Owner observation acknowledgement was invalid')
          expect(applied.value.outcome).toBe('applied')
          const after = { ...before, mutation_revision: 1, last_mutation_id: mutation.mutation_id }
          expect(await ownedRow(table), 'bootstrap preserves every observed value').toEqual([after])

          const replay = await client.rpcAs('mutate_set_observation', args, tokens.b)
          expect(replay.status, 'owner lost-response replay').toBe(200)
          const replayed = parseSetObservationAck(replay.body, mutation)
          expect(replayed.ok, 'replay acknowledges the same identity and current head').toBe(true)
          if (!replayed.ok) throw new Error('Owner observation replay acknowledgement was invalid')
          expect(replayed.value.outcome).toBe('replayed')
          expect(replayed.value.head).toEqual(applied.value.head)
          expect(await ownedRow(table), 'replay cannot change or duplicate the observation').toEqual([after])

          const receipt = await client.selectAs('set_observation_mutations',
            { mutation_id: `eq.${mutation.mutation_id}` }, tokens.b)
          expect(receipt.status, 'owner reads its RPC-created private receipt').toBe(200)
          expect(receipt.body).toEqual([expect.objectContaining({
            mutation_id: mutation.mutation_id, observation_id: mutation.observation_id,
            revision: 1, expected_revision: 0, operation: 'insert', user_id: users.b.id,
            request_values: mutation.values,
          })])
          await expectDirectOwnerWritesDenied(table, after)
          return
        }

        if (table === 'training_contexts') {
          const patch = { policy_version: 'standing-owner-update' }
          const response = await client.updateAs(table, rowSelector(table, 'b', users.b.id), patch, tokens.b)
          expect(response.status).toBe(200)
          expect(response.body).toMatchObject([{ id: before.id, ...patch }])
          expect(await ownedRow(table)).toMatchObject([{ id: before.id, ...patch }])
          return
        }

        if (table === 'hyrox_tracks') {
          const response = await client.updateAs(table, rowSelector(table, 'b', users.b.id),
            { revision: 2, paused: true }, tokens.b)
          expect(response.status).toBe(200)
          expect(await ownedRow(table)).toEqual([{ ...before, revision: 2, paused: true }])
          return
        }

        // A patch that sets `created_at` to the value it already holds. It is
        // a real UPDATE — the policy is evaluated exactly as it would be for a
        // meaningful edit — while leaving the fixture byte-identical for the
        // assertions that follow.
        const response = await client.updateAs(
          table,
          rowSelector(table, 'b', users.b.id),
          timestampPatch(
            table,
            table === 'exercise_set_logs'
              ? before.actual_reps
              : table === 'block_movement_results'
              ? before.weight
              : table === 'load_anchors'
              ? before.updated_at
              : table === 'saved_workout_completions'
                ? before.started_at
                : before.created_at,
          ),
          tokens.b,
        )

        expect(response.status, `${table}: owner write`).toBe(200)
        expect(
          response.body,
          `${table}: the owner was denied their own row`,
        ).toHaveLength(1)
      })

      if (ownerWrite === 'observation-rpc') {
        test('another user cannot insert, correct or clear through the observation RPC', async () => {
          const [before] = await ownedRow(table)
          const receiptQuery = { observation_id: `eq.${before.id}` }
          const receipts = await client.selectAsService('set_observation_mutations', receiptQuery)
          expect(receipts.ok, 'privileged receipt baseline').toBe(true)
          for (const operation of ['insert', 'correct', 'clear'] as const) {
            const { args } = observationProbe(before, randomUUID(), operation)
            const response = await client.rpcAs('mutate_set_observation', args, tokens.a)
            expect(response.status, `${operation}: RPC refused foreign ownership`).toBe(200)
            expect(response.body).toEqual({ outcome: 'not_found' })
            expect(await ownedRow(table), `${operation}: foreign RPC changed B's row`).toEqual([before])
            const after = await client.selectAsService('set_observation_mutations', receiptQuery)
            expect(after.ok, 'privileged receipt verification').toBe(true)
            expect(after.body, `${operation}: foreign RPC wrote a receipt`).toEqual(receipts.body)
          }
        })
      }

      test('another user reads none of it', async () => {
        const response = await client.selectAs(
          table,
          rowSelector(table, 'b', users.b.id),
          tokens.a,
        )

        // A policy-filtered select is a 200 with nothing in it. A 401/403 is
        // equally acceptable and equally a denial; what is not acceptable is
        // a row.
        if (response.status === 200) {
          expect(response.body, `${table}: A sees B's rows`).toEqual([])
        } else {
          expect([401, 403]).toContain(response.status)
        }
      })

      test('another user cannot overwrite it', async () => {
        const before = seeded ? await ownedRow(table) : []

        const response = await client.updateAs(
          table,
          rowSelector(table, 'b', users.b.id),
          // `created_at` exists on every one of these tables and changing it
          // is harmless if — wrongly — it succeeds.
          timestampPatch(
            table,
            table === 'exercise_set_logs' ? 99 : '2020-01-01T00:00:00Z',
          ),
          tokens.a,
        )

        expectDenied(response, `${table}: A updated B's row`)

        if (seeded) {
          expect(
            await ownedRow(table),
            `${table}: B's row changed despite the refusal`,
          ).toEqual(before)
        }
      })

      test('another user cannot delete it', async () => {
        const before = seeded ? await ownedRow(table) : []

        const response = await client.deleteAs(
          table,
          rowSelector(table, 'b', users.b.id),
          tokens.a,
        )

        expectDenied(response, `${table}: A deleted B's row`)

        if (seeded) {
          expect(
            await ownedRow(table),
            `${table}: B's row is gone despite the refusal`,
          ).toEqual(before)
        }
      })

      test('another user cannot forge a row for them', async () => {
        const response = await client.insertAs(
          table,
          forgedRow(table, 'b', users.b.id),
          tokens.a,
        )

        expect(response.ok, `${table}: A inserted a row owned by B`).toBe(false)
        // 42501 is Postgres' insufficient_privilege, which is what a `with
        // check` refusal surfaces as. A 409 would mean the row was allowed and
        // merely collided, which is the failure this test exists to catch.
        expect([401, 403]).toContain(response.status)
      })
    })
  }

  /**
   * Last in the serial describe, which is where the suite's own promise gets
   * kept: the run that just proved the policies is also the run that removes
   * everything it wrote. Asserted with the service role, because asking a test
   * user whether their rows are gone is a question RLS answers "no" to either
   * way.
   */
  test('leaves no persistent test data behind', async () => {
    const { deleted } = await reset(client)
    expect(deleted, `namespace '${NAMESPACE}' had users to remove`).toHaveLength(
      2,
    )

    for (const { table, seeded } of USER_TABLES) {
      if (!seeded) continue
      const survivors = await client.selectAsService(
        table,
        rowSelector(table, 'b', users.b.id),
      )
      expect(survivors.body, `${table}: rows outlived the run`).toEqual([])
    }

    for (const slot of ['a', 'b'] as const) {
      expect(
        await client.findUserByEmail(emailForSlot(slot)),
        `${emailForSlot(slot)} outlived the run`,
      ).toBeNull()
    }
  })
})

function activityFixture(task: 'hx002' | 'hx011' | 'hx013') {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const admin = backend.client()
  const { url, anonKey } = backend.publicProject()
  const email = () => 'clear-e2e-' + namespaceId() + '-' + task + '-' + randomUUID().slice(0, 10) + '@example.com'
  const ids: string[] = []
  async function account() {
    const address = email()
    const { id } = await admin.ensureConfirmedUser(address)
    ids.push(id)
    return { address, id, token: (await admin.mintSession(address)).accessToken }
  }
  async function request(token: string, path: string, input?: object) {
    const res = await fetch(new URL('/rest/v1/' + path, url), {
      redirect: 'error', method: input ? 'POST' : 'GET',
      headers: { apikey: anonKey, 'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: input && JSON.stringify({ p_request: input }),
    })
    return { status: res.status, data: await res.json() }
  }
  return { admin, ids, account, request }
}

const base = { title: 'TASK-002', date: '2026-12-01' }
for (const [modality, observations] of [
  ['run', { cadenceSpm: 172 }],
  ['strength', { hr: 138 }],
] as const) {
  test('@hx-summary-alone ' + modality + ' ' + Object.keys(observations)[0], async () => {
    const { admin, ids, account, request } = activityFixture('hx002')
    try {
      const owner = await account()
      const other = await account()
      const rpc = 'rpc/mutate_hyrox_activity'
      const actual = { ...base, modality, observations }
      const record = { userId: owner.id, mutationId: randomUUID(), id: randomUUID(), action: 'record', actual }
      const saved = await request(owner.token, rpc, record)
      expect(saved).toEqual({ status: 200, data: { mutationId: record.mutationId, replayed: false } })
      const path = 'hyrox_activities?id=eq.' + record.id
      expect(await request(other.token, path)).toEqual({ status: 200, data: [] })
      expect([401, 403]).toContain((await request('', path)).status)
      const fresh = (await admin.mintSession(owner.address)).accessToken
      const read = async () => {
        const result = await request(fresh, path)
        expect(result.status).toBe(200)
        expect(result.data).toHaveLength(1)
        return result.data[0]
      }
      const first = await read()
      expect(first.actual).toEqual({ ...actual, observations: {} })
      expect(first.summary_extension).toEqual(observations)
      expect(hyroxActivitySchema.parse(first).actual).toEqual(actual)
      expect((await request(fresh, rpc, record)).data).toEqual({ mutationId: record.mutationId, replayed: true })
      expect((await request(other.token, rpc, record)).status).toBe(403)
      expect([401, 403]).toContain((await request('', rpc, record)).status)

      // A pre-extension client only reads actual and replaces all its observations.
      const legacy = modality === 'run'
        ? { elapsedSeconds: 1800, distanceUnit: 'km', distance: 5, purpose: 'easy', hr: 152 }
        : { elapsedSeconds: 900, loads: [{ exercise: 'Press', load: 20, unit: 'kg' }] }
      const correct = { action: 'correct', id: record.id, userId: owner.id, mutationId: randomUUID(),
        revision: 1, actual: { ...first.actual, observations: legacy } }
      expect((await request(fresh, rpc, correct)).status).toBe(200)
      const updated = await read()
      expect(updated.actual).toEqual(correct.actual)
      expect(updated.summary_extension).toEqual(observations)
      expect(hyroxActivitySchema.parse(updated).actual.observations).toEqual({ ...legacy, ...observations })
      expect((await request(fresh, rpc, { ...correct, mutationId: randomUUID() })).status).toBe(409)

      const replacement = modality === 'run'
        ? { ...legacy, distanceUnit: 'mi', paceSeconds: 301, paceUnit: 'km', cadenceSpm: 165 }
        : { ...legacy, hr: 141 }
      expect((await request(fresh, rpc, { ...correct, revision: 2, mutationId: randomUUID(),
        actual: { ...actual, observations: replacement } })).status).toBe(200)
      expect(hyroxActivitySchema.parse(await read()).actual.observations).toEqual(replacement)

      for (const invalid of [0, -1, 0.5, '123', null, Number.MAX_SAFE_INTEGER + 1]) {
        const values = { [Object.keys(observations)[0]]: invalid }
        expect((await request(fresh, rpc, { ...correct, revision: 3, mutationId: randomUUID(),
          actual: { ...actual, observations: values } })).status).toBe(400)
      }
      for (const incompatible of ['strength', 'other', 'hybrid', 'external', 'race']) {
        if (modality === 'strength' && incompatible === 'strength') continue
        expect((await request(fresh, rpc, { ...record, id: randomUUID(), mutationId: randomUUID(),
          actual: { ...actual, modality: incompatible } })).status).toBe(400)
      }
      if (modality === 'run') {
        for (const values of [{ distance: 1 }, { distanceUnit: 'km' }, { distance: -1, distanceUnit: 'mi' },
          { distance: 1, distanceUnit: 'm' }, { paceSeconds: 1 }, { paceUnit: 'mi' },
          { paceSeconds: 0, paceUnit: 'km' }, { paceSeconds: 300, paceUnit: 'm' }, { elapsedSeconds: 0 }]) {
          expect((await request(fresh, rpc, { ...correct, revision: 3, mutationId: randomUUID(),
            actual: { ...actual, observations: { ...observations, ...values } } })).status).toBe(400)
        }
      }
      expect(hyroxActivitySchema.parse(await read()).actual.observations).toEqual(replacement)
      expect((await request(fresh, rpc, { ...correct, revision: 3, mutationId: randomUUID(),
        actual: { ...correct.actual, summaryVersion: 2 } })).status).toBe(200)
      const cleared = await read()
      expect(cleared.summary_extension).toBeNull()
      expect(cleared.actual).toEqual(correct.actual)
    } finally {
      await Promise.all(ids.map(id => admin.deleteUser(id)))
    }
  })
}

test('@hx-movement strength observations follow one activity revision and receipt', async () => {
  const { admin, ids, account, request } = activityFixture('hx011')
  try {
    const owner = await account()
    const other = await account()
    const rpc = 'rpc/mutate_hyrox_activity'
    const recipe = { id: 'HXS-UPPER-A-30', contentRevision: 'draft-2026-12-21-bench-5x5', plannedMinutes: 30 }
    const press = { exerciseId: 'bench-press', exercise: 'Bench press', equipment: 'barbell, bench',
      sets: 3, load: 125, basis: 'total', unit: 'lb', prescribed: { text: '5', assumed: true } }
    const movements = [press,
      { exerciseId: 'strict-press', exercise: 'Press', equipment: 'dumbbells', modifier: 'neutral', variant: 'standing',
        load: 12.5, basis: 'per hand', unit: 'kg', prescribed: { text: '8–12', assumed: true } },
      { exerciseId: 'plank', exercise: 'Plank', equipment: 'bodyweight', sets: 2, prescribed: { text: '45 s', assumed: true } }]
    const legacy = { title: 'TASK-011', date: '2026-12-01', modality: 'strength',
      observations: { elapsedSeconds: 1504, note: 'Kept', loads: [{ exercise: 'Press ?', load: 20, unit: 'lb' }] } }
    const actual = { ...legacy, recipe, observations: { ...legacy.observations, hr: 130, effort: 'about_right', movements } }
    const record = { action: 'record', userId: owner.id, mutationId: randomUUID(), id: randomUUID(), actual }
    const path = 'hyrox_activities?id=eq.' + record.id
    expect(await request(owner.token, rpc, record)).toEqual({ status: 200, data: { mutationId: record.mutationId, replayed: false } })
    const fresh = (await admin.mintSession(owner.address)).accessToken
    const read = async () => {
      const result = await request(fresh, path)
      expect(result.status).toBe(200)
      expect(result.data).toHaveLength(1)
      return result.data[0]
    }
    expect((await read()).actual).toEqual(legacy)
    expect(hyroxActivitySchema.parse(await read()).actual).toEqual(actual)
    expect(await request(other.token, path)).toEqual({ status: 200, data: [] })
    expect([401, 403]).toContain((await request('', path)).status)
    expect([401, 403]).toContain((await request('', rpc, record)).status)
    expect((await request(other.token, rpc, record)).status).toBe(403)
    expect((await request(fresh, rpc, record)).data).toEqual({ mutationId: record.mutationId, replayed: true })
    expect((await request(fresh, rpc, { ...record, actual: legacy })).status).toBe(409)
    const correct = { ...record, action: 'correct', revision: 1, mutationId: randomUUID(), actual: legacy }
    expect((await request(fresh, rpc, correct)).status).toBe(200)
    expect(hyroxActivitySchema.parse(await read()).actual).toEqual(actual)
    expect((await request(fresh, rpc, { ...correct, mutationId: randomUUID() })).status).toBe(409)
    const edit = { ...correct, mutationId: randomUUID(), revision: 2 }
    for (const bad of [{ ...actual, recipe: { ...recipe, plannedMinutes: 20 } },
      { ...actual, recipe: { id: recipe.id } }, { ...legacy, observations: { effort: 'hard' } },
      { ...legacy, observations: { movements: [] } }, { ...legacy, observations: { movements: null } },
      ...[{ sets: 0 }, { sets: 1.1 }, { sets: '3' }, { sets: null }, { sets: 9007199254740992 },
        { load: 0 }, { load: -1 }, { unit: 'g' }, { basis: undefined }, { exerciseId: ' ' }, { equipment: null },
        { prescribed: { text: '5', assumed: false } }, { actualReps: 5 }, { rpe: 7 }].map(fields =>
        ({ ...actual, observations: { hr: 145, movements: [movements[1], { ...press, ...fields }] } }))]) {
      expect((await request(fresh, rpc, { ...edit, actual: bad })).status).toBe(400)
    }
    for (const modality of ['run', 'hybrid', 'other', 'external', 'race']) {
      expect((await request(fresh, rpc, { ...record, id: randomUUID(), mutationId: randomUUID(),
        actual: { ...legacy, modality, observations: { movements } } })).status).toBe(400)
    }
    expect(hyroxActivitySchema.parse(await read())).toMatchObject({ revision: 2, actual })
    const updated = { ...legacy, date: '2026-11-30', observations: { ...legacy.observations, movements: [movements[2]] } }
    const replacement = { ...edit, actual: { ...updated, strengthVersion: 1, summaryVersion: 2 } }
    expect((await request(fresh, rpc, replacement)).status).toBe(200)
    expect((await request(fresh, rpc, replacement)).data).toEqual({ mutationId: edit.mutationId, replayed: true })
    const after = await read()
    expect(after.revision).toBe(3)
    expect(hyroxActivitySchema.parse(after).actual).toEqual(updated)
    for (const [action, revision] of [['void', 3], ['restore', 4]] as const) {
      expect((await request(fresh, rpc, { action, revision, userId: owner.id, id: record.id, mutationId: randomUUID() })).status).toBe(200)
      expect(hyroxActivitySchema.parse(await read()).actual).toEqual(updated)
    }
    expect((await request(fresh, rpc, { ...correct, revision: 5, mutationId: randomUUID(),
      actual: { ...legacy, strengthVersion: 1 } })).status).toBe(200)
    expect((await read()).strength_extension).toBeNull()
  } finally {
    await Promise.all(ids.map(id => admin.deleteUser(id)))
  }
})

test('@hx-weight independent measurements survive concurrent writes, reload and client rollback', async () => {
  const { admin, ids, account, request } = activityFixture('hx013')
  try {
    const a = await account()
    const b = await account()
    const write = 'rpc/save_body_weight'
    const read = 'rpc/read_body_weights'
    const date = '2028-02-29'
    const insert = { action: 'insert', userId: a.id, date, amount: 69.12345, unit: 'kg' }
    const first = await Promise.all([request(a.token, write, insert), request(a.token, write, insert)])
    expect(first[0]).toMatchObject({ status: 200, data: { user_id: a.id, measured_on: date,
      amount: insert.amount, unit: 'kg', revision: 1, updated_at: expect.any(String) } })
    expect(first[1]).toEqual(first[0])
    expect(await request(a.token, write, insert)).toEqual(first[0])
    const second = await request(b.token, write, { ...insert, userId: b.id, amount: 188.75, unit: 'lb' })
    expect(second).toMatchObject({ status: 200, data: { user_id: b.id, measured_on: date, amount: 188.75, unit: 'lb' } })
    const correction = { ...insert, action: 'correct', revision: 1, amount: 152.3125, unit: 'lb' }
    for (const token of [b.token, '']) {
      for (const [path, payload] of [[read, { userId: a.id }], [write, insert], [write, correction]] as const) {
        expect([401, 403]).toContain((await request(token, path, payload)).status)
      }
    }
    for (const bad of [{ amount: 0 }, { amount: -2 }, { amount: '70' }, { date: '2027-02-29' },
      { unit: 'oz' }, { action: 'correct' }, { action: 'correct', revision: null }, { revision: 1 }]) {
      expect((await request(a.token, write, { ...insert, ...bad })).status).toBe(400)
    }
    expect((await request(a.token, write, { ...insert, amount: 80 })).status).toBe(409)
    const edits = await Promise.all([correction, { ...correction, amount: 155.6125 }]
      .map(input => request(a.token, write, input)))
    expect(edits.map(edit => edit.status).sort()).toEqual([200, 409])
    const winner = edits.find(edit => edit.status === 200)!.data
    expect(winner).toMatchObject({ revision: 2, unit: 'lb', measured_on: date })
    expect([152.3125, 155.6125]).toContain(winner.amount)
    expect(Date.parse(winner.updated_at)).toBeGreaterThan(Date.parse(first[0].data.updated_at))
    expect((await request(a.token, write, correction)).status).toBe(409)
    expect((await request(a.token, write, insert)).status).toBe(409)
    const fresh = (await admin.mintSession(a.address)).accessToken
    for (const day of ['2028-03-01', '2028-02-28']) {
      expect((await request(fresh, write, { ...insert, date: day })).status).toBe(200)
    }
    expect(await request(fresh, read, { userId: a.id, from: date, to: date })).toEqual({ status: 200, data: [winner] })
    expect(await request(fresh, read, { userId: a.id, after: date })).toMatchObject({
      status: 200, data: [{ measured_on: '2028-03-01' }],
    })
    expect(await request(b.token, 'body_weights')).toEqual({ status: 200, data: [second.data] })
    // A rolled-back client still performs its old queries without knowing about measurements.
    for (const table of ['hyrox_activities', 'hyrox_activity_mutations', 'workout_sessions', 'exercise_set_logs',
      'load_anchors', 'training_contexts']) {
      expect(await request(fresh, table), table).toEqual({ status: 200, data: [] })
    }
  } finally {
    await Promise.all(ids.map(id => admin.deleteUser(id)))
  }
})
