import { expect, it, vi } from 'vitest'
import { Constants } from '../data/database.types'
import { hyroxActivities } from '../data/hyrox-activity'
import { createSupabaseClient } from '../data/supabase'
import { replaceStrengthDetails } from '../state/hyrox/movement-data'
import { hyroxActivityMutationSchema, hyroxActivitySchema, hyroxActualSchema } from '../state/schemas'

const row = {
  user_id: crypto.randomUUID(), id: crypto.randomUUID(), revision: 1, voided: false,
  component_id: null, track_id: null, planned: null,
}
const recipe = { id: 'HXS-UPPER-A-30', contentRevision: 'draft-2026-12-21-bench-5x5', plannedMinutes: 30 } as const
const legacy = { note: 'Unmapped note', elapsedSeconds: 1504, loads: [{ exercise: 'Press ?', unit: 'kg' as const, load: 12 }] }
const base = { title: 'Upper', date: '2026-12-01', modality: 'strength' as const, observations: legacy }
const press = { exerciseId: 'bench-press', exercise: 'Barbell bench press', equipment: 'barbell, bench' }
const movements = [
  { ...press, sets: 3, load: 125, unit: 'lb' as const, basis: 'total' as const, prescribed: { text: '5', assumed: true as const } },
  { exerciseId: 'strict-press', exercise: 'Press', variant: 'standing', modifier: 'neutral', equipment: 'dumbbells',
    load: 10.5, unit: 'kg' as const, basis: 'per hand' as const, prescribed: { text: '8–12', assumed: true as const } },
  { exerciseId: 'plank', exercise: 'Plank', equipment: 'bodyweight', sets: 2, prescribed: { text: '30 s', assumed: true as const } },
]
const strength = { movements, effort: 'about_right' as const }
const actual = { ...base, recipe, observations: { ...legacy, hr: 130, ...strength } }
const stored = { ...row, actual: base, summary_extension: { hr: 130 }, strength_extension: { recipe, ...strength } }

it.each(Constants.public.Enums.set_effort)('round-trips AC-020 with %s through save, storage projection and reload', async effort => {
  const reviewed = { ...actual, observations: { ...actual.observations, effort } }
  const persisted = { ...stored, strength_extension: { ...stored.strength_extension, effort } }
  const fetch = vi.fn()
  const client = createSupabaseClient({ url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch })
  const activities = hyroxActivities(client, { revision: 'test', strength: [], hybrid: [] })
  const record = { action: 'record' as const, userId: row.user_id, mutationId: crypto.randomUUID(), id: row.id, actual: reviewed }
  fetch.mockResolvedValueOnce(Response.json({ mutationId: record.mutationId, replayed: false }))
  expect((await activities.save(record)).ok).toBe(true)
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ p_request: record })
  fetch.mockResolvedValueOnce(Response.json([persisted]))
  expect(await activities.load(row.user_id)).toStrictEqual({ ok: true, value: [{ ...row, actual: reviewed }] })
})

it('keeps planned source separate from the effective prescription and measured seconds', () => {
  const planned = { source: 'planned', date: base.date, contentRevision: 'draft-2026-12-21-bench',
    contentId: recipe.id, component: { id: 'day1', kind: 'workout', sessionKind: 'strength', strengthId: recipe.id,
      focus: 'upper', variant: 'A', chosenMinutes: 30 } }
  const parsed = hyroxActivitySchema.parse({ ...stored, planned, track_id: crypto.randomUUID(), component_id: 'day1' })
  expect(parsed.planned).toStrictEqual(planned)
  expect(parsed.actual).toStrictEqual(actual)
})

