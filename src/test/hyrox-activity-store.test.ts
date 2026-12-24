import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { appAuthClients } from '../app/auth-client'
import { savedStrengthWorkout } from '../app/hyrox/assignment'
import { loadActivities, withActivities } from '../app/hyrox/activity-access'
import { correctionRequest, saveActivity } from '../app/hyrox/activity-store'
import { completionRequest, refreshCompletion } from '../app/hyrox/completion'
import { draftOf, parseDetails, reconcile } from '../app/hyrox/details'
import { useActivities } from '../app/hyrox/useActivities'
import { ok } from '../state/errors'
import { replaceStrengthDetails } from '../state/hyrox/movement-data'
import { effectiveStrengthRevision, strengthRevision } from '../state/hyrox/recipes'
import { QueryClient, QueryClientContext } from '../state/query'
import type { HyroxActivity, HyroxTrack } from '../state/schemas'

const owner = crypto.randomUUID()
const other = crypto.randomUUID()
const key = 'hyrox-activities:' + owner
const id = crypto.randomUUID()
const day = '2026-12-01'
const component = { kind: 'run' as const, id: 'tempo', targetKm: 4, purpose: 'Tempo' }
const track: HyroxTrack = {
  id: crypto.randomUUID(), user_id: owner, revision: 3, paused: false, activation_date: day, time_zone: 'UTC',
  plan: { version: 1, contentRevision: 'test', preparedForStartDate: day, raceDate: day, days: [{ date: day, components: [component] }] },
}
const legacy = { note: 'Keep this', loads: [{ exercise: 'Press ?', load: 14, unit: 'kg' as const }] }
const lift: HyroxActivity = {
  user_id: owner, id, revision: 1, voided: false, component_id: null, track_id: null, planned: null,
  actual: { title: 'Mixed', date: '2026-11-25', modality: 'strength',
    recipe: { id: 'HXS-UPPER-A-30', contentRevision: 'draft-2026-12-21-bench-5x5', plannedMinutes: 30 },
    observations: { ...legacy, elapsedSeconds: 1510, hr: 145, effort: 'about_right', movements: [
      { exerciseId: 'bench', exercise: 'Press', equipment: 'barbell', sets: 3, unit: 'lb', load: 125, basis: 'total' },
      { exerciseId: 'row', exercise: 'Row', equipment: 'dumbbells', sets: 2, unit: 'kg', load: 15, basis: 'per hand' },
    ] } },
}
const request = { action: 'record' as const, mutationId: crypto.randomUUID(), userId: owner, id, actual: lift.actual }
const session = (id: string | null) => ok(id ? {
  user: { id, email: null }, accessToken: 'test', refreshToken: 'test', expiresAt: 1,
} : null)
let current: string | null
const fetch = vi.fn()
let cache: QueryClient

