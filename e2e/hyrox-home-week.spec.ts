import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { makeSessionRow } from '../src/test/factories'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, provision } from './support/hyrox-details'

const owner = '00000000-0000-4000-8000-000000000061'
const strip = (page: Page) => page.getByRole('list', { name: 'This week' })
const workouts = (page: Page) => strip(page).locator('[data-day-state="workout"]')
const headers = { 'access-control-allow-origin': '*' }

function run(date: string) {
  return { id: randomUUID(), user_id: owner, planned: null, component_id: null, track_id: null,
    revision: 1, voided: false, actual: { date, modality: 'run', title: 'Morning run', observations: {} } }
}

function rest(day: string, reason: string) {
  const time = day + 'T12:00:00Z'
  return { id: randomUUID(), user_id: owner, day, reason, note: null, created_at: time, updated_at: time }
}

test.use({ timezoneId: 'America/New_York' })

test('AC-069 Home retries without false rest and merges only performed dates', async ({ page, baseURL, visit, checkA11y }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-03-07T20:00:00Z'))
  await syntheticApp(page, new URL(baseURL!).origin, { skin: 'mono', effects: 'off' })
  const note = run('2026-03-04')
  const rows = [
    run('2026-03-02'), run('2026-03-02'), run('2026-03-07'), run('2026-03-08'),
    { ...note, actual: { ...note.actual, modality: 'other', observations: { note: 'Recovery' } } },
    { ...run('2026-03-05'), voided: true },
  ]
  let fail = true
  await page.route(/\/rest\/v1\/(workout_sessions|hyrox_activities|rest_days)/, route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('workout_sessions')) return route.fulfill({ headers, json: [
      makeSessionRow({ user_id: owner, date: '2026-03-02', completed_at: '2026-03-03T04:59:59Z' }),
      makeSessionRow({ id: randomUUID(), user_id: owner, date: '2026-03-03', completed_at: '2026-03-04T04:59:59Z' }),
      makeSessionRow({ id: randomUUID(), user_id: owner, date: '2026-03-06', started_at: null, completed_at: null }),
    ] })
    if (path.endsWith('rest_days')) return route.fulfill({ headers, json: [rest('2026-03-07', 'sick')] })
    return route.fulfill({ headers, status: fail ? 503 : 200, json: fail ? {} : rows })
  })
  await visit('/')
  await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
  await expect(page.getByText('This week didn’t load')).toBeVisible()
  await expect(strip(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Rest day' })).toHaveCount(0)
  fail = false
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await retry.focus()
  await expect(retry).toBeFocused()
  await retry.press('Enter')
  await expect(strip(page).getByRole('listitem')).toHaveCount(7)
  await expect(workouts(page)).toHaveCount(3)
  await expect(workouts(page).nth(1)).toContainText('Tue 3 Mar 2026: Workout')
  await expect(workouts(page).first()).toContainText('Mon 2 Mar 2026: Workout')
  await expect(workouts(page).last()).toContainText('Sat 7 Mar 2026 (today): Workout')
  await expect(workouts(page).last()).not.toContainText('Unwell')
  await expect(strip(page).getByRole('listitem').last()).toContainText('Upcoming')
  await expect(page.getByRole('region', { name: 'Rest day' })).toHaveCount(0)
  expect(await strip(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await checkA11y()
})

for (const [date, instant, next] of [
  ['2026-03-08', '2026-03-09T04:00:00Z', 'Mon 9 Mar 2026'],
  ['2026-11-01', '2026-11-02T05:00:00Z', 'Mon 2 Nov 2026'],
  ['2023-12-31', '2024-01-01T05:00:00Z', 'Mon 1 Jan 2024'],
]) {
  test('AC-070 Home crosses local midnight with rest and pause marks on ' + date, async ({ page, baseURL, visit }) => {
    await page.clock.setFixedTime(new Date(Date.parse(instant) - 1000))
    await syntheticApp(page, new URL(baseURL!).origin, { skin: 'clear', effects: 'off' })
    await page.route(/\/rest\/v1\/(hyrox_activities|rest_days)/, route => {
      if (route.request().method() !== 'GET') return route.fallback()
      const marks = [rest(addDays(date, -1), 'rest'), rest(date, 'vacation')]
      return route.fulfill({ headers, json: route.request().url().includes('rest_days')
        ? marks : [run(addDays(date, -2)), run(addDays(date, 1))] })
    })
    await visit('/')
    await expect(workouts(page)).toHaveCount(1)
    const cells = strip(page).getByRole('listitem')
    await expect(cells.nth(5)).toContainText('Rest — Rest day')
    await expect(cells.last()).toContainText('(today): Rest — Away')
    await page.getByRole('button', { name: 'Change reason' }).tap()
    await expect(page.getByRole('combobox', { name: 'Reason' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Change reason' })).toBeFocused()
    await page.clock.setFixedTime(new Date(instant))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(cells.first()).toContainText(next + ' (today): Workout')
    await expect(workouts(page)).toHaveCount(1)
    await expect(page.getByRole('region', { name: 'Rest day' })).toHaveCount(0)
  })
}

test('AC-069 AC-070 Linked Both, pre-activation corrections and account isolation after reload', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const athlete = await provision(client, ids, 'hx36')
    const peer = await provision(client, ids, 'hx36')
    const date = new Date().toISOString().slice(0, 10)
    const prior = addDays(date, -7)
    const track = await client.insertAs('hyrox_tracks', {
      activation_date: date, time_zone: 'UTC', plan: both(date, addDays(date, 1)),
    }, athlete.accessToken)
    expect(track.status).toBe(201)
    const [{ id: trackId }] = track.body as { id: string }[]
    const link = { trackId, source: 'planned', componentId: 'run', trackRevision: 1 }
    const id = randomUUID()
    const lift = randomUUID()
    const actual = { date, title: 'Run', modality: 'run', observations: {} }
    async function mutate(request: object) {
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        id, mutationId: randomUUID(), userId: athlete.user.id, ...request,
      } }, athlete.accessToken)
      expect(result.status).toBe(200)
    }
    expect((await client.rpcAs('save_body_weight', {
      p_request: { action: 'insert', userId: athlete.user.id, date: prior, amount: 70, unit: 'kg' },
    }, athlete.accessToken)).ok).toBe(true)
    await mutate({ action: 'record', actual, link })
    await mutate({ action: 'record', id: lift, actual: { ...actual, title: 'Lift', modality: 'strength' },
      link: { ...link, componentId: 'lift' } })
    await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'))
    await visit('/welcome')
    async function login(session: typeof athlete) {
      await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify({
        ...value, expiresAt: Date.now() + 1800000,
      })), session)
      await visit('/')
    }
    async function week(day: string, trained: boolean) {
      await page.clock.setFixedTime(new Date(day + 'T12:00:00Z'))
      await page.reload()
      await expect(strip(page).getByRole('listitem')).toHaveCount(7)
      await expect(workouts(page)).toHaveCount(trained ? 1 : 0)
      if (trained) await expect(workouts(page)).toContainText('(today): Workout')
      else await expect(page.getByText('No sessions this week yet.')).toBeVisible()
    }
    await login(athlete)
    await week(date, true)
    await week(prior, false)
    await mutate({ action: 'correct', revision: 1, actual: { ...actual, date: prior } })
    await week(date, true)
    await week(prior, true)
    await mutate({ action: 'void', revision: 2 })
    await week(date, true)
    await week(prior, false)
    await mutate({ action: 'restore', revision: 3 })
    await mutate({ action: 'void', id: lift, revision: 1 })
    await week(date, false)
    await week(prior, true)
    await mutate({ action: 'restore', id: lift, revision: 2 })
    await week(date, true)
    const denied = await client.selectAs('hyrox_activities', { track_id: 'eq.' + trackId }, peer.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    async function logout() {
      await visit('/settings')
      await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
      await expect(page).toHaveURL('/welcome')
      await visit('/')
      await expect(page).toHaveURL('/welcome')
      await expect(strip(page)).toHaveCount(0)
    }
    await logout()
    await login(peer)
    await week(date, false)
    await logout()
    const { accessToken, refreshToken, userId } = await client.mintSession(athlete.user.email)
    expect(userId).toBe(athlete.user.id)
    await login({ user: athlete.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await week(date, true)
    await week(prior, true)
  } finally {
    await Promise.all(ids.map(userId => client.deleteUser(userId)))
  }
})
