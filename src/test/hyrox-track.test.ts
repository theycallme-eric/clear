import { expect, it, vi } from 'vitest'
import { createSupabaseClient } from '../data/supabase'
import { hyroxTracks, previewTrack, trackStatus } from '../data/hyrox-track'

const catalog = { revision: 'synthetic', strength: [], hybrid: [] }
const date = '2028-03-09'
const instant = new Date('2028-03-10T04:59:00Z')
const plan = { version: 1, contentRevision: catalog.revision, preparedForStartDate: date, raceDate: date,
  days: [{ date, components: [{ id: 'event', kind: 'workout', sessionKind: 'race' }] }] }
const zone = 'America/New_York'
const row = { id: crypto.randomUUID(), user_id: crypto.randomUUID(), activation_date: date,
  time_zone: zone, revision: 1, paused: false, plan }

it('keeps preview offline and rechecks the authored entry date at confirmation', async () => {
  const fetch = vi.fn()
  const tracks = hyroxTracks(createSupabaseClient({ url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch }), catalog)
  const preview = previewTrack(JSON.stringify(plan), catalog, zone, instant)
  expect(preview.days).toHaveLength(1)
  expect((await tracks.activate(preview, new Date('2028-03-10T05:00:00Z'))).ok).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it('ends after race day in the captured zone, even when paused', () => {
  expect(trackStatus(row, instant)).toBe('active')
  expect(trackStatus({ ...row, paused: true }, instant)).toBe('paused')
  expect(trackStatus({ ...row, paused: true }, new Date('2028-03-10T05:00:00Z'))).toBe('ended')
})

it('uses a single conditional write and surfaces stale results and invalid stored plans', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([{ ...row, plan: { ...plan, days: [] } }]))
  const tracks = hyroxTracks(createSupabaseClient({ url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch }), catalog)
  const saved = await tracks.activate(previewTrack(JSON.stringify(plan), catalog, zone, instant), instant)
  if (!saved.ok) throw Error('activation failed')
  expect(await tracks.save(saved.value, { paused: true })).toMatchObject({ ok: false, error: { code: 'PERSISTENCE_CONFLICT' } })
  expect(String(fetch.mock.calls[1][0])).toContain('revision=eq.1')
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ revision: 2, paused: true })
  expect((await tracks.load()).ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(3)
})