beforeEach(() => {
  current = owner
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test')
  vi.spyOn(appAuthClients().auth, 'getSession').mockImplementation(async () => session(current))
  vi.stubGlobal('fetch', fetch.mockReset())
  cache = new QueryClient()
  cache.setData(key, [])
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('AC-022 binds reads and mutations to the current owner and rejects a mismatched response', async () => {
  expect((await withActivities(owner, db => db.load(other))).ok).toBe(false)
  expect((await saveActivity(cache, owner, { ...request, userId: other })).ok).toBe(false)
  for (current of [null, other]) {
    expect((await loadActivities(owner)).ok).toBe(false)
    expect((await saveActivity(cache, owner, request)).ok).toBe(false)
  }
  expect(fetch).not.toHaveBeenCalled()
  current = owner
  fetch.mockResolvedValueOnce(Response.json([{ ...lift, user_id: other }]))
  expect((await loadActivities(owner)).ok).toBe(false)
})

it('drops an in-flight read on account change, including a delayed refresh after sign-out', async () => {
  fetch.mockImplementationOnce(async () => {
    current = other
    return Response.json([lift])
  })
  expect((await loadActivities(owner)).ok).toBe(false)
  current = owner
  fetch.mockResolvedValueOnce(Response.json({ mutationId: request.mutationId, replayed: true }))
    .mockImplementationOnce(async () => {
      current = null
      cache.clear()
      return Response.json([lift])
    })
  expect((await saveActivity(cache, owner, request)).ok).toBe(false)
  expect(cache.getState(key).status).toBe('loading')
})

it('replays the identical intent after lost acknowledgement and failed readback, publishing one activity', async () => {
  const replay = () => Response.json({ mutationId: request.mutationId, replayed: true })
  fetch.mockRejectedValueOnce(Error()).mockResolvedValueOnce(replay()).mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(replay()).mockResolvedValueOnce(Response.json([lift]))
  expect((await saveActivity(cache, owner, request)).ok).toBe(false)
  expect((await saveActivity(cache, owner, request)).ok).toBe(false)
  expect(await saveActivity(cache, owner, request)).toMatchObject({ ok: true, value: { row: lift, conflict: false } })
  expect(cache.getState(key)).toEqual({ status: 'ready', data: [lift] })
  expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST').map(([, init]) => JSON.parse(init.body)))
    .toEqual(Array(3).fill({ p_request: request }))
})

it('recovers the current revision and rebases a date-only edit over mixed movements and legacy fields', async () => {
  const draft = { ...draftOf(lift.actual), date: '2026-11-28' }
  const stale = correctionRequest(lift, parseDetails(lift.actual, draft))
  const actual = { ...lift.actual, observations: { ...lift.actual.observations, note: 'Corrected', movements: lift.actual.observations.movements?.slice(1) } }
  const latest = { ...lift, revision: 2, actual }
  fetch.mockResolvedValueOnce(Response.json({}, { status: 409 })).mockResolvedValueOnce(Response.json([latest]))
  expect(await saveActivity(cache, owner, stale)).toEqual(ok({ conflict: true, row: latest }))
  const { next, conflicts } = reconcile(lift.actual, draft, actual)
  expect(conflicts).toEqual([])
  const retry = correctionRequest(latest, parseDetails(actual, next))
  expect(retry).toMatchObject({ id, revision: 2, actual: { ...actual, date: draft.date } })
  expect(retry.mutationId).not.toBe(stale.mutationId)
  const saved = { ...latest, revision: 3, actual: retry.actual }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: retry.mutationId, replayed: false })).mockResolvedValueOnce(Response.json([saved]))
  expect(await saveActivity(cache, owner, retry)).toEqual(ok({ conflict: false, row: saved }))
  expect(() => correctionRequest({ ...latest, voided: true }, actual)).toThrow()
  expect(correctionRequest(latest, replaceStrengthDetails(actual, {})).actual)
    .toMatchObject({ strengthVersion: 1, observations: { hr: 145, loads: legacy.loads } })
})

it.each(['mi', 'km'] as const)('AC-023 preserves all five %s run metrics and keeps performed date distinct', unit => {
  const record = completionRequest({ owner, day, component, track, activities: [] }, 'Tempo', '2026-12-02')
  expect(record).toMatchObject({ link: { componentId: component.id, trackRevision: 3 }, actual: { date: '2026-12-02' } })
  const observations = { distance: 4, distanceUnit: unit, paceSeconds: 325.5, paceUnit: unit, hr: 149, cadenceSpm: 172, elapsedSeconds: 1302 }
  const actual = { title: 'Tempo', date: day, modality: 'run' as const, observations }
  const draft = draftOf(actual)
  expect(parseDetails(actual, draft)).toEqual(actual)
  const revised = { ...actual, observations: { ...observations, cadenceSpm: 171 } }
  const { next, conflicts } = reconcile(actual, { ...draft, cadence: '170' }, revised)
  expect(conflicts).toEqual(['cadence 171'])
  expect(parseDetails(revised, next).observations.cadenceSpm).toBe(170)
  const clear = parseDetails(actual, { ...draft, cadence: '' })
  expect(correctionRequest({ ...lift, actual }, clear).actual.summaryVersion).toBe(2)
  expect(() => parseDetails(actual, { ...draft, cadence: '1.5' })).toThrow()
})

