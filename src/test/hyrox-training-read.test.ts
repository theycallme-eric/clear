import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { appAuthClients } from '../app/auth-client'
import { actual as outsideActual, blank } from '../app/hyrox/outside-activity'
import { activityKey, saveActivity } from '../app/hyrox/activity-store'
import { loadTraining, trainingKey, useTrainingRead } from '../app/hyrox/training-read'
import { ok } from '../state/errors'
import { historyQueryKey } from '../state/history-queries'
import { projectTraining } from '../state/hyrox/training'
import { QueryClient, QueryClientContext } from '../state/query'
import { restDayIndex } from '../state/rest-days'
import type { HyroxActivity, HyroxActivityMutation } from '../state/schemas'
import { streakQueryKey } from '../state/summary-queries'
import { snapshotFixture } from './workout-double'

const owner = crypto.randomUUID()
const peer = crypto.randomUUID()
const id = crypto.randomUUID()
const track = crypto.randomUUID()
const clock = { now: new Date('2027-01-05T05:30:00Z'), timeZone: 'America/New_York' }
const run: HyroxActivity = {
  id, revision: 1, user_id: owner, voided: false, track_id: null, component_id: null, planned: null,
  actual: { title: 'Tempo', date: '2026-12-31', modality: 'run', observations: {} },
}
const linked: HyroxActivity = {
  ...run, track_id: track, component_id: 'tempo',
  planned: { source: 'planned', date: '2027-01-04', contentRevision: 'test',
    component: { kind: 'run', id: 'tempo', purpose: 'Tempo', targetKm: 4 } },
}
function clear(completed_at: string, sessionId: string = id) {
  return { ...snapshotFixture({ userId: owner, sessionId }).session, completed_at, counts_for_streak: true }
}

it('AC-050 separates the scheduled week from the performed year, preserving identities and source links', () => {
  const lift: HyroxActivity = { ...linked, id: crypto.randomUUID(), component_id: 'class',
    planned: { source: 'outside', date: '2027-01-04', contentRevision: 'test',
      component: { kind: 'workout', id: 'class', sessionKind: 'external', title: 'Class', lifting: true } },
    actual: { ...run.actual, modality: 'strength' } }
  const previous = { ...run, id: crypto.randomUUID(), actual: { ...run.actual, date: '2026-12-01' } }
  const session = clear('2027-01-01T04:59:59Z')
  const data = projectTraining({ activities: [previous, linked, lift, linked], sessions: [session, session] }, clock)
  expect(data.entries).toHaveLength(4)
  expect(new Set(data.entries.map(e => e.key)).size).toBe(4)
  expect(data.entries.at(-1)?.row).toEqual(previous)
  expect(data.entries.map(e => e.path)).toEqual(expect.arrayContaining([
    '/history/' + id, '/hyrox/day/2027-01-04', '/hyrox/day/2026-12-01',
  ]))
  expect(data.trainedDays).toEqual(new Set(['2026-12-31', '2026-12-01']))
  expect(data.credits).toEqual(expect.arrayContaining([
    expect.objectContaining({ trackId: track, componentId: 'tempo', date: '2027-01-04', kind: 'run' }),
    expect.objectContaining({ trackId: track, componentId: 'class', date: '2027-01-04', kind: 'workout' }),
  ]))
  expect(data.credits).toHaveLength(2)
})

it('AC-050 keeps named Other work with blank details, and distinguishes notes from logged measurements', () => {
  function outside(day: string, fields: Partial<ReturnType<typeof blank>>) {
    const actual = outsideActual({ ...blank(day), title: 'Swimming', ...fields })
    if (typeof actual === 'string') throw Error(actual)
    return { ...run, id: crypto.randomUUID(), actual }
  }
  const swim = outside('2027-01-05', {})
  const passive = outside('2027-01-02', { note: 'Pool closed' })
  const timed = outside('2027-01-04', { minutes: '20', note: 'Easy' })
  const loaded = outside('2027-01-03', { title: 'Carries', note: 'Outdoors',
    loads: [{ exercise: 'Carry', load: '25', unit: 'kg' }] })
  expect(swim.actual).toMatchObject({ modality: 'other', observations: {} })
  const data = projectTraining({ activities: [swim, swim, timed, passive, loaded], sessions: [] }, clock)
  expect(data.entries.map(entry => entry.row)).toEqual([swim, timed, loaded])
  expect(data.activities).toEqual([swim, timed, loaded])
  expect(data.credits).toEqual([])
  expect(data.streak.trainingDays).toEqual(['2027-01-05', '2027-01-04', '2027-01-03'])
  expect(data.trainedDays).toEqual(new Set(data.streak.trainingDays))
})

