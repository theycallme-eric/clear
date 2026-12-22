import { describe, expect, it, vi } from 'vitest'
import { appAuthClients } from '../app/auth-client'
import { withActivities } from '../app/hyrox/activity-access'
import { ok } from '../state/errors'
import type { HyroxActivity, HyroxTrack } from '../state/schemas'
import { dayType, dayStatus } from '../ui/hyrox/flexible-plan-model'
import { calendarState } from '../app/hyrox/calendar'

const run = { id: 'r', kind: 'run', purpose: 'Tempo', targetMinutes: 20 } as const
const lift = {
  id: 's', kind: 'workout', sessionKind: 'strength', strengthId: 'HXS-UPPER-A-30',
  focus: 'upper', variant: 'A', chosenMinutes: 30,
} as const
const date = '2024-02-29'
const track: HyroxTrack = {
  id: 'one', user_id: 'owner', time_zone: 'UTC', activation_date: date, paused: false, revision: 1,
  plan: {
    version: 1, preparedForStartDate: '2024-02-28', lateEntryDates: [date], raceDate: '2024-03-03',
    contentRevision: 'draft-2026-12-21-bench',
    days: [
      { date: '2024-02-28', components: [{ ...run, id: 'early' }] },
      { date, components: [run, lift] },
      { date: '2024-03-01', components: [{ ...run, id: 'extra', optional: true }] },
      { date: '2024-03-02', components: [] },
      { date: '2024-03-03', components: [{ kind: 'workout', id: 'event', sessionKind: 'race' }] },
    ],
  },
}
function credit(id: string, changes: Partial<HyroxActivity> = {}): HyroxActivity {
  return {
    id, user_id: track.user_id, track_id: track.id, component_id: id, revision: 2,
    voided: false, actual: { date: '2024-03-02', title: 'Class', modality: 'other', observations: {} },
    planned: null, ...changes,
  }
}

describe('HYROX calendar', () => {
  it('excludes pre-start, voided, unrelated, outside and other owner credit', () => {
    const state = calendarState(track, [
      credit('r', { voided: true }), credit('s', { track_id: 'other' }),
      credit('s', { user_id: 'other' }), credit('independent', { component_id: null, track_id: null }),
    ])
    expect(dayType(state, '2024-02-28')).toBe('unplanned')
    expect(dayType(state, '2024-03-04')).toBe('unplanned')
    expect(dayType(state, '2024-03-02')).toBe('rest')
    expect(dayStatus(state, date)).toBe('todo')
    expect(dayStatus(state, '2024-03-02')).toBeUndefined()
  })

  it('counts required occurrences, independent of actual date, title and observations', () => {
    const partial = calendarState(track, [credit('s'), credit('extra')])
    expect(dayStatus(partial, date)).toBe('partial')
    expect(dayStatus(partial, '2024-03-01')).toBeUndefined()
    expect(dayStatus(partial, '2024-03-02')).toBeUndefined()
    expect(dayStatus(calendarState(track, [credit('s'), credit('r')]), date)).toBe('done')
  })

  it('does not treat an optional companion as a second required session', () => {
    const mixed = structuredClone(track)
    mixed.plan.days[1].components[1].optional = true
    expect(dayStatus(calendarState(mixed, [credit('s')]), date)).toBe('todo')
    expect(dayStatus(calendarState(mixed, [credit('r')]), date)).toBe('done')
  })
})

it('binds each activity operation to a fresh, matching owner session', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://synthetic-calendar.supabase.invalid')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'synthetic-placeholder')
  const session = (id: string) => ok({
    user: { id, email: 'example@example.com' }, accessToken: 'synthetic', refreshToken: 'synthetic', expiresAt: 1,
  })
  const read = vi.spyOn(appAuthClients().auth, 'getSession')
    .mockResolvedValueOnce(session('owner'))
    .mockResolvedValueOnce(session('other'))
    .mockResolvedValueOnce(ok(null))
  const operation = vi.fn(async () => ok([]))
  try {
    expect(await withActivities('owner', operation)).toEqual(ok([]))
    for (let i = 0; i < 2; i++) {
      expect(await withActivities('owner', operation)).toMatchObject({ ok: false, error: { code: 'AUTH_UNAUTHORIZED' } })
    }
    expect(read).toHaveBeenCalledTimes(3)
    expect(operation).toHaveBeenCalledTimes(1)
  } finally {
    read.mockRestore()
    vi.unstubAllEnvs()
  }
})
