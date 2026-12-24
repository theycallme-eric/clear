import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { makeSessionRow } from '../src/test/factories'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, logRun, path as dayPath, provision } from './support/hyrox-details'

test.use({ timezoneId: 'America/New_York' })
const owner = '00000000-0000-4000-8000-000000000061'
const headers = { 'access-control-allow-origin': '*' }
const week = (page: Page) => page.getByRole('list', { name: 'This week' })
const streak = (page: Page, days: number) => page.getByText('Current streak: ' + days + (days === 1 ? ' day' : ' days'), { exact: true })
const history = (page: Page, days: number) => page.getByText(days + '-day streak', { exact: true })
function run(date: string) {
  return { id: randomUUID(), user_id: owner, planned: null, component_id: null, track_id: null,
    revision: 1, voided: false, actual: { date, modality: 'run', title: 'Morning run', observations: {} } }
}

for (const [date, instant] of [
  ['2026-03-08', '2026-03-09T04:00:00Z'],
  ['2026-11-01', '2026-11-02T05:00:00Z'],
  ['2023-12-31', '2024-01-01T05:00:00Z'],
]) {
  test('AC-071 Distinct dates across local midnight, rest and pause on ' + date, async ({ page, baseURL, visit }) => {
    await page.clock.setFixedTime(new Date(Date.parse(instant) - 1000))
    await syntheticApp(page, new URL(baseURL!).origin, { skin: 'clear', effects: 'off' })
    const marks = ['rest', 'vacation'].map((reason, index) => ({
      id: randomUUID(), user_id: owner, day: addDays(date, index - 2), reason, note: null,
      created_at: instant, updated_at: instant,
    }))
    const clear = makeSessionRow({ user_id: owner, date, completed_at: new Date(Date.parse(instant) - 2000).toISOString() })
    const rows = [run(addDays(date, -3)), run(date), run(date), run(addDays(date, 1))]
    await page.route(/\/rest\/v1\/(workout_sessions|hyrox_activities|rest_days)/, route => {
      if (route.request().method() !== 'GET') return route.fallback()
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ headers, json: path.endsWith('workout_sessions') ? [clear] : path.endsWith('rest_days') ? marks : rows })
    })
    await visit('/')
    await expect(streak(page, 2)).toBeVisible()
    await page.clock.setFixedTime(new Date(instant))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(streak(page, 3)).toBeVisible()
    await visit('/history')
    await expect(history(page, 3)).toBeVisible()
    await expect(week(page).locator('[data-day-state="workout"]')).toHaveCount(1)
    await page.getByRole('button', { name: 'Home', exact: true }).tap()
    await expect(streak(page, 3)).toBeVisible()
  })
}

test('AC-071 Incomplete reads offer retry and only eligible performed work counts', async ({ page, baseURL, visit, checkA11y }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-03-07T17:00:00Z'))
  await syntheticApp(page, new URL(baseURL!).origin, { skin: 'mono', effects: 'off' })
  const note = run('2026-03-05')
  const rows = [
    run('2026-03-07'), run('2026-03-08'), { ...run('2026-03-05'), voided: true },
    { ...note, actual: { ...note.actual, modality: 'other', observations: { note: 'Recovery' } } },
  ]
  const clear = makeSessionRow({ user_id: owner, date: '2026-03-06', completed_at: '2026-03-07T04:59:59Z' })
  const sessions = [clear, makeSessionRow({ user_id: owner, id: randomUUID(), date: '2026-03-05',
    counts_for_streak: false, completed_at: '2026-03-05T12:00:00Z' })]
  let fail = true
  await page.route(/\/rest\/v1\/(workout_sessions|hyrox_activities|rpc\/streak_sessions)/, route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    const path = new URL(request.url()).pathname
    if (path.endsWith('streak_sessions')) return route.fulfill({ headers, json: [
      { session_id: clear.id, completed_at: clear.completed_at, counts_for_streak: true },
    ] })
    if (path.endsWith('workout_sessions')) return route.fulfill({ headers, json: request.url().includes('id=eq.' + clear.id) ? [clear] : sessions })
    return route.fulfill({ headers, status: fail ? 503 : 200, json: fail ? {} : rows })
  })
  for (const path of ['/', '/history']) {
    fail = true
    await visit(path)
    await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
    await expect(page.getByText('This week didn’t load')).toBeVisible()
    await expect(page.getByText(/No streak yet|0-day streak|Current streak:/)).toHaveCount(0)
    fail = false
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.focus()
    await expect(retry).toBeFocused()
    await retry.press('Enter')
    await expect(path === '/' ? streak(page, 2) : history(page, 2)).toBeVisible()
    await expect(week(page).getByRole('listitem')).toHaveCount(7)
    expect(await week(page).evaluate(el => {
      const card = el.closest('.clr-card')!
      return el.scrollWidth <= el.clientWidth && card.scrollWidth <= card.clientWidth
    })).toBe(true)
    await checkA11y()
  }
  await visit('/summary')
  const card = page.locator('.clr-card').filter({ has: page.getByRole('heading', { name: 'Streak' }) })
  await expect(card.getByText('2 days', { exact: true })).toBeVisible()
})

