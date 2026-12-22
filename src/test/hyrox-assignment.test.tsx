import { describe, expect, it } from 'vitest'
import { catalog } from '../app/hyrox/access'
import { durationChoice, practiceDose } from '../app/hyrox/assignment'
import { parsePreparedPlan } from '../state/hyrox/schedule'
import { strengthCatalog } from '../state/hyrox/recipes'

const session = {
  kind: 'workout', sessionKind: 'hybrid', id: 'a', embeddedRunning: true,
  hybridId: 'practice', roundsOrSegments: 4, instructions: ['One loop each.'],
  modifier: 'For 30 minutes use at most 2 rounds. For 45 at most 3 rounds. For 60 use at most 6.',
} as const
const practice = { ...session, instructions: [...session.instructions] }

function check(hybridId: string, roundsOrSegments: number) {
  const date = '2024-04-05'
  const raceDate = '2024-04-06'
  const plan = {
    version: 1, contentRevision: catalog.revision, preparedForStartDate: date, raceDate,
    days: [
      { date, components: [{ ...session, hybridId, roundsOrSegments }] },
      { date: raceDate, components: [{ kind: 'workout', sessionKind: 'race', id: 'event' }] },
    ],
  }
  expect(parsePreparedPlan(JSON.stringify(plan), catalog)).toEqual(plan)
}

describe('HYROX assignment', () => {
  it.each([['practice', 4], ['practice-extended', 8], ['simulation', 8]] as const)(
    'keeps the %s catalog bounds across each supported duration', (id, max) => {
      check(id, max)
      for (const minutes of [30, 45, 60]) {
        check(id + '-' + minutes, max)
        expect(() => check(id + '-' + minutes, max + 1)).toThrow('Invalid practice prescription')
      }
      expect(() => check(id + '-50', 1)).toThrow('Invalid practice prescription')
    },
  )

  it('changes only the variant and derives each dose from the original count', () => {
    const short = { ...practice, hybridId: 'practice-30' }
    expect(durationChoice(practice, 30)).toEqual(short)
    expect(practiceDose(short)).toMatchObject({ count: 2, minutes: 30 })
    expect(practiceDose({ ...short, hybridId: 'practice-45' })).toMatchObject({ count: 3, minutes: 45 })
    expect(durationChoice(short, 60)).toEqual({ ...practice, hybridId: 'practice-60' })
    expect(practiceDose({ ...short, hybridId: 'practice-60' })).toMatchObject({ count: 4, minutes: 60 })
    expect(practiceDose({ ...short, hybridId: 'unknown' })).toBeUndefined()
  })

  it('never invents an adjustment from arbitrary numbers, missing or invalid caps', () => {
    for (const modifier of [undefined, 'Rest for 30 seconds.', 'For 30 use at most 0', 'For 30 at most 1.5']) {
      expect(durationChoice({ ...practice, modifier }, 30)).toBeUndefined()
    }
  })

  it('keeps identity, focus, variant, optionality, suggestions and safe set caps', () => {
    for (const r of strengthCatalog) {
      const source = {
        id: 's', kind: 'workout', sessionKind: 'strength', focus: r.focus, variant: r.variant,
        chosenMinutes: r.minutes, strengthId: r.id, optional: true, suggestedMinutes: 45,
        doseOverrides: { mainSetsCap: r.maxSets, omitOptionalPractice: true },
      } as const
      for (const minutes of [30, 45, 60] as const) {
        const to = strengthCatalog.find(t => t.focus === r.focus && t.variant === r.variant && t.minutes === minutes)!
        expect(durationChoice(source, minutes)).toEqual({
          ...source, chosenMinutes: minutes, strengthId: to.id,
          doseOverrides: { mainSetsCap: Math.min(to.maxSets, r.maxSets), omitOptionalPractice: true },
        })
      }
    }
  })
})
