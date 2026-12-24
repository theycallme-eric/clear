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

async function local(page: Page, baseURL: string) {
  await page.clock.setFixedTime(new Date(dateKey + 'T11:00:00Z'))
  await syntheticApp(page, new URL(baseURL).origin, { skin: 'mono', effects: 'off' })
  const track = {
    id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
    revision: 1, paused: false, activation_date: dateKey, time_zone: 'UTC',
    plan: both(dateKey, '2023-12-27'),
  }
  const requests: HyroxActivityMutation[] = []
  const heads: unknown[] = []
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
    if (intent.action !== 'record') throw Error('Expected a new checkoff')
    const lift = intent.link?.componentId === 'lift'
    heads.push({
      id: intent.id, user_id: track.user_id, track_id: track.id, component_id: intent.link?.componentId,
      actual: intent.actual, revision: 1, voided: false,
      planned: { date: dateKey, source: 'planned', contentRevision: revision,
        ...(lift ? { component: strength, contentId: strength.strengthId, doseOverrides: strength.doseOverrides }
          : { component: run }) },
    })
    return route.fulfill({ headers, json: { mutationId: intent.mutationId, replayed: false } })
  })
  return state
}

test('@hx-completion retries the same intent without shifting or guessing actuals', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const data = await local(page, baseURL!)
  await visit(path + dateKey)
  const check = runCheck(page)
  await expect(check).not.toBeChecked()
  await expect(logRun(page)).toBeDisabled()
  await expect(logLift(page)).toBeDisabled()
  await check.tap()
  await expect(page.getByRole('alert')).toContainText(/retry/i)
  await expect(check).not.toBeChecked()
  await expect(logRun(page)).toBeDisabled()
  data.status = 200
  let release!: () => void
  data.wait = new Promise<void>(resolve => { release = resolve })
  await page.getByRole('button', { name: 'Retry', exact: true }).tap()
  await expect(check).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: /Saving/ })).toBeVisible()
  const pending = await logRun(page).boundingBox()
  await check.dispatchEvent('click')
  release()
  await expect(check).toBeChecked()
  await expect(logRun(page)).toBeEnabled()
  expect(await logRun(page).boundingBox()).toEqual(pending)
  await expect(page.getByRole('status').filter({ hasText: /Track session checked off/ })).toHaveCount(1)
  await expect(logLift(page)).toBeDisabled()
  expect(data.requests).toHaveLength(2)
  expect(data.requests[1]).toEqual(data.requests[0])
  expect(data.requests[0]).toMatchObject({
    action: 'record', actual: { modality: 'run', date: dateKey },
    link: { source: 'planned', trackRevision: 1, componentId: 'run' },
  })
  expect(data.heads).toHaveLength(1)
  await checkA11y()
  await page.reload()
  await expect(check).toBeChecked()
  await page.getByRole('button', { name: 'Back to HYROX' }).tap()
  await expect(page.getByRole('button', { name: /Both, Partly complete/ })).toBeVisible()
})

test('@hx-completion checking strength leaves the controls in place', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  data.status = 200
  await visit(path + dateKey)
  await liftCheck(page).scrollIntoViewIfNeeded()
  const initial = await logLift(page).boundingBox()
  await liftCheck(page).dblclick()
  await expect(logLift(page)).toBeEnabled()
  expect(data.requests).toHaveLength(1)
  expect(await logLift(page).boundingBox()).toEqual(initial)
  await expect(logRun(page)).toBeDisabled()
})