it('rejects unreviewed input before transport', async () => {
  for (const extra of [{ file: new Blob() }, { image: new Uint8Array([1]) }, { screenshot: 'blob:test' },
    { rawText: 'unreviewed' }, { ocr: { hr: 130 } }, { splits: [123] }]) {
    const actual = { ...lift.actual, observations: { ...lift.actual.observations, ...extra } }
    expect((await saveActivity(cache, owner, { ...request, actual })).ok).toBe(false)
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('expires the last owner view, keeps unrelated data and fetches anew after account switch and sign-in', async () => {
  cache.setData(key, [lift])
  cache.setData('unrelated', 42)
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientContext.Provider, { value: cache }, children)
  const first = renderHook(() => useActivities(owner), { wrapper })
  const view = renderHook(id => useActivities(id), { initialProps: String(owner), wrapper })
  first.unmount()
  expect(view.result.current.state).toEqual({ status: 'ready', data: [lift] })
  current = other
  fetch.mockResolvedValueOnce(Response.json([]))
  view.rerender(other)
  await waitFor(() => expect(view.result.current.state).toEqual({ status: 'ready', data: [] }))
  expect(cache.getState(key).status).toBe('loading')
  expect(cache.getState('unrelated')).toEqual({ status: 'ready', data: 42 })
  current = null
  view.rerender('')
  expect(cache.getState('hyrox-activities:' + other).status).toBe('loading')
  current = owner
  fetch.mockResolvedValueOnce(Response.json([{ ...lift, revision: 2 }]))
  view.rerender(owner)
  await waitFor(() => expect(view.result.current.state).toMatchObject({ status: 'ready', data: [{ revision: 2 }] }))
  view.unmount()
})

it('targets only the selected occurrence through checkoff, void and restore, preserving performed date', async () => {
  const entry = { track, owner, component, activities: [], day }
  const record = completionRequest(entry, 'Tempo', '2026-11-29')
  if (record.action !== 'record') throw Error('Expected record')
  expect(record.link).toEqual({ trackId: track.id, trackRevision: 3, componentId: component.id, source: 'planned' })
  const active: HyroxActivity = { ...lift, id: record.id, actual: record.actual, component_id: component.id, track_id: track.id,
    planned: { date: day, component, contentRevision: 'test', source: 'planned' } }
  const undo = completionRequest({ ...entry, credit: active }, 'Tempo')
  const voided = { ...active, revision: 2, voided: true }
  const restore = completionRequest({ ...entry, activities: [voided] }, 'Tempo')
  expect(undo).toMatchObject({ action: 'void', id: active.id, revision: 1 })
  expect(restore).toMatchObject({ action: 'restore', id: active.id, revision: 2 })
  for (const [intent, row] of [[record, active], [undo, voided], [restore, { ...active, revision: 3 }]] as const) {
    fetch.mockResolvedValueOnce(Response.json({ mutationId: intent.mutationId, replayed: false }))
      .mockResolvedValueOnce(Response.json([row]))
    expect(await saveActivity(cache, owner, intent)).toEqual(ok({ row, conflict: false }))
    expect(JSON.parse(fetch.mock.calls.at(-2)?.[1].body)).toEqual({ p_request: intent })
  }
  expect(() => completionRequest({ ...entry, credit: { ...active, user_id: other } }, 'Tempo')).toThrow()
  expect(() => completionRequest({ ...entry, component: { ...component, id: 'forged' } }, 'Tempo')).toThrow()
})

it('reloads a legacy date-only correction without losing extensions and reports a superseded receipt', async () => {
  const { recipe, observations, ...fields } = lift.actual
  const { movements, effort, hr, ...oldObservations } = observations
  const actual = { ...fields, observations: oldObservations, date: '2026-11-27' }
  const old = correctionRequest(lift, actual)
  const persisted = { ...lift, revision: 3, actual, strength_extension: { recipe, effort, movements }, summary_extension: { hr } }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: old.mutationId, replayed: true })).mockResolvedValueOnce(Response.json([persisted]))
  expect(await saveActivity(cache, owner, old)).toEqual(ok({
    row: { ...lift, revision: 3, actual: { ...lift.actual, date: actual.date } }, conflict: true,
  }))
  expect(JSON.parse(fetch.mock.calls[0][1].body).p_request.actual).toEqual(actual)
})

it.each(['mi', 'km'] as const)('loads %s pre-plan run metrics after a fresh login and a legacy note edit', async unit => {
  const fields = { hr: 150, elapsedSeconds: 1820, distance: 5, distanceUnit: unit, paceSeconds: 364, paceUnit: unit }
  const actual = { title: 'Tempo', date: '2026-11-29', modality: 'run' as const, observations: { ...fields, cadenceSpm: 171 } }
  const record = { ...request, actual }
  const row = { ...lift, actual: { ...actual, observations: fields }, summary_extension: { cadenceSpm: 171 } }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: record.mutationId, replayed: false }))
    .mockResolvedValueOnce(Response.json([row]))
  expect(await saveActivity(cache, owner, record)).toEqual(ok({ row: { ...lift, actual }, conflict: false }))
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ p_request: record })
  current = null
  cache.clear()
  expect((await loadActivities(owner)).ok).toBe(false)
  current = owner
  const older = { ...row.actual, observations: { ...fields, note: 'Legacy note edit' } }
  fetch.mockResolvedValueOnce(Response.json([{ ...row, revision: 2, actual: older }]))
  expect(await loadActivities(owner)).toEqual(ok([{ ...lift, revision: 2,
    actual: { ...actual, observations: { ...actual.observations, note: 'Legacy note edit' } } }]))
})

