import { describe, expect, it } from 'vitest'

import { makeSessionRow } from '../test/factories'
import {
  daysTrained,
  quickStartPlan,
  recentWorkouts,
  sessionDetailPath,
  weekStrip,
} from './home'

const NOW = new Date('2026-09-25T12:00:00.000Z')
const OPTIONS = { now: NOW, timeZone: 'UTC' }
const LOCATION_ID = 'd0000001-0000-4000-8000-000000000000'

function session(day: string, index: number, overrides = {}) {
  return makeSessionRow({
    id: `b${String(index).padStart(7, '0')}-0000-4000-8000-000000000000`,
    date: day,
    created_at: `${day}T08:00:00.000Z`,
    started_at: `${day}T09:00:00.000Z`,
    completed_at: `${day}T10:00:00.000Z`,
    location_id: LOCATION_ID,
    ...overrides,
  })
}

describe('weekStrip', () => {
  it('renders a Monday-first data week with workout, rest, today, and upcoming states', () => {
    const week = weekStrip(
      [
        session('2026-09-22', 1),
        session('2026-09-24', 2, { completed_at: null, abandoned_at: '2026-09-24T09:30:00.000Z' }),
      ],
      OPTIONS,
    )

    expect(week.map(({ day, state, isToday }) => ({ day, state, isToday }))).toEqual([
      { day: '2026-09-21', state: 'rest', isToday: false },
      { day: '2026-09-22', state: 'workout', isToday: false },
      { day: '2026-09-23', state: 'rest', isToday: false },
      { day: '2026-09-24', state: 'workout', isToday: false },
      { day: '2026-09-25', state: 'upcoming', isToday: true },
      { day: '2026-09-26', state: 'upcoming', isToday: false },
      { day: '2026-09-27', state: 'upcoming', isToday: false },
    ])
    expect(daysTrained(week)).toBe(2)
  })

  it('carries explicit reasons and lets a marked today become rest', () => {
    const week = weekStrip([], {
      ...OPTIONS,
      restDays: new Map([
        ['2026-09-23', 'injury'],
        ['2026-09-25', 'rest'],
      ]),
    })

    expect(week.find((day) => day.day === '2026-09-23')).toMatchObject({
      state: 'rest',
      reason: 'injury',
    })
    expect(week.find((day) => day.day === '2026-09-25')).toMatchObject({
      state: 'rest',
      reason: 'rest',
      isToday: true,
    })
  })
})

describe('recentWorkouts', () => {
  it('returns the newest three sessions and their history-detail destinations', () => {
    const recent = recentWorkouts(
      [
        session('2026-09-20', 1),
        session('2026-09-21', 2),
        session('2026-09-22', 3),
        session('2026-09-23', 4),
      ],
      OPTIONS,
    )

    expect(recent.map((entry) => entry.day)).toEqual([
      '2026-09-23',
      '2026-09-22',
      '2026-09-21',
    ])
    expect(recent.map((entry) => sessionDetailPath(entry.id))).toEqual(
      recent.map((entry) => `/history/${entry.id}`),
    )
  })
})

describe('quickStartPlan', () => {
  it('is absent until a completed workout with a location exists', () => {
    expect(quickStartPlan([], OPTIONS)).toBeNull()
    expect(
      quickStartPlan(
        [session('2026-09-24', 1, { completed_at: null, abandoned_at: '2026-09-24T09:30:00.000Z' })],
        OPTIONS,
      ),
    ).toBeNull()
    expect(
      quickStartPlan([session('2026-09-24', 1, { location_id: null })], OPTIONS),
    ).toBeNull()
  })

  // Was "sends the standing Goal and clamps the reused intensity into its
  // range": V4 REQ-005 sends the one Balanced program, whose range is 1–10.
  it('sends the Balanced program whatever Goal the session or profile stored', () => {
    const stale = quickStartPlan(
      [session('2026-09-23', 1, { goal_preset: 'hypertrophy', requested_intensity: 7 })],
      OPTIONS,
    )
    expect(stale).toMatchObject({
      goal: 'balanced',
      goalLabel: 'Balanced',
      input: { goal: 'balanced', requested_intensity: 7 },
    })

    // A one-workout Recovery is never repeated as Recovery.
    const recovery = quickStartPlan(
      [
        session('2026-09-23', 1, {
          goal_preset: 'active_recovery',
          session_focus: 'full_body',
          requested_duration_mins: 30,
          requested_intensity: 2,
        }),
      ],
      OPTIONS,
    )
    expect(recovery).toMatchObject({
      goalLabel: 'Balanced',
      summary: 'Full body · 30 min · intensity 2',
      input: { goal: 'balanced', requested_intensity: 2 },
    })

    expect(
      quickStartPlan(
        [session('2026-09-23', 1, { goal_preset: 'strength', requested_intensity: 10 })],
        OPTIONS,
      )?.input,
    ).toMatchObject({ goal: 'balanced', requested_intensity: 10 })
  })

  // Was "answers a plan with no request when the standing Goal is missing or
  // legacy": there is no stored Goal to read any more, so nothing withholds it.
  it('always carries a request, with no Settings refusal', () => {
    const plan = quickStartPlan([session('2026-09-23', 1, { goal_preset: null })], OPTIONS)

    expect(plan?.input).toMatchObject({ goal: 'balanced' })
    expect(plan).not.toHaveProperty('refusal')
  })

  it('reuses the latest completed request, not deload-adjusted results or old notes', () => {
    const plan = quickStartPlan(
      [
        session('2026-09-23', 1, {
          session_focus: 'upper_body',
          goal_preset: 'strength',
          requested_duration_mins: 50,
          effective_duration_target_mins: 35,
          requested_intensity: 8,
          effective_intensity: 5,
          generation_notes: 'Old one-off context',
        }),
      ],
      OPTIONS,
    )

    expect(plan).toMatchObject({
      goal: 'balanced',
      goalLabel: 'Balanced',
      input: {
        goal: 'balanced',
        focus: 'upper_body',
        requested_duration_mins: 50,
        requested_intensity: 8,
        location_id: LOCATION_ID,
        notes: null,
        deload: false,
      },
    })
  })
})