test('@hx-completion stale credit reloads current status before undo', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  await visit(path + dateKey)
  data.status = 409
  data.heads.push({
    id: randomUUID(), user_id: data.track.user_id, track_id: data.track.id, component_id: 'run',
    actual: { title: 'Race prep', modality: 'run', date: dateKey, observations: { hr: 141 } },
    revision: 2, voided: false, planned: { source: 'planned', component: run, date: dateKey, contentRevision: revision },
  })
  await runCheck(page).press('Space')
  await expect(page.getByRole('alert')).toContainText(/reload/i)
  await expect(runCheck(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Reload day' }).tap()
  await expect(runCheck(page)).toBeChecked()
  await expect(logRun(page)).toBeEnabled()
  data.status = 503
  await runCheck(page).press('Space')
  await expect(page.getByRole('alert')).toContainText(/retry/i)
  await expect(runCheck(page)).toBeChecked()
  expect(data.requests[1]).toMatchObject({ action: 'void', revision: 2 })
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

signedOut('@hx-completion signed out cannot read or change assignments', async ({ page, visit }) => {
  let requests = 0
  await page.route(/\/rest\/v1\/(hyrox_|rpc\/mutate_hyrox_activity)/, route => {
    requests++
    return route.abort()
  })
  await visit(path + dateKey)
  expect(requests).toBe(0)
})

test('@hx-completion hosted owner completes Both, corrects and restores one credit independently', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx14-' + randomUUID().slice(0, 10) + '@example.com'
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
    await page.getByRole('group', { name: 'Upper push duration' }).getByRole('button', { name: '45 min' }).tap()
    await expect(page.locator('.hx-workout-overview')).toHaveAttribute('data-content-id', 'HXS-UPPER-A-45')
    await liftCheck(page).dblclick()
    await expect(liftCheck(page)).toBeChecked()
    await expect(logLift(page)).toBeEnabled()
    await expect(logRun(page)).toBeDisabled()
    const rows = await load()
    expect(rows).toHaveLength(1)
    const [lift] = rows
    expect(lift.actual.observations).toEqual({})
    expect(lift.planned).toEqual({
      component: { ...strength, chosenMinutes: 45, strengthId: 'HXS-UPPER-A-45' },
      date, source: 'planned', contentId: 'HXS-UPPER-A-45', doseOverrides: strength.doseOverrides,
      contentRevision: revision,
    })
    expect(await load(peer.accessToken)).toEqual([])
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'void', id: lift.id, userId: peer.user.id, mutationId: randomUUID(), revision: 1,
    } }, peer.accessToken)).ok).toBe(false)
    await page.reload()
    await expect(logLift(page)).toBeEnabled()
    const back = page.getByRole('button', { name: 'Back to HYROX' })
    await back.tap()
    await expect(page.getByRole('button', { name: /Both, Partly complete/ })).toBeVisible()
    await page.getByRole('button', { name: /Open .*Both/ }).first().tap()
    await runCheck(page).tap()
    await expect(logRun(page)).toBeEnabled()
    await page.reload()
    await expect(runCheck(page)).toBeChecked()
    await back.tap()
    await expect(page.getByRole('button', { name: /Both, Completed/ })).toBeVisible()
    await page.getByRole('button', { name: /Open .*Both/ }).first().tap()
    await expect(liftCheck(page)).toBeChecked()
    const observations = { note: 'Grip steady' }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'correct', id: lift.id, userId: owner.user.id, mutationId: randomUUID(), revision: 1,
      actual: { ...lift.actual, observations },
    } }, owner.accessToken)).ok).toBe(true)
    await liftCheck(page).tap()
    await page.getByRole('button', { name: 'Reload day' }).tap()
    await expect(liftCheck(page)).toBeChecked()
    await liftCheck(page).tap()
    await expect(logLift(page)).toBeDisabled()
    await expect(logRun(page)).toBeEnabled()
    expect((await load()).find(r => r.id === lift.id)).toMatchObject({ voided: true, actual: { observations } })
    await page.reload()
    await expect(liftCheck(page)).not.toBeChecked()
    await liftCheck(page).tap()
    await expect(logLift(page)).toBeEnabled()
    const saved = await load()
    expect(saved).toHaveLength(2)
    expect(saved.find(r => r.id === lift.id)).toMatchObject({ revision: 4, voided: false, actual: { observations } })
    expect(saved.find(r => r.component_id === 'run')?.actual.observations).toEqual({})
    expect(generations).toBe(0)
    await checkA11y()
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
