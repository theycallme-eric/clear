import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import type { HyroxActivity, HyroxActivityMutation } from '../../src/state/schemas'
import { syntheticApp } from '../effects/crt-live/harness'
import { expect } from '../fixtures'
import { backend } from './backend'

const revision = 'draft-2026-12-21-bench'
const run = {
  kind: 'run', id: 'run', title: 'Track session', purpose: 'speed', targetMinutes: 32, targetKm: 5,
  effort: 'Steady effort', display: {
    zone: 'Zone 3', intervals: '4 × 800 m', recovery: '90 s jog', pace: '5:30 / km',
    warmup: '8 min easy', cooldown: 'Walk home',
  },
} as const
const strength = {
  kind: 'workout', sessionKind: 'strength', id: 'lift', title: 'Upper push', instructions: ['Use the bench.'],
  strengthId: 'HXS-UPPER-A-60', chosenMinutes: 60, focus: 'upper', variant: 'A',
  doseOverrides: { mainSetsCap: 1, omitOptionalPractice: true },
} as const
const race = { kind: 'workout', sessionKind: 'race', id: 'race' } as const

const runCheck = (page: Page) => page.getByRole('checkbox', { name: 'Track session complete' })
const liftCheck = (page: Page) => page.getByRole('checkbox', { name: 'Upper push complete' })
const logRun = (page: Page) => page.getByRole('button', { name: 'Log run', exact: true })
const logLift = (page: Page) => page.getByRole('button', { name: 'Log workout', exact: true })
const path = '/hyrox/day/'
const dateKey = '2023-12-26'
function both(date: string, raceDate: string) {
  return {
    version: 1, contentRevision: revision, preparedForStartDate: date, raceDate,
    days: [{ date, components: [run, strength] }, { date: raceDate, components: [race] }],
  }
}

async function local(page: Page, baseURL: string, today = dateKey) {
  await page.clock.setFixedTime(new Date(today + 'T11:00:00Z'))
  await syntheticApp(page, new URL(baseURL).origin, { skin: 'mono', effects: 'off' })
  const track = {
    id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
    revision: 1, paused: true, activation_date: dateKey, time_zone: 'UTC',
    plan: both(dateKey, '2023-12-27'),
  }
  const requests: HyroxActivityMutation[] = []
  const heads: HyroxActivity[] = [{
    id: randomUUID(), user_id: track.user_id, track_id: track.id, component_id: run.id,
    actual: { title: run.title, modality: 'run', date: dateKey, observations: {} },
    revision: 1, voided: false, planned: { date: dateKey, source: 'planned', contentRevision: revision, component: { ...run, display: { ...run.display } } },
  }]
  const headers = { 'access-control-allow-origin': '*' }
  const state = { status: 503, wait: Promise.resolve(), requests, heads, track }
  await page.route(/\/rest\/v1\/(hyrox_(tracks|activities)|rpc\/mutate_hyrox_activity)/, async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    if (request.method() === 'GET') {
      return route.fulfill({ headers, json: request.url().includes('hyrox_tracks') ? [track] : heads })
    }
    const intent: HyroxActivityMutation = request.postDataJSON().p_request
    requests.push(intent)
    await state.wait
    if (state.status !== 200) return route.fulfill({ headers, status: state.status, json: {} })
    if (intent.action !== 'correct') throw Error('Expected correction')
    const row = heads.find(item => item.id === intent.id)!
    expect(intent.revision).toBe(row.revision)
    // The RPC consumes correction markers before returning the activity head.
    const actual = { ...intent.actual }
    delete actual.summaryVersion
    delete actual.strengthVersion
    row.actual = actual
    row.revision++
    return route.fulfill({ headers, json: { mutationId: intent.mutationId, replayed: false } })
  })
  return state
}


export async function provision(client: ReturnType<typeof backend.client>, ids: string[], task: 'hx15' | 'hx16' | 'hx17' | 'hx27' | 'hx18' | 'hx29' | 'hx36' | 'hx20' | 'hx37' | 'hx21' | 'hx30' | 'hx22' | 'hx31' | 'hx32' | 'hx33' | 'hx34' | 'hx25' = 'hx15') {
  const email = 'clear-e2e-' + namespaceId() + '-' + task + '-' + randomUUID().slice(0, 10) + '@example.com'
  const { id } = await client.ensureConfirmedUser(email)
  ids.push(id)
  const { accessToken, refreshToken, userId } = await client.mintSession(email)
  expect(userId).toBe(id)
  expect((await client.rpcAs('complete_onboarding', {
    p_location_name: 'Training gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
    p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
    p_avoid_patterns: [], p_note: null,
  }, accessToken)).ok).toBe(true)
  return { user: { id, email }, accessToken, refreshToken, expiresAt: Date.now() + 1800000 }
}

export { local, dateKey, path, both, runCheck, liftCheck, logRun, logLift, strength, revision }
