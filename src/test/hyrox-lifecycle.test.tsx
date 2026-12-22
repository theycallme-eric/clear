import { describe, expect, it, vi } from 'vitest'
import { reviewFile } from '../app/hyrox/activation'
import { calendarState } from '../app/hyrox/calendar'
import { reviewSettings, settingsDraft, nextLocalDay } from '../app/hyrox/lifecycle-plan'
import { strengthRevision } from '../state/hyrox/recipes'
import type { HyroxTrack } from '../state/schemas'

const start = '2024-03-01'
const race = '2024-03-05'
const track: HyroxTrack = {
  id: 'track', user_id: 'user', paused: false, revision: 4, activation_date: start, time_zone: 'UTC',
  plan: {
    version: 1, contentRevision: strengthRevision, preparedForStartDate: '2024-02-29',
    goal: 'Prepare', lateEntryDates: [start], anchors: [{ date: start, componentId: 'prior' }],
    raceDate: race, days: [
      { date: '2024-02-29', components: [] },
      { date: start, shared: true, components: [{ kind: 'run', id: 'prior', purpose: 'easy', targetKm: 5 }] },
      { date: '2024-03-02', components: [
        { kind: 'run', id: 'run', purpose: 'easy', targetKm: 3 },
        { kind: 'workout', id: 'class', sessionKind: 'external', title: 'Group', lifting: false },
      ] },
      { date: '2024-03-03', components: [], availableFor: ['run'] },
      { date: '2024-03-04', components: [] },
      { date: race, components: [{ kind: 'workout', id: 'event', sessionKind: 'race', originalScheduledDate: race }] },
    ],
  },
}
const today = '2024-03-02'
const draft = settingsDraft(track)

describe('HYROX lifecycle', () => {
  it('reviews a correction without altering the start, existing records or authored rest', () => {
    const before = structuredClone(track)
    const result = reviewSettings(track, { ...draft, raceDate: '2024-03-07', goal: '',
      shared: [start, today] }, today, [])
    if (typeof result === 'string') throw Error(result)
    expect(track).toEqual(before)
    expect(result.goal).toBeUndefined()
    expect(result.days.slice(0, 2)).toEqual(track.plan.days.slice(0, 2))
    expect(result.anchors).toEqual([...track.plan.anchors!, { componentId: 'run', date: today }, { componentId: 'class', date: today }])
    expect(result.days.slice(-3)).toEqual([
      { date: race, components: [], availableFor: [] },
      { date: '2024-03-06', components: [], availableFor: [] },
      { date: '2024-03-07', components: [{ ...track.plan.days.at(-1)!.components[0], originalScheduledDate: '2024-03-07' }] },
    ])
    const calendar = calendarState({ ...track, plan: result }, [])
    expect(calendar.knownDates).toEqual([start, today, '2024-03-03', '2024-03-04', '2024-03-07'])
    expect(calendar.sessions.map(s => s.id)).toEqual(['prior', 'run', 'class', 'event'])
  })

  it('can shorten through empty days and remove a dated anchor explicitly', () => {
    const result = reviewSettings(track, { ...draft, raceDate: '2024-03-03', shared: [] }, start, [])
    if (typeof result === 'string') throw Error(result)
    expect(result.days.map(d => d.date)).toEqual(['2024-02-29', start, today, '2024-03-03'])
    expect(result.anchors ?? []).toEqual([])
    expect(result.days[1].shared).toBeFalsy()
    expect(result.days[1].components).toEqual(track.plan.days[1].components)
  })

  it('normalizes empty availability on imported rest, including the preview', async () => {
    vi.useFakeTimers({ now: Date.parse(start) })
    try {
      const plan = structuredClone(track.plan)
      plan.days[4].availableFor = []
      const file = { size: 1, text: async () => JSON.stringify(plan) } as File
      const preview = await reviewFile(file, 'UTC')
      if (typeof preview === 'string') throw Error(preview)
      expect(preview.plan.days[4]).not.toHaveProperty('availableFor')
      expect(preview.days[3]).not.toHaveProperty('availableFor')
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    [{ raceDate: '2024-02-30' }, /valid race date/i],
    [{ raceDate: '9999-12-31' }, /coverage/i],
    [{ raceDate: start }, /today/i],
    [{ raceDate: today }, /session/i],
    [{ shared: [] }, /past/i],
    [{ shared: [start, '2024-03-03'] }, /anchor/i],
    [{ goal: '   ' }, /goal/i],
    [{ goal: 'a'.repeat(20001) }, /goal/i],
  ] as const)('rejects invalid settings %#', (patch, explanation) => {
    expect(reviewSettings(track, { ...draft, ...patch }, today, [])).toMatch(explanation)
  })

  it('rechecks the current state, immutable late dates, moved sessions and race credit', () => {
    const later = { ...draft, raceDate: '2024-03-06' }
    expect(reviewSettings(track, later, later.raceDate, [])).toMatch(/ended/i)
    expect(reviewSettings({ ...track, paused: true }, later, today, [])).toMatch(/paused/i)
    const late = { ...track, plan: { ...track.plan, lateEntryDates: [start, race] } }
    expect(reviewSettings(late, { ...draft, raceDate: '2024-03-04' }, today, [])).toMatch(/entry/i)
    const moved = structuredClone(track)
    moved.plan.days[2].components[0].originalScheduledDate = '2024-03-03'
    expect(reviewSettings(moved, { ...draft, shared: [start, today] }, today, [])).toMatch(/moved/i)
    const credit = { track_id: track.id, component_id: 'event', voided: false }
    expect(reviewSettings(track, later, today, [credit])).toMatch(/recorded/i)
    expect(reviewSettings(track, later, today, [{ ...credit, voided: true }])).toMatchObject({ raceDate: later.raceDate })
  })

  it.each([
    ['2024-03-10T05:00Z', '2024-03-11T04:00Z'],
    ['2024-11-03T04:00Z', '2024-11-04T05:00Z'],
  ])('finds the next track day from %s across DST', (instant, expected) => {
    expect(nextLocalDay(new Date(instant), 'America/New_York')).toBe(Date.parse(expected))
  })
})

it('keeps the saved anchor order on goal edits and leaves away dates in place when the shared race moves', () => {
  const saved = structuredClone(track)
  saved.plan.days.at(-1)!.away = true
  saved.plan.days.at(-1)!.shared = true
  saved.plan.anchors!.unshift({ componentId: 'event', date: race })
  const goal = reviewSettings(saved, { ...settingsDraft(saved), goal: 'Finish' }, today, [])
  expect(goal).toEqual({ ...saved.plan, goal: 'Finish' })
  const later = reviewSettings(saved, { ...settingsDraft(saved), raceDate: '2024-03-06' }, today, [])
  if (typeof later === 'string') throw Error(later)
  expect(later.days.at(-2)).toEqual({ date: race, away: true, availableFor: [], components: [] })
  expect(later.days.at(-1)).toMatchObject({ date: '2024-03-06', shared: true })
  expect(later.days.at(-1)?.away).toBeUndefined()
  expect(later.anchors).toContainEqual({ date: '2024-03-06', componentId: 'event' })
})
