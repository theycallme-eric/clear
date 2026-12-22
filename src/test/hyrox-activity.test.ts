import { expect, it, vi } from 'vitest'
import { createSupabaseClient } from '../data/supabase'
import { hyroxActivities } from '../data/hyrox-activity'

const catalog = { revision: 'trusted', strength: [], hybrid: [] }
const request = { userId: crypto.randomUUID(), mutationId: crypto.randomUUID(), id: crypto.randomUUID(),
  action: 'record' as const, actual: { date: '2028-02-29', title: 'Walk', modality: 'other' as const, observations: {} } }
function setup() {
  const fetch = vi.fn()
  const client = createSupabaseClient({ url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch })
  return { fetch, activities: hyroxActivities(client, catalog) }
}

it('HYROX activity retries exactly the same intent and requires a matching acknowledgement', async () => {
  const { fetch, activities } = setup()
  fetch.mockResolvedValueOnce(Response.json({ mutationId: crypto.randomUUID(), replayed: false }))
    .mockResolvedValueOnce(Response.json({ mutationId: request.mutationId, replayed: true }))
  expect((await activities.save(request)).ok).toBe(false)
  expect(await activities.save(request)).toMatchObject({ ok: true, value: { replayed: true } })
  for (const [, init] of fetch.mock.calls) expect(JSON.parse(init.body)).toEqual({ p_request: request })
})

it('HYROX activity rejects invalid measurements before JSON serialization and untrusted edits', async () => {
  const { fetch, activities } = setup()
  for (const observations of [{ elapsedSeconds: Infinity }, { hr: 0.5 }, { distance: 1 },
    { loads: [{ exercise: 'press', load: -1, unit: 'kg' as const }] }]) {
    expect((await activities.save({ ...request, actual: { ...request.actual, observations } })).ok).toBe(false)
  }
  const date = request.actual.date
  expect((await activities.save({ action: 'edit', mutationId: request.mutationId, userId: request.userId,
    trackId: request.id, trackRevision: 1, voids: [{ id: request.id, revision: 1 }],
    plan: { version: 1, contentRevision: 'unknown', preparedForStartDate: date, raceDate: date,
      days: [{ date, components: [{ id: 'event', kind: 'workout', sessionKind: 'race' }] }] } })).ok).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it('HYROX activity accepts standalone seconds per km or mile only on runs', async () => {
  const { fetch, activities } = setup()
  const run = { ...request.actual, modality: 'run' as const }
  for (const paceUnit of ['km', 'mi'] as const) {
    const observations = { paceSeconds: 310.5, paceUnit }
    fetch.mockResolvedValueOnce(Response.json({ mutationId: request.mutationId, replayed: false }))
    expect((await activities.save({ ...request, actual: { ...run, observations } })).ok).toBe(true)
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body).p_request.actual.observations).toEqual(observations)
    expect((await activities.save({ ...request, actual: { ...request.actual, observations } })).ok).toBe(false)
  }
  for (const observations of [{ paceSeconds: 300 }, { paceUnit: 'km' as const },
    { paceSeconds: 0, paceUnit: 'mi' as const }, { paceSeconds: Infinity, paceUnit: 'km' as const }]) {
    expect((await activities.save({ ...request, actual: { ...run, observations } })).ok).toBe(false)
  }
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('HYROX activity returns voided observations and fails closed on malformed history', async () => {
  const { fetch, activities } = setup()
  const row = { user_id: request.userId, id: request.id, revision: 2, voided: true, actual: request.actual,
    component_id: null, track_id: null, planned: null }
  fetch.mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json([{ ...row, actual: null }]))
  expect(await activities.load(request.userId)).toMatchObject({ ok: true, value: [row] })
  expect((await activities.load(request.userId)).ok).toBe(false)
})