it('AC-050 drops superseded, future, voided, passive and unstarted records before deriving credit', () => {
  const note: HyroxActivity = { ...run, id: crypto.randomUUID(),
    actual: { ...run.actual, modality: 'other', observations: { note: 'Recovery' } } }
  const data = projectTraining({ activities: [
    { ...linked, revision: 2, voided: true }, linked, note,
    { ...run, id: crypto.randomUUID(), actual: { ...run.actual, date: '2027-01-06' } },
  ], sessions: [{ ...clear('2026-12-30T20:00:00Z'), started_at: null, completed_at: null },
    clear('2027-01-05T05:31:00Z', crypto.randomUUID())] }, clock)
  expect(data.entries).toEqual([])
  expect(data.credits).toEqual([])
  expect(data.trainedDays.size).toBe(0)
})

it.each([
  ['2026-03-08T04:59:59Z', '2026-03-09T04:00:00Z', '2026-03-07', '2026-03-08', '2026-03-09'],
  ['2026-11-01T03:59:59Z', '2026-11-02T05:00:00Z', '2026-10-31', '2026-11-01', '2026-11-02'],
])('AC-050 walks local dates across DST from %s', (first, last, before, change, after) => {
  const data = projectTraining({
    activities: [{ ...run, actual: { ...run.actual, date: change } }],
    sessions: [clear(first), clear(last, crypto.randomUUID())],
  }, { ...clock, now: new Date(last) })
  expect(data.streak.trainingDays).toEqual([after, change, before])
})

it('AC-051 keeps CLEAR flags, rest bridges, pauses and the consecutive rest limit', () => {
  const rows = { activities: [run], sessions: [
    { ...clear('2027-01-01T12:00:00Z'), counts_for_streak: false },
    clear('2027-01-04T05:00:00Z', crypto.randomUUID()),
  ] }
  const marks = restDayIndex([{ day: '2027-01-01', reason: 'rest' },
    { day: '2027-01-02', reason: 'injury' }, { day: '2027-01-03', reason: 'rest' }])
  expect(projectTraining(rows, clock).streak.days).toBe(1)
  expect(projectTraining(rows, { ...clock, marks }).streak.trainingDays).toEqual(['2027-01-04', '2026-12-31'])
  const week = restDayIndex(Array.from({ length: 7 }, (_, i) => ({ day: '2027-01-0' + (i + 1), reason: 'rest' })))
  expect(projectTraining({ activities: [run], sessions: [] },
    { ...clock, now: new Date('2027-01-08T12:00Z'), marks: week }).streak.days).toBe(0)
})

