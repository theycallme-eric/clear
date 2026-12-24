import { expect, it, vi } from 'vitest'
import { milePace } from '../app/hyrox/progress-observations'
import { hyroxActivities } from '../data/hyrox-activity'
import { createSupabaseClient } from '../data/supabase'
import { hyroxActivityMutationSchema, hyroxActivitySchema, hyroxActualSchema } from '../state/schemas'

const base = { title: 'TASK-002', date: '2026-12-01' }
for (const [modality, observations] of [
  ['run', { cadenceSpm: 172 }],
  ['strength', { hr: 138 }],
] as const) {
  it('accepts ' + modality + ' ' + Object.keys(observations)[0] + ' alone', () => {
    const actual = { ...base, modality, observations }
    expect(hyroxActualSchema.parse(actual)).toEqual(actual)
  })
}

it('rejects values on incompatible activities, including linked-workout modalities', () => {
  for (const modality of ['strength', 'hybrid', 'external', 'race', 'other']) {
    for (const observations of [{ cadenceSpm: 150 }, { purpose: 'easy' },
      { distance: 1, distanceUnit: 'mi' }, { paceSeconds: 300, paceUnit: 'km' },
      ...(modality === 'strength' ? [] : [{ hr: 120 }])]) {
      expect(hyroxActualSchema.safeParse({ ...base, modality, observations }).success).toBe(false)
    }
  }
})

it('requires positive safe integers and complete positive measurements', () => {
  for (const key of ['hr', 'cadenceSpm']) {
    for (const value of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, null, '100']) {
      for (const modality of key === 'hr' ? ['run', 'strength'] : ['run']) {
        expect(hyroxActualSchema.safeParse({ ...base, modality, observations: { [key]: value } }).success).toBe(false)
      }
    }
  }
  for (const observations of [{ distance: 2 }, { distanceUnit: 'km' }, { distance: 0, distanceUnit: 'mi' },
    { distance: 1, distanceUnit: 'm' }, { paceSeconds: 120 }, { paceUnit: 'km' },
    { paceSeconds: 120, paceUnit: 'm' }, { paceSeconds: -1, paceUnit: 'mi' },
    { elapsedSeconds: 0 }, { purpose: ' ' }, { file: 'photo' }]) {
    expect(hyroxActualSchema.safeParse({ ...base, modality: 'run', observations }).success).toBe(false)
  }
})

const row = {
  user_id: crypto.randomUUID(), id: crypto.randomUUID(), revision: 1, voided: false,
  component_id: null, track_id: null, planned: null,
}

it('round-trips both isolated summaries through the real save and load adapters', async () => {
  const fetch = vi.fn()
  const client = createSupabaseClient({ url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch })
  const activities = hyroxActivities(client, { revision: 'test', strength: [], hybrid: [] })
  for (const [modality, observations] of [['run', { cadenceSpm: 172 }], ['strength', { hr: 138 }]] as const) {
    const actual = { ...base, modality, observations }
    const record = { userId: row.user_id, mutationId: crypto.randomUUID(), id: row.id, action: 'record' as const, actual }
    fetch.mockResolvedValueOnce(Response.json({ mutationId: record.mutationId, replayed: false }))
    expect((await activities.save(record)).ok).toBe(true)
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ p_request: record })
    const stored = { ...row, actual: { ...actual, observations: {} }, summary_extension: observations }
    fetch.mockResolvedValueOnce(Response.json([stored]))
    expect(await activities.load(row.user_id)).toEqual({ ok: true, value: [{ ...row, actual }] })
    for (const extension of [{ cadenceSpm: 0 }, { hr: -1 }, { note: 'overwrite' },
      modality === 'run' ? { hr: 123 } : { cadenceSpm: 150 }]) {
      expect(hyroxActivitySchema.safeParse({ ...stored, summary_extension: extension }).success).toBe(false)
    }
  }
})

it('retains legacy observations and supports an explicit extended correction', () => {
  const actual = { ...base, modality: 'strength', observations: {
    elapsedSeconds: 1800, note: 'manual', loads: [{ exercise: 'Press', unit: 'kg', load: 20 }],
  } }
  const correction = { action: 'correct', id: row.id, userId: row.user_id, revision: 1, mutationId: crypto.randomUUID(), actual }
  expect(hyroxActivityMutationSchema.parse(correction)).toEqual(correction)
  expect(hyroxActivitySchema.parse({ ...row, actual, summary_extension: null })).toEqual({ ...row, actual })
  const replacement = { ...correction, actual: { ...actual, summaryVersion: 2 } }
  expect(hyroxActivityMutationSchema.parse(replacement)).toEqual(replacement)
})

it('prefers explicit pace and computes missing pace on read without inventing or storing a value', () => {
  for (const distanceUnit of ['km', 'mi'] as const) {
    const values = { hr: 145, cadenceSpm: 170, elapsedSeconds: 1200, distance: 4, distanceUnit, purpose: 'easy' }
    const { observations } = hyroxActualSchema.parse({ ...base, modality: 'run', observations: values })
    expect(milePace(observations)).toBeCloseTo(distanceUnit === 'mi' ? 5 : 5 * 1.609344)
    expect(observations).toEqual(values)
    const explicit = { ...values, paceSeconds: 420, paceUnit: 'mi' as const }
    expect(milePace(hyroxActualSchema.parse({ ...base, modality: 'run', observations: explicit }).observations)).toBe(7)
    expect(milePace({ distance: 4, distanceUnit })).toBeUndefined()
  }
  expect(milePace({ elapsedSeconds: 1200 })).toBeUndefined()
  expect(milePace({})).toBeUndefined()
})