it('never publishes an older read over a concurrent correction', async () => {
  const newer = { ...lift, revision: 2, actual: { ...lift.actual, date: day } }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: request.mutationId, replayed: true }))
    .mockImplementationOnce(async () => {
      cache.setData(key, [newer])
      return Response.json([lift])
    })
    .mockResolvedValueOnce(Response.json([newer]))
  expect(await saveActivity(cache, owner, request)).toEqual(ok({ row: newer, conflict: true }))
  expect(cache.getState(key)).toEqual({ status: 'ready', data: [newer] })
})

it('requires the confirmed row to carry the explicit link, never a match inferred from the date', async () => {
  const link = { trackId: track.id, trackRevision: 3, componentId: 'lift', source: 'outside' as const }
  const outside = { ...request, link }
  const linked = { ...lift, component_id: 'lift', track_id: track.id, planned: { date: day, source: link.source,
    contentRevision: 'test', component: { id: 'lift', kind: 'workout', sessionKind: 'strength', strengthId: 'HXS-UPPER-A-30',
      focus: 'upper', variant: 'A', chosenMinutes: 30 } } }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: request.mutationId, replayed: false }))
    .mockResolvedValueOnce(Response.json([lift]))
    .mockResolvedValueOnce(Response.json({ mutationId: request.mutationId, replayed: true }))
    .mockResolvedValueOnce(Response.json([linked]))
  expect((await saveActivity(cache, owner, outside)).ok).toBe(false)
  expect(cache.getState(key)).toEqual({ status: 'ready', data: [] })
  expect(await saveActivity(cache, owner, outside)).toEqual(ok({ row: linked, conflict: false }))
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ p_request: outside })
})

it('reopens the effective 5 × 5 checkoff on its performed date without inventing completed sets', async () => {
  const strength = { id: 'lift', kind: 'workout', sessionKind: 'strength', strengthId: 'HXS-UPPER-A-30',
    focus: 'upper', variant: 'A', chosenMinutes: 30, doseOverrides: { mainSetsCap: 1 } } as const
  const plan = { ...track.plan, contentRevision: strengthRevision, days: [{ date: day, components: [strength] }] }
  const entry = { owner, track: { ...track, plan }, day, component: strength, activities: [] }
  const performed = '2026-12-02'
  const record = completionRequest(entry, 'Upper', performed)
  if (record.action !== 'record') throw Error('Expected a new checkoff')
  const recipe = { id: strength.strengthId, contentRevision: effectiveStrengthRevision, plannedMinutes: 30 }
  expect(record.actual).toEqual({ title: 'Upper', modality: 'strength', date: performed, recipe, observations: {} })
  const planned = { date: day, source: 'planned', contentRevision: strengthRevision,
    component: strength, contentId: strength.strengthId, doseOverrides: strength.doseOverrides }
  const stored = { ...lift, id: record.id, component_id: strength.id, track_id: track.id, planned,
    actual: { title: 'Upper', modality: 'strength', date: performed, observations: {} }, strength_extension: { recipe } }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: record.mutationId, replayed: false }))
    .mockResolvedValueOnce(Response.json([stored]))
  const saved = await saveActivity(cache, owner, record)
  if (!saved.ok || !saved.value.row) throw Error('Expected a saved activity')
  const { row } = saved.value
  expect(row.planned).toEqual(planned)
  expect(row.actual).toEqual(record.actual)
  expect(savedStrengthWorkout(row)?.main[0]).toMatchObject({ sets: 5, reps: '5' })
  const correction = parseDetails(row.actual, { ...draftOf(row.actual), note: 'Reviewed' })
  expect(correction).toEqual({ ...record.actual, observations: { note: 'Reviewed' } })
})

it('refreshes duration-edit heads in place and drops a response after owner change', async () => {
  fetch.mockResolvedValueOnce(Response.json([lift])).mockImplementationOnce(async () => {
    current = other
    return Response.json([{ ...lift, revision: 2 }])
  })
  expect(await refreshCompletion(cache, owner)).toEqual([lift])
  expect(await refreshCompletion(cache, owner)).toBeUndefined()
  expect(cache.getState(key)).toEqual({ status: 'ready', data: [lift] })
})
