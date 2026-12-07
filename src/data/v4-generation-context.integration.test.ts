/**
 * V4 TASK-013 (AC-V4-013-01, -03, -04) — generation's bounded prepared-context
 * lookup against the disposable test backend.
 *
 * Runs for real whenever `scripts/e2e/env.mjs` finds the disposable backend
 * (the controller's `.env.runner.local` during verification) and skips
 * otherwise. A skipped run is not proof. With a backend present, a missing
 * migration is a failure that names it, never a skip.
 *
 * What it proves, through the shipped lookup (`createGenerationDatabase` /
 * `createSwapDatabase` → `prepared-context.ts`) and PostgREST's real
 * `training_contexts` RLS:
 *
 *   * the one read is authenticated and user-scoped: the owner reads their own
 *     summary and the movement records of the request's candidates (the real
 *     server answers the lookup's `or`/`and`/`in` filter), another user's token
 *     and the anon key read none of it, and every row read is the caller's;
 *   * the read is bounded: one request, at most `lookupRows` rows, and the
 *     records the request cannot use (another movement, another implement)
 *     are not even returned;
 *   * pending, failed, invalidated and lapsed records give the held reference
 *     or nothing, never a new increase;
 *   * lookup latency on the real backend, measured on its own and printed with
 *     the source commit. No latency claim is asserted.
 *
 * Its own namespace (`clear-e2e-v4t013-…@example.com`); both users (and with
 * them every seeded row) are deleted afterwards, and an abandoned run is removed
 * by the harness's stale sweep.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createAdminClient } from '../../scripts/e2e/client.mjs'
import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import { emailForSlot, isHarnessEmail } from '../../scripts/e2e/namespace.mjs'
import { createGenerationDatabase } from '../../supabase/functions/_shared/generate.ts'
import { createSwapDatabase } from '../../supabase/functions/_shared/swap.ts'
import type { CompactTrainingContext, TrainingContextRow } from '../state/schemas'
import { PREPARED_CONTEXT_BOUND, compactTrainingContextFor, type PreparedContextScope } from '../state/v4-generation-context'
import { promptInput, sectionFixture } from '../test/generation-prompt-fixtures'
import { retryingAdminFetch } from '../test/retrying-admin-fetch'
import {
  BRIDGE_KEY,
  DEADLIFT_KEY,
  SPLIT_SQUAT_KEY,
  SQUAT_KEY,
  TODAY,
  storedRows,
} from '../test/v4-generation-context-fixtures'

const env = readE2eEnv()
const TIMEOUT = 60_000
const REPO_ROOT = resolve(import.meta.dirname, '../..')

/** The commit the measured code came from; `-dirty` when the tree differs from it. */
function sourceCommit(): string {
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
    const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
    return dirty === '' ? head : `${head}-dirty`
  } catch {
    return 'unknown'
  }
}

const scope = (overrides: Partial<PreparedContextScope> = {}): PreparedContextScope => ({
  date: TODAY,
  recovery: false,
  sections: promptInput().sections,
  ...overrides,
})

/** A stored fixture row as its owner inserts it: the database fills id and timestamps. */
function insertable(row: TrainingContextRow, userId: string): Record<string, unknown> {
  const columns: Record<string, unknown> = { ...row, user_id: userId }
  for (const generated of ['id', 'created_at', 'updated_at', 'requested_at']) delete columns[generated]
  return columns
}

