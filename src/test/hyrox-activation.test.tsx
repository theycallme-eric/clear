import { describe, expect, it } from 'vitest'
import { catalog } from '../app/hyrox/access'
import { hyroxTracks, previewTrack } from '../data/hyrox-track'
import { createSupabaseClient } from '../data/supabase'

const date = '2030-01-01'
const raceDate = '2030-01-02'
const instruction = 'Use the marked transition.'
function plan(hybridId: string, roundsOrSegments: number, away = false) {
  return {
    version: 1, contentRevision: 'draft-2026-12-21-bench', preparedForStartDate: date, raceDate,
    days: [
      { date, away, components: [{
        kind: 'workout', sessionKind: 'hybrid', id: 'one', hybridId, roundsOrSegments,
        embeddedRunning: true, modifier: 'Stop at 20 min', instructions: [instruction],
      }] },
      { date: raceDate, components: [{ kind: 'workout', sessionKind: 'race', id: 'event' }] },
    ],
  }
}
const review = (value: unknown) => previewTrack(JSON.stringify(value), catalog, 'UTC', new Date(date))
async function reload(value: unknown) {
  const row = {
    id: crypto.randomUUID(), user_id: crypto.randomUUID(), time_zone: 'UTC',
    activation_date: date, paused: false, revision: 1, plan: value,
  }
  return hyroxTracks(createSupabaseClient({
    url: 'https://example.invalid', anonKey: 'test', accessToken: 'test', fetch: async () => Response.json([row]),
  }), catalog).load()
}

describe('HYROX activation catalog', () => {
  it.each([['practice', 4], ['practice-extended', 8], ['simulation', 8]] as const)(
    'accepts authored %s up to %i identically on import and reload', async (id, cap) => {
      for (const dose of [1, cap]) {
        const value = plan(id, dose)
        expect(review(value).plan).toEqual(value)
        expect(await reload(value)).toMatchObject({ ok: true, value: { plan: value } })
      }
      for (const value of [plan(id, 0), plan(id, cap + 1), plan(id, 1, true)]) {
        expect(() => review(value)).toThrow()
        expect((await reload(value)).ok).toBe(false)
      }
    },
  )

  it('never accepts an invented ID or revision on either path', async () => {
    for (const value of [plan('my-simulation', 1), { ...plan('practice', 1), contentRevision: 'other' }]) {
      expect(() => review(value)).toThrow()
      expect((await reload(value)).ok).toBe(false)
    }
  })
})
