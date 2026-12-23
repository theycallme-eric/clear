import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import type { HyroxActivity, HyroxActivityMutation } from '../src/state/schemas'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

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
    row.actual = intent.actual
    row.revision++
    return route.fulfill({ headers, json: { mutationId: intent.mutationId, replayed: false } })
  })
  return state
}


const save = (page: Page) => page.getByRole('button', { name: 'Save details' })
const saved = (page: Page) => page.getByRole('status').filter({ hasText: 'Details saved' })

test('@hx-details paused correction preserves drafts through validation, outage and stale revision', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const data = await local(page, baseURL!)
  await visit(path + dateKey)
  await expect(logLift(page)).toBeDisabled()
  await logRun(page).press('Enter')
  const hr = page.getByLabel('Average heart rate')
  const error = page.getByRole('alert')
  await hr.fill('150.5')
  await save(page).tap()
  await expect(error).toContainText(/heart rate/i)
  expect(data.requests).toHaveLength(0)
  await hr.fill('150')
  await save(page).tap()
  await expect(error).toContainText(/try again/i)
  await expect(hr).toHaveValue('150')
  data.status = 409
  data.heads[0].revision++
  data.heads[0].actual.observations.note = 'From phone'
  await save(page).tap()
  await expect(error).toContainText(/changed/i)
  expect(data.requests[1]).toEqual(data.requests[0])
  await expect(hr).toHaveValue('150')
  await expect(page.getByLabel('Activity note')).toHaveValue('From phone')
  data.status = 200
  let release!: () => void
  data.wait = new Promise<void>(resolve => { release = resolve })
  await save(page).tap()
  await expect(page.getByRole('status').filter({ hasText: 'Saving details' })).toBeVisible()
  const box = await save(page).boundingBox()
  release()
  await expect(saved(page)).toBeVisible()
  expect(await save(page).boundingBox()).toEqual(box)
  await checkA11y()
  expect(data.heads[0].actual.observations).toEqual({ hr: 150, note: 'From phone' })
  await page.reload()
  await expect(runCheck(page)).toBeChecked()
  await logRun(page).tap()
  await expect(hr).toHaveValue('150')
})

test('@hx-details ended Day still allows corrections', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!, '2023-12-28')
  data.track.paused = false
  data.status = 200
  await visit(path + dateKey)
  await expect(page.getByText(/Preparation ended/).first()).toBeVisible()
  await logRun(page).tap()
  await page.getByLabel('Activity note').fill('Historical')
  await save(page).tap()
  await expect(saved(page)).toBeVisible()
  expect(data.heads[0].actual.observations).toEqual({ note: 'Historical' })
})
const signedOut = test.extend({
  checkA11y: async ({ page, checkA11y }, use) => {
    await use(async () => {
      await expect(page).toHaveURL('/welcome')
      await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible()
      await checkA11y()
    })
  },
})

signedOut('@hx-details signed out cannot read or change assignments', async ({ page, visit }) => {
  let requests = 0
  await page.route(/\/rest\/v1\/(hyrox_|rpc\/mutate_hyrox_activity)/, route => {
    requests++
    return route.abort()
  })
  await visit(path + dateKey)
  expect(requests).toBe(0)
})