it('accepts legacy, partial, sets-only and workout effort only without defaults', () => {
  for (const observations of [legacy, {}, { movements: [movements[2]] }, { movements: [movements[1]] },
    { effort: 'too_easy' }, { effort: 'too_hard' }]) {
    const input = { ...base, observations }
    expect(hyroxActualSchema.parse(input)).toStrictEqual(input)
  }
  const replacement = { action: 'correct', id: row.id, userId: row.user_id, revision: 1, mutationId: crypto.randomUUID(),
    actual: { ...base, strengthVersion: 1, summaryVersion: 2 } }
  expect(hyroxActivityMutationSchema.parse(replacement)).toStrictEqual(replacement)
  expect(hyroxActualSchema.safeParse(replacement.actual).success).toBe(false)
  expect(hyroxActivityMutationSchema.safeParse({ ...replacement, actual: { ...replacement.actual, modality: 'run' } }).success).toBe(false)
})

it('rejects AC-021 malformed rows, unconfirmed fields and partial metadata', () => {
  const set = { ...press, sets: 1 }
  const weight = movements[0]
  for (const bad of [null, press, { ...set, exerciseId: ' ' }, { ...set, exercise: '' }, { ...set, equipment: null },
    { ...set, modifier: '' }, { ...set, variant: 1 }, { ...set, reps: 10 }, { ...set, rpe: 7 }, { ...set, effort: 'too_hard' },
    { ...set, suggestedLoad: 10 }, { ...set, prescribed: { text: '8–12', assumed: false } },
    { ...set, prescribed: { text: '5' } }, { ...set, prescribed: { text: ' ', assumed: true } },
    { ...weight, basis: 'unknown' }, { ...weight, unit: 'g' }, { ...weight, unit: undefined },
    { ...weight, basis: undefined }, { ...weight, load: undefined }, { ...weight, load: 0 }, { ...weight, load: -1 },
    ...[0, 1.5, -2, '1', null, Number.MAX_SAFE_INTEGER + 1].map(sets => ({ ...set, sets }))]) {
    expect(hyroxActualSchema.safeParse({ ...base, observations: { movements: [weight, bad] } }).success).toBe(false)
  }
  for (const bad of [{ ...recipe, plannedMinutes: 40 }, { ...recipe, id: '' }, { ...recipe, contentRevision: undefined }]) {
    expect(hyroxActualSchema.safeParse({ ...base, recipe: bad }).success).toBe(false)
  }
  for (const observations of [{ effort: 'hard' }, { movements: [] }, { movements: null }, { cadenceSpm: 90, ...strength }]) {
    expect(hyroxActualSchema.safeParse({ ...base, observations }).success).toBe(false)
  }
})

it('guards both directions of modality and refuses malformed or conflicting extensions', () => {
  for (const modality of ['run', 'hybrid', 'external', 'other', 'race']) {
    for (const extra of [{ recipe }, { observations: { movements } }, { observations: { effort: 'about_right' } }]) {
      expect(hyroxActualSchema.safeParse({ ...base, modality, ...extra }).success).toBe(false)
    }
    expect(hyroxActivitySchema.safeParse({ ...stored, summary_extension: null, actual: { ...base, modality } }).success).toBe(false)
  }
  for (const strength_extension of [{}, { movements: [press] }, { note: 'overwrite' }, { recipe: null }]) {
    expect(hyroxActivitySchema.safeParse({ ...stored, strength_extension }).success).toBe(false)
  }
  expect(hyroxActivitySchema.safeParse({ ...stored, actual: { ...base, recipe } }).success).toBe(false)
})

it('explicitly replaces reviewed strength details without clearing a summary, note or legacy loads', () => {
  expect(replaceStrengthDetails(actual, {})).toStrictEqual({
    ...base, strengthVersion: 1, observations: { ...legacy, hr: 130 },
  })
  expect(replaceStrengthDetails(base, { ...strength, recipe })).toStrictEqual({
    ...base, strengthVersion: 1, recipe, observations: { ...legacy, ...strength },
  })
  expect(() => replaceStrengthDetails({ ...base, modality: 'run' }, {})).toThrow()
  expect(actual.observations.movements).toEqual(movements)
})