let user: string | null
let cache: QueryClient
const transport = vi.fn()
beforeEach(() => {
  user = owner
  cache = new QueryClient()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test')
  vi.spyOn(appAuthClients().auth, 'getSession').mockImplementation(async () => ok(user ? {
    user: { id: user, email: null }, accessToken: 'test', refreshToken: 'test', expiresAt: 1,
  } : null))
  vi.stubGlobal('fetch', transport.mockReset())
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('AC-051 rejects signed-out, mismatched and switched accounts, including changes during the final page', async () => {
  user = null
  expect((await loadTraining(owner)).ok).toBe(false)
  user = peer
  expect((await loadTraining(owner)).ok).toBe(false)
  expect(transport).not.toHaveBeenCalled()
  user = owner
  transport.mockImplementation(async (url: string) => Response.json(String(url).includes('workout_sessions')
    ? [{ ...clear('2026-12-01T12:00Z'), user_id: peer }] : []))
  expect((await loadTraining(owner)).ok).toBe(false)
  transport.mockImplementation(async () => { user = peer; return Response.json([]) })
  expect((await loadTraining(owner)).ok).toBe(false)
})

it('AC-051 retries both paged sources atomically, releases stale accounts and never queries weight or notes', async () => {
  const sessions = Array.from({ length: 251 }, () => clear('2026-12-03T05:00:00Z', crypto.randomUUID()))
  const activities = Array.from({ length: 251 }, () => ({ ...run, id: crypto.randomUUID() }))
  let fail = 'hyrox_activities'
  transport.mockImplementation(async (url: string) => {
    const { searchParams: p, pathname } = new URL(url)
    const offset = Number(p.get('offset'))
    if (offset && fail && pathname.endsWith(fail)) return Response.json({}, { status: 500 })
    const records = pathname.endsWith('workout_sessions') ? sessions : activities
    return Response.json(user === peer ? [] : records.slice(offset, offset + Number(p.get('limit'))))
  })
  const { result, rerender, unmount } = renderHook((account: string) => useTrainingRead(account, clock), {
    initialProps: String(owner), wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientContext.Provider, { value: cache }, children),
  })
  for (const source of ['workout_sessions', '']) {
    await waitFor(() => expect(result.current.state.status).toBe('error'))
    expect(result.current.state).not.toHaveProperty('data')
    fail = source
    act(() => result.current.refetch())
  }
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  if (result.current.state.status === 'ready') expect(result.current.state.data.entries).toHaveLength(502)
  expect(transport.mock.calls.every(([url]) => /\/(workout_sessions|hyrox_activities)\?/.test(String(url)))).toBe(true)
  user = peer
  rerender(peer)
  expect(result.current.state.status).toBe('loading')
  await waitFor(() => expect(result.current.state).toMatchObject({ status: 'ready', data: { entries: [] } }))
  expect(cache.getState(trainingKey(owner)).status).toBe('loading')
  unmount()
})

it.each(['record', 'correct', 'void', 'restore'] as const)('AC-051 %s invalidates every owner projection and preserves the peer', async action => {
  const common = { id, userId: owner, mutationId: crypto.randomUUID() }
  const actual = { ...run.actual, date: '2027-01-05' }
  const request: Exclude<HyroxActivityMutation, { action: 'edit' }> = action === 'record'
    ? { ...common, action, actual, link: { source: 'planned', componentId: 'tempo', trackId: track, trackRevision: 1 } }
    : action === 'correct' ? { ...common, action, actual, revision: 1 } : { ...common, action, revision: 1 }
  const keys = [trainingKey(owner), historyQueryKey(owner, 1), historyQueryKey(owner, 2), streakQueryKey(owner, 'rest')]
  keys.forEach(key => cache.setData(key, 'old'))
  cache.setData(trainingKey(peer), 'untouched')
  cache.setData(activityKey(owner), [linked])
  const head = { ...linked, actual, revision: action === 'record' ? 1 : 2, voided: action === 'void' }
  transport.mockResolvedValueOnce(Response.json({ mutationId: common.mutationId, replayed: false }))
    .mockResolvedValueOnce(Response.json([head]))
  expect(await saveActivity(cache, owner, request)).toMatchObject({ ok: true, value: { row: head } })
  keys.forEach(key => expect(cache.getState(key).status).toBe('loading'))
  expect(cache.getState(trainingKey(peer))).toMatchObject({ data: 'untouched' })
  expect(projectTraining({ activities: action === 'record' ? [head] : [head, linked], sessions: [] }, clock).trainedDays)
    .toEqual(new Set(action === 'void' ? [] : [actual.date]))
})

it('AC-051 restarts a mounted read invalidated mid-page and ignores the obsolete response', async () => {
  let complete!: (response: Response) => void
  const oldPage = new Promise<Response>(resolve => { complete = resolve })
  transport.mockImplementationOnce(() => oldPage)
    .mockImplementation(async (url: string) => Response.json(String(url).includes('workout_sessions') ? [] : [run]))
  const { result, unmount } = renderHook(() => useTrainingRead(owner, clock), {
    wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientContext.Provider, { value: cache }, children),
  })
  await waitFor(() => expect(transport).toHaveBeenCalledOnce())
  act(() => cache.invalidate(trainingKey(owner)))
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  await act(async () => complete(Response.json([clear('2026-12-03T05:00:00Z')])))
  expect(result.current.state).toMatchObject({ status: 'ready', data: { entries: [{ source: 'hyrox' }] } })
  unmount()
})

it('AC-051 invalidates old projections even if a confirmed undo cannot be read back', async () => {
  cache.setData(activityKey(owner), [linked])
  cache.setData(trainingKey(owner), { sessions: [], activities: [linked] })
  const mutationId = crypto.randomUUID()
  transport.mockResolvedValueOnce(Response.json({ mutationId, replayed: false })).mockRejectedValueOnce(Error())
  expect((await saveActivity(cache, owner, {
    action: 'void', userId: owner, id, revision: 1, mutationId,
  })).ok).toBe(false)
  expect(cache.getState(trainingKey(owner)).status).toBe('loading')
})
