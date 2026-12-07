/**
 * The backend integration tests' read-retrying transport: reads only, as the
 * product's `read-retry.ts` retries them, never a write and never a 4xx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAdminClient } from '../../scripts/e2e/client.mjs'
import { retryingAdminFetch } from './retrying-admin-fetch'

const BASE = 'https://backend.invalid'
const noPause = { sleep: async () => undefined }

/** A server that answers each request from a queue of statuses (or a dropped connection). */
function server(...answers: (number | 'drop')[]) {
  const seen: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`)
    const answer = answers.shift() ?? 200
    if (answer === 'drop') throw new TypeError('connection reset')
    return answer === 200 ? Response.json(null) : Response.json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: answer })
  })
  return seen
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('retryingAdminFetch', () => {
  it('retries session_as_performed and table reads through a cancelled statement, a gateway error or a dropped connection', async () => {
    const seen = server(500, 'drop', 200)
    const fetch = retryingAdminFetch([], noPause)
    const response = await fetch(`${BASE}/rest/v1/rpc/session_as_performed`, { method: 'POST', body: '{}' })
    expect(response.status).toBe(200)
    expect(seen).toEqual(Array(3).fill('POST /rest/v1/rpc/session_as_performed'))

    const read = server(503, 200)
    expect((await retryingAdminFetch([], noPause)(`${BASE}/rest/v1/workout_sessions?select=*`)).status).toBe(200)
    expect(read).toHaveLength(2)
  })

  it('retries a named read-only RPC the same way, and gives up after three tries with the last answer', async () => {
    const seen = server(500, 500, 500, 200)
    const response = await retryingAdminFetch(['anchor_evidence'], noPause)(`${BASE}/rest/v1/rpc/anchor_evidence`, { method: 'POST', body: '{}' })
    expect(response.status).toBe(500)
    expect(seen).toHaveLength(3)
  })

  it('never retries a write, an unnamed RPC or a 4xx', async () => {
    for (const [path, method] of [
      ['/rest/v1/rpc/persist_session', 'POST'],
      ['/rest/v1/rpc/anchor_evidence', 'POST'],
      ['/rest/v1/training_contexts', 'POST'],
      ['/rest/v1/training_contexts?id=eq.x', 'PATCH'],
      ['/rest/v1/training_contexts?id=eq.x', 'DELETE'],
    ] as const) {
      const seen = server(500, 200)
      expect((await retryingAdminFetch([], noPause)(`${BASE}${path}`, { method, body: '{}' })).status, `${method} ${path}`).toBe(500)
      expect(seen, `${method} ${path}`).toHaveLength(1)
    }
    const refused = server(401, 200)
    expect((await retryingAdminFetch(['session_snapshot'], noPause)(`${BASE}/rest/v1/rpc/session_snapshot`, { method: 'POST' })).status).toBe(401)
    expect(refused).toHaveLength(1)
  })

  it('carries through the harness admin client: its rpcAs and selectAs reads retry, its writes do not', async () => {
    const admin = createAdminClient({ url: BASE, anonKey: 'anon', serviceRoleKey: 'service', fetch: retryingAdminFetch(['anchor_evidence'], noPause) })
    const seen = server(500, 200, 500, 200, 500, 200)
    expect((await admin.rpcAs('session_as_performed', { p_session_id: 'x' }, 'token')).status).toBe(200)
    expect((await admin.selectAs('exercise_set_logs', { id: 'eq.x' }, 'token')).status).toBe(200)
    expect((await admin.rpcAs('anchor_evidence', { p_user_id: 'x' }, 'token')).status).toBe(200)
    expect(seen).toHaveLength(6)
    const write = server(500)
    expect((await admin.insertAs('training_contexts', {}, 'token')).status).toBe(500)
    expect(write).toHaveLength(1)
  })
})