test('@hx-details hosted owner corrects the same run and workout', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx15-' + randomUUID().slice(0, 10) + '@example.com'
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

  try {
    const owner = await provision()
    const peer = await provision()
    const now = Date.now()

    const [date, raceDate] = [0, 1].map(index => new Date(now + index * 86400000).toISOString().slice(0, 10))
    const plan = both(date, raceDate)
    const created = await client.insertAs('hyrox_tracks', { activation_date: date, time_zone: 'UTC', plan }, owner.accessToken)
    expect(created.status).toBe(201)
    const [{ id: trackId }] = created.body as { id: string }[]
    async function load(token = owner.accessToken) {
      const rows = await client.selectAs('hyrox_activities', { track_id: 'eq.' + trackId }, token)
      expect(rows.status).toBe(200)
      return rows.body as HyroxActivity[]
    }
    let generations = 0
    page.on('request', request => {
      if (request.url().includes('/functions/v1/generate')) generations++
    })
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + date)
    await expect(logRun(page)).toBeDisabled()
    await expect(logLift(page)).toBeDisabled()
    await runCheck(page).tap()
    await logRun(page).tap()
    const [before] = await load()
    await enterRun(page, raceDate)
    const rows = await load()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: before.id, revision: 2, planned: before.planned, actual: {
      date: raceDate, observations: { distance: 5, distanceUnit: 'km', paceSeconds: 483, paceUnit: 'mi',
        hr: 144, purpose: 'Easy', elapsedSeconds: 1500, note: 'On trail' },
    } })
    expect(await load(peer.accessToken)).toEqual([])
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'correct', id: before.id, userId: peer.user.id, mutationId: randomUUID(), revision: 2, actual: before.actual,
    } }, peer.accessToken)).ok).toBe(false)
    await page.reload()
    await logRun(page).tap()
    await expect(page.getByLabel('Average pace')).toHaveValue('8:03')
    await page.getByRole('button', { name: 'Close details' }).tap()
    await liftCheck(page).tap()
    await logLift(page).tap()
    const lift = (await load()).find(row => row.component_id === 'lift')!
    await enterLift(page)
    await checkA11y()
    await page.reload()
    await logLift(page).tap()
    await expect(page.getByLabel('Load 1', { exact: true })).toHaveValue('20')
    const result = await load()
    expect(result).toHaveLength(2)
    expect(result.find(r => r.id === lift.id)).toMatchObject({ revision: 2, planned: lift.planned,
      actual: { observations: { loads: [{ exercise: 'Bench press', load: 20, unit: 'kg' }] } } })
    expect(generations).toBe(0)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})

async function enterRun(page: Page, raceDate: string) {
  await page.getByLabel('Actual date').fill(raceDate)
  await page.getByLabel('Elapsed time').fill('1500')
  await page.getByLabel('Run purpose').fill('Easy')
  await page.getByLabel('Distance', { exact: true }).fill('5')
  await save(page).tap()
  await expect(page.getByRole('alert')).toContainText(/unit/i)
  await page.getByLabel('Distance unit').selectOption('km')
  await expect(page.getByText(/5:00 \/ km/)).toBeVisible()
  await page.getByLabel('Average pace').fill('8:03')
  await page.getByLabel('Pace unit').selectOption('mi')
  await page.getByLabel('Average heart rate').fill('144')
  await page.getByLabel('Activity note').fill('On trail')
  await save(page).tap()
  await expect(saved(page)).toBeVisible()
}

async function enterLift(page: Page) {
  await page.getByRole('button', { name: 'Add load' }).tap()
  await page.getByLabel('Exercise 1').fill('Bench press')
  await page.getByLabel('Load 1', { exact: true }).fill('20')
  await page.getByLabel('Load unit 1').selectOption('kg')
  await save(page).tap()
  await expect(saved(page)).toBeVisible()
}

test('@hx-details active Day saves both forms with independent units', async ({ page, baseURL, visit, checkA11y }) => {
  const data = await local(page, baseURL!)
  data.status = 200
  data.track.paused = false
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, date: dateKey, modality: 'strength', observations: {} },
    planned: { date: dateKey, source: 'planned', contentRevision: revision, component: {
      ...strength, instructions: [...strength.instructions],
    }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
  })
  await visit(path + dateKey)
  await logRun(page).tap()
  await enterRun(page, '2023-12-27')
  await page.getByRole('button', { name: 'Close details' }).tap()
  await logLift(page).tap()
  await enterLift(page)
  await checkA11y()
  await page.getByLabel('Load unit 1').selectOption('lb')
  expect(Number(await page.getByLabel('Load 1', { exact: true }).inputValue())).toBeCloseTo(44.0925)
  await page.reload()
  await logLift(page).tap()
  await expect(page.getByLabel('Load 1', { exact: true })).toHaveValue('20')
  await expect(page.getByLabel('Load unit 1')).toHaveValue('kg')
})
