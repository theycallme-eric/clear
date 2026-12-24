import { expect, it, vi } from 'vitest'
import { createSupabaseClient } from '../data/supabase'
import { weightStore } from '../data/hyrox-weight-store'
import { ErrorCode } from '../state/errors'

const owner = crypto.randomUUID()
const insert = { action: 'insert', userId: owner, date: '2028-02-29', amount: 71.235, unit: 'kg' } as const
const row = { user_id: owner, measured_on: insert.date, amount: insert.amount, unit: insert.unit,
  revision: 1, updated_at: '2028-02-29T23:12:00+00:00' }

function setup() {
  const fetch = vi.fn()
  const client = createSupabaseClient({ url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch })
  return { fetch, store: weightStore(client) }
}

it('retries the same insert, preserves the returned revision and sends corrections only with a version', async () => {
  const { fetch, store } = setup()
  const correction = { ...insert, action: 'correct', revision: 1, amount: 157.875, unit: 'lb' } as const
  const updated = { ...row, revision: 2, amount: correction.amount, unit: correction.unit }
  fetch.mockRejectedValueOnce(new Error('lost reply')).mockResolvedValueOnce(Response.json(row))
    .mockResolvedValueOnce(Response.json(updated)).mockResolvedValueOnce(Response.json({}, { status: 409 }))
  expect((await store.save(insert)).ok).toBe(false)
  expect(await store.save(insert)).toEqual({ ok: true, value: row })
  expect(await store.save(correction)).toEqual({ ok: true, value: updated })
  expect(await store.save(correction)).toMatchObject({ ok: false, error: { code: ErrorCode.PERSISTENCE_CONFLICT } })
  expect(fetch.mock.calls.map(([url, init]) => [new URL(url).pathname, JSON.parse(init.body)])).toEqual(
    [insert, insert, correction, correction].map(p_request => ['/rest/v1/rpc/save_body_weight', { p_request }]))
})

it('rejects bad civil dates, units, amounts and implicit corrections before transport', async () => {
  const { fetch, store } = setup()
  for (const patch of [{ action: 'correct' }, { action: 'correct', revision: 1.2 }, { revision: 1 },
    { date: '2027-02-29' }, { unit: 'oz' }, { amount: 0 }, { amount: -1 }, { amount: Infinity }]) {
    expect((await store.save(Object.assign({}, insert, patch))).ok).toBe(false)
  }
  for (const range of [{ from: '2028-02-30' }, { from: '2028-02-29', to: '2028-01-01' }]) {
    expect((await store.load(owner, range)).ok).toBe(false)
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('uses inclusive ordered keyset pages, including short pages, with no partial result on a later fault', async () => {
  const { fetch, store } = setup()
  const last = { ...row, measured_on: '2028-03-01', amount: 155.01, unit: 'lb' }
  const range = { from: row.measured_on, to: last.measured_on }
  fetch.mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json({}, { status: 503 }))
  expect((await store.load(owner, range)).ok).toBe(false)
  fetch.mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json([last]))
  expect(await store.load(owner, range)).toEqual({ ok: true, value: [row, last] })
  expect(fetch.mock.calls.map(([url, init]) => [new URL(url).pathname, JSON.parse(init.body)])).toEqual(
    [undefined, insert.date, undefined, insert.date].map(after => ['/rest/v1/rpc/read_body_weights',
      { p_request: { userId: owner, ...range, after } }]))
  fetch.mockResolvedValueOnce(Response.json([]))
  expect(await store.load(owner)).toEqual({ ok: true, value: [] })
})

it('rejects foreign, malformed, unordered and out-of-range pages and mismatched acknowledgements', async () => {
  const { fetch, store } = setup()
  for (const patch of [{ user_id: crypto.randomUUID() }, { measured_on: '2028-03-01' }, { revision: 0 },
    { updated_at: '' }, { amount: -1 }, { unit: 'oz' }]) {
    fetch.mockResolvedValueOnce(Response.json([{ ...row, ...patch }])).mockResolvedValueOnce(Response.json({ ...row, ...patch }))
    expect((await store.load(owner, { to: insert.date })).ok).toBe(false)
    expect((await store.save(insert)).ok).toBe(false)
  }
  fetch.mockResolvedValueOnce(Response.json([row, row]))
  expect((await store.load(owner)).ok).toBe(false)
})

it('guards each operation across sign-out and account changes', async () => {
  const { appAuthClients } = await import('../app/auth-client')
  const { loadWeights, saveWeight } = await import('../app/hyrox/weight-access')
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  let current: string | null = null
  try {
    vi.spyOn(appAuthClients().auth, 'getSession').mockImplementation(async () => ({ ok: true, value: current ? {
      user: { id: current, email: null }, accessToken: 'test', refreshToken: 'test', expiresAt: 1,
    } : null }))
    for (current of [null, crypto.randomUUID()]) {
      expect((await loadWeights(owner)).ok).toBe(false)
      expect((await saveWeight(insert)).ok).toBe(false)
    }
    expect(fetch).not.toHaveBeenCalled()
    current = owner
    fetch.mockImplementationOnce(async () => {
      current = null
      return Response.json(row)
    })
    expect(await saveWeight(insert)).toMatchObject({ ok: false, error: { code: ErrorCode.AUTH_UNAUTHORIZED } })
    current = owner
    fetch.mockResolvedValueOnce(Response.json([row]))
    expect(await loadWeights(owner, { to: insert.date })).toEqual({ ok: true, value: [row] })
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})

it('reads all-time history to exhaustion with no gaps across two full pages', async () => {
  const { fetch, store } = setup()
  const history = Array.from({ length: 501 }, (_, day) => ({
    ...row, measured_on: new Date(Date.UTC(2025, 0, 1 + day)).toISOString().slice(0, 10),
  }))
  for (const page of [history.slice(0, 250), history.slice(250, 500), history.slice(500), []]) {
    fetch.mockResolvedValueOnce(Response.json(page))
  }
  expect(await store.load(owner)).toEqual({ ok: true, value: history })
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body).p_request.after)).toEqual(
    [undefined, history[249].measured_on, history[499].measured_on, history[500].measured_on])
})

it('never acknowledges a different amount, valid but different unit, or an unadvanced correction', async () => {
  const { fetch, store } = setup()
  for (const patch of [{ amount: 68.123 }, { unit: 'lb' }, { revision: 1 }]) {
    fetch.mockResolvedValueOnce(Response.json({ ...row, revision: 2, ...patch }))
    expect((await store.save({ ...insert, action: 'correct', revision: 1 })).ok).toBe(false)
  }
})
