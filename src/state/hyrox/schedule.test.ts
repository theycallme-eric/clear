import { describe, expect, it } from 'vitest'
import example from './synthetic-plan.json'
import { countdown, localToday, parsePreparedPlan, projectSchedule, type ScheduleCatalog } from './schedule'

const catalog: ScheduleCatalog = {
  revision: 'synthetic',
  strength: [{ id: 'lift', focus: 'upper', variant: 'A', minutes: 30, maxSets: 4 }],
  hybrid: [{ id: 'practice', maxRounds: 4, lifting: false }],
}
const read = (input: unknown = example) => parsePreparedPlan(JSON.stringify(input), catalog)
const [first, second, third] = example.days
const [run] = first.components
const [lift] = third.components
const [practice] = example.days[4].components
const replace = (day: typeof first, ...components: unknown[]) => ({
  ...example, days: example.days.map(d => d === day ? { ...d, components } : d),
})

describe('HYROX schedule import (AC-009)', () => {
  it('retains the complete prescription and plain text without starting a track', () => {
    const plan = read()
    expect(plan).toEqual(example)
    expect(plan).not.toHaveProperty('started')
    expect(read(replace(first, { ...run, title: '<em>Run</em>' })).days[0].components[0].title)
      .toBe('<em>Run</em>')
    expect(read({ ...example, goal: undefined }).goal).toBeUndefined()
  })

  it.each([
    ['unsupported version', { ...example, version: 2 }],
    ['invalid date', { ...example, raceDate: '2027-02-29' }],
    ['invalid original', replace(third, { ...lift, originalScheduledDate: '2028-02-30' })],
    ['missing rest', { ...example, days: example.days.filter(d => d !== second) }],
    ['duplicate day', { ...example, days: [...example.days, first] }],
    ['missing race', replace(example.days.at(-1)!)],
    ['duplicate ID', replace(third, { ...lift, id: run.id })],
    ['blank goal', { ...example, goal: '  ' }],
    ['invalid anchor', { ...example, anchors: [{ componentId: 'unknown', date: first.date }] }],
    ['revision', { ...example, contentRevision: 'missing' }],
    ['unknown recipe', replace(third, { ...lift, strengthId: 'unknown' })],
    ['wrong variant', replace(third, { ...lift, variant: 'B' })],
    ['wrong duration', replace(third, { ...lift, chosenMinutes: 45 })],
    ['excess cap', replace(third, { ...lift, doseOverrides: { mainSetsCap: 5 } })],
    ['fractional cap', replace(third, { ...lift, doseOverrides: { mainSetsCap: 1.5 } })],
    ['missing target', replace(first, { ...run, targetKm: undefined })],
    ['invalid time', replace(first, { ...run, targetMinutes: 0 })],
    ['invalid instructions', replace(first, { ...run, instructions: [{}] })],
    ['unknown hybrid', replace(example.days[4], { ...practice, hybridId: 'absent' })],
    ['invalid rounds', replace(example.days[4], { ...practice, roundsOrSegments: 5 })],
  ])('rejects %s', (_, input) => expect(() => read(input)).toThrow())

  it('bounds an authored cap by the same focus and variant across supported durations', () => {
    const entry = catalog.strength[0]
    const trusted: ScheduleCatalog = {
      ...catalog,
      strength: [
        { ...entry, maxSets: 2 },
        { ...entry, id: 'long', minutes: 60, maxSets: 3 },
        { ...entry, id: 'other-focus', focus: 'lower', maxSets: 5 },
        { ...entry, id: 'other-variant', variant: 'B', maxSets: 5 },
        { ...entry, id: 'unsupported', minutes: 90, maxSets: 5 },
      ],
    }
    const load = (mainSetsCap: number) => parsePreparedPlan(JSON.stringify(
      replace(third, { ...lift, doseOverrides: { mainSetsCap } }),
    ), trusted)
    expect(load(3).days[2].components[0]).toMatchObject({ chosenMinutes: 30, doseOverrides: { mainSetsCap: 3 } })
    expect(() => load(4)).toThrow('Unknown strength recipe or invalid dose')
  })

  it('rejects malformed files and unauthorised starts, including a date between allowed entries', () => {
    expect(() => parsePreparedPlan('{', catalog)).toThrow()
    for (const date of ['2028-02-24', second.date, '2028-03-09', '2028-02-30']) {
      expect(() => projectSchedule(read(), date)).toThrow()
    }
    expect(() => read({ ...example, lateEntryDates: ['2028-03-09'] })).toThrow()
  })
})

describe('HYROX schedule calendar (AC-010)', () => {
  it('uses the captured zone across both clock changes and local midnight', () => {
    const today = (iso: string) => localToday(new Date(iso), 'America/New_York')
    expect(today('2028-03-12T04:59Z')).toBe('2028-03-11')
    expect(today('2028-03-12T05:00Z')).toBe('2028-03-12')
    expect(countdown(today('2028-03-12T05:00Z'), today('2028-03-13T04:00Z'))).toBe(1)
    expect(countdown(today('2028-11-05T04:00Z'), today('2028-11-06T05:00Z'))).toBe(1)
    expect(countdown('2027-12-31', '2028-03-01')).toBe(61)
    expect(countdown('2028-03-01', '2028-03-01')).toBe(0)
    expect(countdown('2028-03-02', '2028-03-01')).toBe(-1)
  })

  it('starts fresh on the permitted late Friday and changes weeks on Monday', () => {
    const plan = read()
    const days = projectSchedule(plan, '2028-03-03')
    expect(days.map(d => d.week)).toEqual([1, 1, 1, 2, 2, 2])
    expect(days.map(d => d.date)).toEqual(example.days.slice(7).map(d => d.date))
    expect(days.map(d => d.components)).toEqual(example.days.slice(7).map(d => d.components))
    expect(plan).toEqual(example)
  })
})

describe('HYROX schedule slots (AC-011)', () => {
  it('keeps both Friday group runs and Tuesday practices anchored without extra run credit', () => {
    const days = projectSchedule(read(), first.date)
    expect(days.filter(d => d.shared).map(d => d.date))
      .toEqual(['2028-02-25', '2028-02-29', '2028-03-03', '2028-03-07'])
    expect(days[4].components.map(c => c.kind)).toEqual(['workout'])
    expect(days[0].components).toEqual([run])
    expect(days[1].components).toEqual([])
    expect(() => read(replace(second, run, { ...run, id: 'extra' }))).toThrow(/occupied slot/)
    expect(() => read(replace(second, { ...run, id: 'away', targetKm: -1 }))).toThrow()
    expect(() => read(replace(third, { ...lift, id: run.id }))).toThrow(/Duplicate component/)
    expect(() => read(replace(first, run, { ...run, id: 'extra' }))).toThrow()
    expect(() => read(replace(first, { ...run, originalScheduledDate: second.date }))).toThrow()
  })

  it('keeps classes in one slot or independent, disallows away lifting and recommends available split days', () => {
    const session = { id: 'class', kind: 'workout', sessionKind: 'external', title: 'Class', lifting: false }
    expect(read(replace(second, session)).days[1].components).toEqual([session])
    expect(() => read(replace(third, lift, session))).toThrow()
    expect(() => read(replace(second, { ...lift, id: 'away' }))).toThrow()
    const both = read(replace(third, lift, { ...run, id: 'solo', group: false }))
    expect(projectSchedule(both, first.date)[2].splitOptions).toEqual(['2028-02-26'])
    expect(() => read(replace(second, { ...session, credit: 'independent' }))).toThrow()
  })
})
