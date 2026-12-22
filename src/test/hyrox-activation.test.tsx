import { describe, expect, it } from 'vitest'
import { reviewFile } from '../app/hyrox/activation'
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

function correctionFor(value: unknown) {
  const file = Object.assign(new File([], 'private.json'), { text: async () => JSON.stringify(value) })
  return reviewFile(file, 'UTC')
}

describe('HYROX file corrections', () => {
  const valid = plan('practice', 1)
  const [day] = valid.days
  it.each([
    [null, /one JSON object/i],
    [{ ...valid, goal: '   ' }, /omit.*goal.*nonblank/i],
    [{ ...valid, goal: { private: true } }, /omit.*goal.*nonblank/i],
    [{ ...valid, 'private-anchor': 'private value' }, /remove unsupported fields/i],
    [{ ...valid, days: [] }, /days.*at least one/i],
    [{ ...valid, days: {} }, /days.*array/i],
    [{ ...valid, days: [{ ...day, private: true }] }, /day 1.*remove unsupported fields/i],
    [{ ...valid, days: [{ ...day, date: 'private' }] }, /day 1.*date.*YYYY-MM-DD/i],
    [{ ...valid, days: [{ ...day, components: [null] }] }, /day 1.*session 1.*run.*workout/i],
    [{ ...valid, anchors: [null] }, /anchor.*component ID.*date/i],
  ] as const)('gives a safe correction for malformed input %#', async (value, expected) => {
    const result = await correctionFor(value)
    expect(result).toMatch(expected)
    expect(result).not.toMatch(/private/i)
  })
})

describe('HYROX nested file corrections', () => {
  const run = {
    id: 'group', kind: 'run', title: 'Meet up', originalScheduledDate: date, instructions: ['Easy', 'Walk'],
    optional: false, purpose: 'easy', group: true, includesWarmupCooldown: false, targetKm: 3,
    display: { pace: 'Easy', warmup: 'Walk' },
  }
  const strength = {
    id: 'upper', kind: 'workout', sessionKind: 'strength', strengthId: 'HXS-UPPER-A-30',
    focus: 'upper', variant: 'A', chosenMinutes: 30, doseOverrides: { mainSetsCap: 1, omitOptionalPractice: true },
  }
  const hybrid = plan('practice', 2).days[0].components[0]
  const external = { id: 'class', kind: 'workout', sessionKind: 'external', title: 'Class', lifting: false, chosenMinutes: 25 }
  const race = { id: 'event', kind: 'workout', sessionKind: 'race', optional: false }
  const valid = {
    ...plan('practice', 2), raceDate: '2030-01-04', lateEntryDates: [raceDate],
    anchors: [{ componentId: 'one', date: raceDate }],
    days: [
      { date, components: [run, strength] },
      { date: raceDate, shared: true, components: [hybrid] },
      { date: '2030-01-03', away: true, components: [external] },
      { date: '2030-01-04', components: [race] },
    ],
  }
  it('keeps a valid mixed schedule and its optional fields intact', () => {
    expect(review(valid).plan).toEqual(valid)
  })
  it.each([
    [1, 1, { originalScheduledDate: '2030-02-31' }, /original scheduled date.*YYYY-MM-DD/i],
    [1, 1, { title: ' ' }, /title.*nonblank/i],
    [1, 2, { title: 42 }, /title.*nonblank/i],
    [1, 1, { optional: 'private' }, /optional.*true or false/i],
    [1, 1, { instructions: ['ok', 77777] }, /instruction 2.*nonblank/i],
    [2, 1, { instructions: 'private' }, /instructions.*array/i],
    [1, 2, { id: ' private' }, /session ID.*spaces/i],
    [1, 1, { kind: 'private' }, /kind.*run.*workout/i],
    [2, 1, { sessionKind: 'private' }, /sessionKind.*strength.*hybrid.*external.*race/i],
    [1, 1, { purpose: null }, /purpose.*nonblank/i],
    [1, 1, { targetKm: undefined }, /targetMinutes.*targetKm/i],
    [1, 1, { targetMinutes: -1 }, /targetMinutes.*positive/i],
    [1, 1, { targetKm: 0 }, /targetKm.*positive/i],
    [1, 1, { group: 'private' }, /group.*true or false/i],
    [1, 1, { includesWarmupCooldown: 1 }, /includesWarmupCooldown.*true or false/i],
    [1, 1, { display: 'private' }, /display.*object/i],
    [1, 1, { display: { pace: 77777 } }, /display.*pace.*nonblank/i],
    [1, 1, { display: { private: 'private' } }, /display.*remove unsupported fields/i],
    [1, 2, { focus: 'private' }, /focus.*upper.*lower.*full_body/i],
    [1, 2, { variant: 'private' }, /variant.*A.*B.*C/],
    [1, 2, { chosenMinutes: 20 }, /chosenMinutes.*30.*45.*60/],
    [1, 2, { suggestedMinutes: 'private' }, /suggestedMinutes.*30.*45.*60/],
    [1, 2, { doseOverrides: [] }, /doseOverrides.*object/i],
    [1, 2, { doseOverrides: { mainSetsCap: -1 } }, /doseOverrides.*mainSetsCap.*positive integer/i],
    [1, 2, { doseOverrides: { omitOptionalPractice: 2 } }, /doseOverrides.*omitOptionalPractice.*true or false/i],
    [1, 2, { doseOverrides: { private: 'private' } }, /doseOverrides.*remove unsupported fields/i],
    [2, 1, { roundsOrSegments: 1.5 }, /roundsOrSegments.*positive integer/i],
    [2, 1, { embeddedRunning: 1 }, /embeddedRunning.*true or false/i],
    [2, 1, { modifier: ' ' }, /modifier.*nonblank/i],
    [3, 1, { title: undefined }, /title.*nonblank/i],
    [3, 1, { lifting: 'private' }, /lifting.*true or false/i],
    [3, 1, { chosenMinutes: -1 }, /chosenMinutes.*positive/i],
    [4, 1, { optional: true }, /optional.*false/i],
    [4, 1, { 'private-anchor': 'private' }, /remove unsupported fields/i],
  ] as const)('directs day %i session %i to the correct field %#', async (day, session, change, expected) => {
    const input = structuredClone(valid)
    Object.assign(input.days[day - 1].components[session - 1], change)
    const result = await correctionFor(input)
    expect(result).toContain('Day ' + day + ' · Session ' + session)
    expect(result).toMatch(expected)
    expect(result).not.toMatch(/private|77777|2030-02-31/)
  })
  it.each([
    [{ shared: 'private' }, /day 1.*shared.*true or false/i],
    [{ away: 1 }, /day 1.*away.*true or false/i],
    [{ availableFor: ['run', 'private'] }, /day 1.*availableFor.*2.*run.*workout/i],
  ] as const)('locates malformed day properties %#', async (change, expected) => {
    const input = structuredClone(valid)
    Object.assign(input.days[0], change)
    expect(await correctionFor(input)).toMatch(expected)
  })
  it.each([
    [{ anchors: [{ date: raceDate, componentId: ' ' }] }, /anchor 1.*component ID.*nonblank/i],
    [{ anchors: [{ date: 'private', componentId: 'one' }] }, /anchor 1.*date.*YYYY-MM-DD/i],
    [{ lateEntryDates: [raceDate, 'private'] }, /late entry date 2.*YYYY-MM-DD/i],
  ] as const)('locates malformed schedule entries %#', async (change, expected) => {
    expect(await correctionFor({ ...valid, ...change })).toMatch(expected)
  })
})