describe.skipIf(!env.hasBackend)('the bounded prepared-context lookup on the disposable backend (TASK-013)', () => {
  type Client = ReturnType<typeof createAdminClient>

  const namespace = `v4t013-${randomUUID().slice(0, 8)}`
  const email = (slot: 'a' | 'b') => emailForSlot(slot, namespace)

  let client: Client
  let users: Record<'a' | 'b', string>
  let tokens: Record<'a' | 'b', string>

  /**
   * The shipped lookup as `generate-workout` mounts it, with every request it
   * sends recorded. Beneath the record, the transport retries a read through a
   * cancelled statement, a gateway error or a dropped connection, as
   * `read-retry.ts` does: one recorded request is one request the lookup sent.
   */
  function lookupAs(accessToken: string) {
    const sent: { url: URL; status: number; rows: unknown[]; bytes: number }[] = []
    const transport = retryingAdminFetch()
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const response = await transport(input, init)
      const text = await response.clone().text()
      let rows: unknown[] = []
      try {
        const parsed: unknown = JSON.parse(text)
        if (Array.isArray(parsed)) rows = parsed
      } catch {
        rows = []
      }
      sent.push({ url: new URL(String(input)), status: response.status, rows, bytes: new TextEncoder().encode(text).length })
      return response
    }) as typeof globalThis.fetch
    const { url, anonKey } = env as { url: string; anonKey: string }
    const db = createGenerationDatabase({ url, anonKey, accessToken, fetch })
    return { db, sent, swap: createSwapDatabase({ url, anonKey, accessToken, fetch }) }
  }

  beforeAll(async () => {
    const { url, anonKey, serviceRoleKey } = env
    if (url === null || anonKey === null || serviceRoleKey === null) throw new Error(env.missingReason)
    // Raw reads (`selectAsService`) retry a cancelled statement, a gateway error
    // or a dropped connection as the product's reads do; the seed's inserts go out once.
    client = createAdminClient({ url, anonKey, serviceRoleKey, fetch: retryingAdminFetch() })

    for (const slot of ['a', 'b'] as const) expect(isHarnessEmail(email(slot))).toBe(true)
    const a = await client.ensureConfirmedUser(email('a'))
    const b = await client.ensureConfirmedUser(email('b'))
    users = { a: a.id, b: b.id }
    tokens = {
      a: (await client.mintSession(email('a'))).accessToken,
      b: (await client.mintSession(email('b'))).accessToken,
    }

    const table = await client.selectAsService('training_contexts', { limit: '1' })
    if (!table.ok) {
      throw new Error(`training_contexts is not readable (${table.status}): migration 20261203000031_v4_additive_contracts.sql is not applied`)
    }

    // A's stored prepared context, inserted by A (owner-only RLS), exactly as
    // the offline fixture holds it; B's own single record.
    for (const row of storedRows()) {
      const seeded = await client.insertAs('training_contexts', insertable(row, users.a), tokens.a)
      expect(seeded.status, `${row.context_key}: ${JSON.stringify(seeded.body)?.slice(0, 300)}`).toBe(201)
    }
    const own = storedRows().find((row) => row.context_key === SQUAT_KEY)!
    const seededB = await client.insertAs('training_contexts', insertable(own, users.b), tokens.b)
    expect(seededB.status, JSON.stringify(seededB.body)?.slice(0, 300)).toBe(201)
  }, TIMEOUT)

  afterAll(async () => {
    if (client === undefined) return
    for (const slot of ['a', 'b'] as const) {
      const user = await client.findUserByEmail(email(slot))
      if (user !== null) await client.deleteUser(user.id)
    }
  }, TIMEOUT)

  it('reads the owner’s summary and the request’s candidates in one bounded request, as the offline stand-in does', async () => {
    const { db, sent } = lookupAs(tokens.a)
    const read = await db.trainingContext!(users.a, scope())
    expect(read.ok, JSON.stringify(read)).toBe(true)
    const context = (read.ok ? read.value : null) as CompactTrainingContext | null

    // One request, bounded, and the real server applied the lookup's filter:
    // the not-offered bench press and the trap-bar deadlift were never returned.
    expect(sent).toHaveLength(1)
    expect(sent[0].status).toBe(200)
    expect(sent[0].url.pathname).toBe('/rest/v1/training_contexts')
    expect(sent[0].rows.length).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.lookupRows)
    const returned = (sent[0].rows as TrainingContextRow[]).map((row) => `${row.exercise_id ?? 'summary'}|${row.equipment_used ?? ''}`)
    expect(returned).not.toContain('bench-press|barbell')
    expect(returned).not.toContain('deadlift|trap_bar')
    expect(returned[0]).toBe('summary|')
    expect((sent[0].rows as TrainingContextRow[]).every((row) => row.user_id === users.a)).toBe(true)

    // The same compact input the offline lookup gives, from the real rows.
    const offline = compactTrainingContextFor(storedRows().map((row) => ({ ...row, user_id: users.a })), scope())
    expect(context).toEqual(offline)
    expect(context?.movements.map((movement) => movement.context_key)).toEqual([SQUAT_KEY, DEADLIFT_KEY, SPLIT_SQUAT_KEY])
    expect(context?.summary?.sessions.map((session) => session.date)).toEqual(['2026-11-22', '2026-11-20', '2026-11-17'])
  }, TIMEOUT)

  it('shows another user and anon none of the owner’s context; each user reads only their own', async () => {
    // B asks with B's token for A's context: RLS answers nothing of A's.
    const asB = lookupAs(tokens.b)
    const crossed = await asB.db.trainingContext!(users.a, scope())
    expect(crossed.ok).toBe(true)
    expect(crossed.ok ? crossed.value : 'refused').toBeNull()
    expect(asB.sent[0].rows).toEqual([])

    // B's own: only B's single record.
    const own = await asB.db.trainingContext!(users.b, scope())
    expect(own.ok).toBe(true)
    const context = (own.ok ? own.value : null) as CompactTrainingContext | null
    expect(context?.summary).toBeNull()
    expect(context?.movements.map((movement) => movement.context_key)).toEqual([SQUAT_KEY])
    expect((asB.sent[1].rows as TrainingContextRow[]).every((row) => row.user_id === users.b)).toBe(true)

    // Anon: nothing, whether refused or answered empty.
    const asAnon = lookupAs(env.anonKey as string)
    const anon = await asAnon.db.trainingContext!(users.a, scope())
    if (anon.ok) expect(anon.value).toBeNull()
    expect(asAnon.sent[0].rows).toEqual([])
  }, TIMEOUT)

  it('never yields a new increase from a pending, failed, invalidated or lapsed record', async () => {
    const { db } = lookupAs(tokens.a)
    const read = await db.trainingContext!(users.a, scope())
    const context = (read.ok ? read.value : null) as CompactTrainingContext | null
    const byKey = new Map(context?.movements.map((movement) => [movement.context_key, movement]))
    // Ready, current and inside the engine's date: the only increase there is.
    expect(byKey.get(SQUAT_KEY)?.decision?.kind).toBe('increase')
    // Failed refresh: the demonstrated reference, no decision.
    expect(byKey.get(SPLIT_SQUAT_KEY)).toMatchObject({ status: 'failed', decision: null, reference: { load: { value: 40 } } })
    // Pending front squat and invalidated walking lunges: nothing.
    expect(context?.movements.some((movement) => /front-squat|walking-lunges/.test(movement.context_key ?? ''))).toBe(false)

    // The lapsed glute-bridge increase, once offered on its own: held, never increased.
    const accessory = sectionFixture('accessory', ['glute-bridge'])
    const bridge = await db.trainingContext!(users.a, scope({ sections: [accessory] }))
    const bridgeContext = (bridge.ok ? bridge.value : null) as CompactTrainingContext | null
    expect(bridgeContext?.movements).toEqual([expect.objectContaining({ context_key: BRIDGE_KEY, decision: null })])
    // Under an explicit Recovery request the squat's increase is the engine's hold.
    const recovery = await db.trainingContext!(users.a, scope({ recovery: true }))
    const recoveryContext = (recovery.ok ? recovery.value : null) as CompactTrainingContext | null
    expect(recoveryContext?.movements.find((movement) => movement.context_key === SQUAT_KEY)?.decision).toBeNull()
  }, TIMEOUT)

  it('serves the swap and section path the same read, scoped to its one section', async () => {
    const { swap, sent } = lookupAs(tokens.a)
    const accessory = sectionFixture('accessory', ['bulgarian-split-squat', 'glute-bridge', 'walking-lunges'])
    const read = await swap.trainingContext!(users.a, scope({ sections: [accessory] }))
    expect(read.ok).toBe(true)
    expect(sent).toHaveLength(1)
    const context = (read.ok ? read.value : null) as CompactTrainingContext | null
    expect(context?.movements.map((movement) => movement.context_key)).toEqual([SPLIT_SQUAT_KEY, BRIDGE_KEY])
  }, TIMEOUT)

  it('measures the lookup’s latency on its own, with the source commit, and claims nothing about it', async () => {
    const samples: number[] = []
    let rows = 0
    let bytes = 0
    for (let run = 0; run < 5; run += 1) {
      const { db, sent } = lookupAs(tokens.a)
      const started = performance.now()
      const read = await db.trainingContext!(users.a, scope())
      samples.push(Math.round(performance.now() - started))
      expect(read.ok).toBe(true)
      rows = sent[0].rows.length
      bytes = sent[0].bytes
    }
    const sorted = [...samples].sort((left, right) => left - right)
    const measurement = {
      measurement: 'TASK-013 prepared-context lookup on the disposable backend',
      commit: sourceCommit(),
      bound: PREPARED_CONTEXT_BOUND.version,
      lookupMs: { samples, min: sorted[0], median: sorted[2], max: sorted[4] },
      rowsRead: rows,
      responseBytes: bytes,
    }
    process.stdout.write(`${JSON.stringify(measurement)}\n`)
    // Recorded, not judged: each read completed inside the lookup's own time bound.
    expect(sorted[4]).toBeLessThan(PREPARED_CONTEXT_BOUND.lookupTimeoutMs)
  }, TIMEOUT)
})