test('AC-071 Editing a performed date in Day updates Home and History across weeks', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  data.status = 200
  const run = data.heads[0]
  for (const date of [dateKey, addDays(dateKey, -1)]) {
    data.heads.push({ ...run, id: randomUUID(), track_id: null, component_id: null, planned: null,
      actual: { ...run.actual, date } })
  }
  await visit('/')
  await expect(streak(page, 2)).toBeVisible()
  await visit(dayPath + dateKey)
  await logRun(page).tap()
  const dialog = page.getByRole('dialog')
  const performed = dialog.getByRole('button', { name: /Performed on/ })
  await performed.tap()
  await dialog.getByRole('button', { name: 'Sun, Dec 24, 2023', exact: true }).press('Enter')
  await expect(performed).toBeFocused()
  await dialog.getByRole('button', { name: 'Save details' }).tap()
  await expect(logRun(page)).toBeFocused()
  expect(data.requests).toMatchObject([{ action: 'correct', id: run.id, actual: { date: '2023-12-24' } }])
  await visit('/history')
  await expect(history(page, 3)).toBeVisible()
  await expect(week(page).locator('[data-day-state="workout"]')).toHaveCount(2)
  await page.getByRole('button', { name: 'Home', exact: true }).tap()
  await expect(streak(page, 3)).toBeVisible()
})

test('AC-071 Backdate across Monday, undo, restore, replay and reauthenticate', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const athlete = await provision(client, ids, 'hx37')
    const peer = await provision(client, ids, 'hx37')
    const now = new Date()
    // The backend requires activation today. Perform both on Monday,
    // then backdate just the run to the Sunday before the plan.
    const activation = now.toISOString().slice(0, 10)
    const date = addDays(activation, -((now.getUTCDay() + 6) % 7))
    const prior = addDays(date, -1)
    const track = await client.insertAs('hyrox_tracks', {
      activation_date: activation, time_zone: 'UTC', plan: both(activation, addDays(activation, 1)),
    }, athlete.accessToken)
    expect(track.status).toBe(201)
    const [{ id: trackId }] = track.body as { id: string }[]
    const userId = athlete.user.id
    const link = { trackId, source: 'planned', componentId: 'run', trackRevision: 1 }
    const id = randomUUID()
    const actual = { date, title: 'Run', modality: 'run', observations: {} }
    async function mutate(request: object, replayed = false) {
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        id, mutationId: randomUUID(), userId, ...request,
      } }, athlete.accessToken)
      expect(result.status).toBe(200)
      expect(result.body).toMatchObject({ replayed })
    }
    await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'))
    await visit('/welcome')
    async function login(session: typeof athlete) {
      await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify({
        ...value, expiresAt: Date.now() + 1800000,
      })), session)
      await visit('/')
    }
    async function logout() {
      await visit('/settings')
      await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
      await expect(page).toHaveURL('/welcome')
      await visit('/history')
      await expect(page).toHaveURL(/\/welcome/)
      await expect(week(page)).toHaveCount(0)
    }
    async function verify(days: number) {
      await visit('/')
      await expect(days ? streak(page, days) : page.getByText('No streak yet.', { exact: true })).toBeVisible()
      await visit('/history')
      await expect(days ? history(page, days) : page.getByText('No streak yet.', { exact: true })).toBeVisible()
      await expect(week(page).locator('[data-day-state="workout"]')).toHaveCount(days ? 1 : 0)
    }
    expect((await client.rpcAs('save_body_weight', {
      p_request: { action: 'insert', userId, date: prior, amount: 70, unit: 'kg' },
    }, athlete.accessToken)).ok).toBe(true)
    await login(athlete)
    await verify(0)
    await mutate({ action: 'record', actual, link })
    await mutate({ action: 'record', id: randomUUID(), actual: { ...actual, title: 'Lift', modality: 'strength' },
      link: { ...link, componentId: 'lift' } })
    await verify(1)
    const correct = { mutationId: randomUUID(), action: 'correct', revision: 1, actual: { ...actual, date: prior } }
    await mutate(correct)
    await verify(2)
    await mutate({ action: 'void', revision: 2 })
    await mutate(correct, true)
    await verify(1)
    await mutate({ action: 'restore', revision: 3 })
    await verify(2)
    const denied = await client.selectAs('hyrox_activities', { track_id: 'eq.' + trackId }, peer.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    await logout()
    await login(peer)
    await verify(0)
    await logout()
    const fresh = await client.mintSession(athlete.user.email)
    expect(fresh.userId).toBe(userId)
    await login({ ...athlete, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken })
    await verify(2)
  } finally {
    await Promise.all(ids.map(userId => client.deleteUser(userId)))
  }
})
