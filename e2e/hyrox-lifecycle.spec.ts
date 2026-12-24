import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

const owner = '00000000-0000-4000-8000-000000000061'
const start = '2024-03-01'
const run = { kind: 'run', id: 'easy', purpose: 'easy', targetMinutes: 20 }
const event = { kind: 'workout', sessionKind: 'race', id: 'event' }
const actual = { modality: 'run', title: 'First run', date: start, observations: { elapsedSeconds: 1220 } }
function schedule(today: string) {
  const date = (n: number) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10)
  return {
    version: 1, contentRevision: 'draft-2026-12-21-bench', preparedForStartDate: date(-1),
    lateEntryDates: [today], raceDate: date(3), goal: 'Ready together',
    days: [
      { date: date(-1), components: [] }, { date: today, components: [run] },
      { date: date(1), components: [{ ...run, id: 'late' }] },
      { date: date(2), components: [] }, { date: date(3), components: [event] },
    ],
  }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const open = (page: Page) => button(page, 'Track settings').tap()
const raceField = (page: Page) => page.getByRole('button', { name: /^Race date,/ })
const picker = (page: Page) => page.getByRole('group', { name: 'Calendar picker' })
const main = (page: Page) => page.getByRole('main')

async function fixture(page: Page, baseURL: string, now = '2024-02-29T12:00:00Z', paused = false) {
  await page.clock.setFixedTime(new Date(now))
  const app = await syntheticApp(page, new URL(baseURL).origin, { skin: paused ? 'clear' : 'mono', effects: 'off' })
  const row = { id: randomUUID(), user_id: owner, revision: 1, activation_date: start,
    time_zone: 'Pacific/Kiritimati', paused, plan: schedule(start) }
  const record = { id: randomUUID(), user_id: owner, track_id: row.id, revision: 1, voided: false, component_id: run.id,
    planned: { component: run, source: 'planned', date: start, contentRevision: row.plan.contentRevision }, actual }
  const data = { row, record, writes: [] as unknown[], attempts: [] as unknown[], fail: false }
  const headers = { 'access-control-allow-origin': '*' }
  await page.route(/\/rest\/v1\/(hyrox_(tracks|activities)|rpc\/mutate_hyrox_activity)/, route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    const url = new URL(request.url())
    if (request.method() === 'GET') return route.fulfill({ headers, json: [
      url.pathname.endsWith('hyrox_tracks') ? data.row : data.record,
    ] })
    const body = request.postDataJSON()
    if (request.method() === 'PATCH') {
      expect(url.searchParams.get('user_id')).toBe('eq.' + owner)
      expect(url.searchParams.get('id')).toBe('eq.' + row.id)
      expect(url.searchParams.get('revision')).toBe('eq.' + data.row.revision)
      data.writes.push(body)
      if (data.fail) return route.fulfill({ status: 503, headers, json: { message: 'Private failure' } })
      data.row = { ...data.row, ...body }
      return route.fulfill({ headers, json: [data.row] })
    }
    expect(url.pathname).toBe('/rest/v1/rpc/mutate_hyrox_activity')
    const change = body.p_request
    expect(change).toMatchObject({ action: 'correct', userId: owner, id: record.id, revision: record.revision })
    data.attempts.push(change)
    if (data.fail) return route.fulfill({ status: 503, headers, json: {} })
    data.record = { ...record, actual: change.actual, revision: 2 }
    return route.fulfill({ headers, json: { mutationId: change.mutationId, replayed: false } })
  })
  return { app, data }
}

test('@hx-lifecycle reviews dates, anchors and goal before saving, cancels and retries', async ({
  page, baseURL, visit, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { app, data } = await fixture(page, baseURL!)
  await visit('/hyrox?view=week&date=2024-03-05')
  await open(page)
  await page.addStyleTag({ content: `
    html { font-size: 125% !important }
    main.clr-screen { --shell-inset-bottom: 34px !important; --label-sm-size: 18px !important }
  ` })
  await expect(main(page)).toHaveCSS('--shell-inset-bottom', '34px')
  const race = raceField(page)
  await expect(race).toHaveAccessibleName('Race date, Mon, Mar 4, 2024')
  const goal = page.getByLabel(/Preparation goal/)
  const review = button(page, 'Review changes')
  await race.tap()
  await expect(button(page, 'Previous month')).toBeDisabled()
  await expect(button(page, 'Fri, Mar 1, 2024')).toHaveAttribute('aria-current', 'date')
  await expect(button(page, 'Mon, Mar 4, 2024')).toBeFocused()
  await expect(button(page, 'Mon, Mar 4, 2024')).toHaveCSS('font-size', '18px')
  await checkA11y()
  expect(await picker(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await picker(page).getByRole('button', { name: 'Cancel' }).tap()
  await expect(race).toBeFocused()
  await expect(review).toBeDisabled()
  await race.tap()
  await button(page, 'Sat, Mar 2, 2024').tap()
  await review.tap()
  await expect(page.getByRole('alert')).toContainText(/session/i)
  await expect(button(page, 'Save changes')).toHaveCount(0)
  expect(data.writes).toEqual([])
  await race.tap()
  await button(page, 'Wed, Mar 6, 2024').tap()
  await expect(race).toBeFocused()
  await goal.fill('   ')
  await review.tap()
  await expect(page.getByRole('alert')).toContainText(/goal/i)
  await goal.fill('Try again')
  await review.tap()
  await expect(main(page)).toContainText(/2024-03-04.*2024-03-05.*unplanned/i)
  await button(page, 'Cancel').tap()
  await expect(main(page)).toContainText('Ready together')
  expect(data.writes).toEqual([])
  await open(page)
  await race.tap()
  await button(page, 'Wed, Mar 6, 2024').tap()
  await expect(race).toBeFocused()
  await goal.fill('')
  const anchor = page.getByRole('checkbox', { name: /2024-03-02/ })
  await anchor.focus()
  await page.keyboard.press('Space')
  await expect(anchor).toBeChecked()
  await review.tap()
  await checkA11y()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  data.fail = true
  await button(page, 'Save changes').tap()
  await expect(page.getByRole('alert')).toContainText(/try again/i)
  expect(data.row.plan).toEqual(schedule(start))
  data.fail = false
  await button(page, 'Save changes').tap()
  await expect(main(page)).toContainText('5 days to race')
  await page.reload()
  await expect(main(page)).toContainText('5 days to race')
  await expect(page.getByLabel('Race date Mar 6, 2024')).toHaveAttribute('datetime', '2024-03-06')
  await expect(page.getByRole('tabpanel', { name: 'Plan' })).toHaveAttribute('data-view', 'week')
  await expect(page.getByRole('button', { name: /Open Mon, Mar 4, Unplanned/ })).toBeVisible()
  await page.getByRole('tab', { name: 'Progress' }).tap()
  await expect(page.getByRole('tabpanel', { name: 'Progress' })).toContainText('Started · ' + start)
  expect(data.row.plan.goal).toBeUndefined()
  expect(data.row.plan).toMatchObject({ anchors: [{ componentId: 'late', date: '2024-03-02' }] })
  expect(data.row.plan.days.map(day => day.components).flat()).toEqual(schedule(start).days.map(day => day.components).flat())
  expect(data.writes).toEqual(Array(2).fill({ revision: 2, plan: data.row.plan }))
  expect(data.attempts).toEqual([])
  app.assertReadOnly()
})

test('@hx-lifecycle direct setup selects a future date by keyboard in the track zone', async ({
  page, baseURL, visit,
}) => {
  const { data } = await fixture(page, baseURL!, '2024-03-01T12:00:00Z')
  await visit('/hyrox/setup')
  const race = raceField(page)
  await race.press('Enter')
  await expect(button(page, 'Fri, Mar 1, 2024')).toBeDisabled()
  await expect(button(page, 'Sat, Mar 2, 2024')).toHaveAttribute('aria-current', 'date')
  await page.keyboard.press('ArrowRight')
  await expect(button(page, 'Tue, Mar 5, 2024')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(race).toBeFocused()
  await expect(button(page, 'Review changes')).toBeDisabled()
  expect(data.writes).toEqual([])
  await race.press('Enter')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(race).toBeFocused()
  await button(page, 'Review changes').tap()
  await button(page, 'Save changes').tap()
  await expect(main(page)).toContainText('3 days to race')
  await page.reload()
  await expect(page.getByLabel('Race date Mar 5, 2024')).toHaveAttribute('datetime', '2024-03-05')
  await expect(main(page)).toContainText('3 days to race')
  expect(data.row.plan.raceDate).toBe('2024-03-05')
  expect(data.writes).toHaveLength(1)
})

test('@hx-lifecycle protects newer account data at confirmation', async ({ page, baseURL, visit }) => {
  const { data } = await fixture(page, baseURL!)
  await visit('/hyrox/setup')
  await page.getByLabel(/Preparation goal/).fill('Local goal')
  await button(page, 'Review changes').tap()
  await expect(button(page, 'Save changes')).toBeVisible()
  data.row = { ...data.row, revision: 2, plan: { ...data.row.plan, goal: 'Another device' } }
  await button(page, 'Save changes').tap()
  await expect(page.getByRole('alert')).toContainText(/changed/i)
  await button(page, 'Reload saved track').tap()
  await expect(main(page)).toContainText('Another device')
  expect(data.writes).toEqual([])
})

test('@hx-lifecycle local midnight ends even paused tracks and permits only historical correction', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const { data } = await fixture(page, baseURL!, '2024-03-04T09:59:59Z', true)
  await visit('/hyrox')
  await expect(main(page)).toContainText('0 days to race')
  await expect(main(page)).toContainText('Track paused')
  await page.clock.setFixedTime(new Date('2024-03-04T10:00:00Z'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(main(page)).toContainText('Preparation ended')
  await page.reload()
  await expect(main(page)).toContainText('Preparation ended')
  await open(page)
  await expect(raceField(page)).toHaveCount(0)
  await expect(button(page, 'Resume track')).toHaveCount(0)
  await page.getByLabel('Activity note').fill('Steady finish')
  data.fail = true
  await button(page, 'Save correction').tap()
  await expect(page.getByRole('alert')).toContainText(/try again/i)
  data.fail = false
  await button(page, 'Save correction').tap()
  await expect(page.getByLabel('Activity note')).toHaveValue('Steady finish')
  await expect(main(page)).toContainText('Correction saved')
  await page.reload()
  await expect(page.getByLabel('Activity note')).toHaveValue('Steady finish')
  await checkA11y()
  expect(data.attempts).toHaveLength(2)
  expect(data.attempts[1]).toEqual(data.attempts[0])
  expect(data.record.actual).toEqual({ ...actual, observations: { ...actual.observations, note: 'Steady finish' } })
  expect(data.writes).toEqual([])
  await visit('/hyrox/day/' + start)
  await expect(main(page)).toContainText('Preparation ended')
  await expect(main(page)).toContainText('Run · easy')
  await expect(page.getByRole('button', { name: /edit plan|^complete|^check off/i })).toHaveCount(0)
})

const signedOut = test.extend({
  checkA11y: async ({ page, checkA11y }, use) => {
    await use(async () => {
      await expect(page).toHaveURL('/welcome')
      await expect(button(page, 'Get started')).toBeVisible()
      await checkA11y()
    })
  },
})
signedOut('@hx-lifecycle requires authentication for lifecycle changes', async ({ page, visit }) => {
  await visit('/hyrox/setup')
  await expect(button(page, 'Review changes')).toHaveCount(0)
})

test('@hx-lifecycle hosted owner keeps activation and credit through edits, pause, correction and resume', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120000)
  const client = backend.client()
  const ids: string[] = []
  async function account() {
    const email = 'clear-e2e-' + namespaceId() + '-hx10-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const session = await client.mintSession(email)
    expect(session.userId).toBe(id)
    const result = await client.rpcAs('complete_onboarding', {
      p_location_name: 'Lifecycle gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, session.accessToken)
    expect(result.ok).toBe(true)
    return { id, email, session }
  }
  try {
    const user = await account()
    const other = await account()
    expect(other.id).not.toBe(user.id)
    const token = user.session.accessToken
    const filter = { user_id: 'eq.' + user.id }
    const today = new Date().toISOString().slice(0, 10)
    const plan = schedule(today)
    const inserted = await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan }, token)
    expect(inserted.status).toBe(201)
    const [{ id: trackId }] = inserted.body as { id: string }[]
    const record = { mutationId: randomUUID(), action: 'record', userId: user.id, id: randomUUID(),
      actual: { ...actual, date: today }, link: { trackId, componentId: 'easy', trackRevision: 1, source: 'planned' } }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: record }, token)).ok).toBe(true)
    for (const table of ['hyrox_tracks', 'hyrox_activities']) {
      const denied = await client.selectAs(table, filter, other.session.accessToken)
      expect(denied.status).toBe(200)
      expect(denied.body).toEqual([])
    }
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', value), JSON.stringify({
      accessToken: token, refreshToken: user.session.refreshToken, expiresAt: Date.now() + 1800000,
      user: { id: user.id, email: user.email },
    }))
    await visit('/hyrox')
    await open(page)
    const nextRace = new Date(Date.parse(today) + 5 * 86400000).toISOString().slice(0, 10)
    await raceField(page).tap()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(raceField(page)).toBeFocused()
    await page.getByLabel(/Preparation goal/).fill('Finish together')
    await page.getByRole('checkbox', { name: new RegExp(plan.days[2].date) }).check()
    await button(page, 'Review changes').tap()
    await expect(main(page)).toContainText(/unplanned/i)
    await button(page, 'Save changes').tap()
    await expect(main(page)).toContainText('5 days to race')
    await open(page)
    await button(page, 'Pause track').tap()
    await expect(button(page, 'Track settings')).toBeVisible()
    await page.reload()
    await expect(main(page)).toContainText('Track paused')
    const expected = {
      ...plan, raceDate: nextRace, goal: 'Finish together', anchors: [{ date: plan.days[2].date, componentId: 'late' }],
      days: [
        ...plan.days.slice(0, 2), { ...plan.days[2], shared: true }, plan.days[3],
        { date: plan.raceDate, availableFor: [], components: [] },
        { date: new Date(Date.parse(today) + 4 * 86400000).toISOString().slice(0, 10), availableFor: [], components: [] },
        { date: nextRace, components: [event] },
      ],
    }
    async function saved(revision: number, paused: boolean) {
      const result = await client.selectAs('hyrox_tracks', filter, token)
      expect(result.status).toBe(200)
      expect(result.body).toEqual([expect.objectContaining({ id: trackId, activation_date: today, revision, paused, plan: expected })])
    }
    await saved(3, true)
    const extra = { ...record, id: randomUUID(), mutationId: randomUUID(),
      link: { ...record.link, trackRevision: 3, componentId: 'late' } }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: extra }, token)).status).toBe(400)
    expect((await client.updateAs('hyrox_tracks', filter, { revision: 4, plan: { ...expected, goal: 'Blocked' } }, token)).status).toBe(400)
    await open(page)
    await page.getByLabel('Activity note').fill('Checked pace')
    await button(page, 'Save correction').tap()
    await expect(main(page)).toContainText('Correction saved')
    await checkA11y()
    await button(page, 'Resume track').tap()
    await expect(button(page, 'Track settings')).toBeVisible()
    await page.reload()
    await expect(main(page)).toContainText('Finish together')
    await expect(main(page)).not.toContainText('Track paused')
    await saved(4, false)
    const activities = await client.selectAs('hyrox_activities', filter, token)
    expect(activities.status).toBe(200)
    expect(activities.body).toEqual([expect.objectContaining({
      id: record.id, track_id: trackId, revision: 2, voided: false, component_id: 'easy',
      actual: { ...record.actual, observations: { ...actual.observations, note: 'Checked pace' } },
    })])
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})

test('@hx-lifecycle pause and resume persist across reloads without catch-up or credit loss', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const { data } = await fixture(page, baseURL!)
  await visit('/hyrox')
  await open(page)
  await button(page, 'Pause track').tap()
  await expect(main(page)).toContainText('Track paused')
  await page.reload()
  await expect(main(page)).toContainText('Track paused')
  await open(page)
  await expect(raceField(page)).toHaveCount(0)
  const activity = button(page, 'Activity date, Fri, Mar 1, 2024')
  await activity.tap()
  await expect(button(page, 'Sat, Mar 2, 2024')).toBeDisabled()
  await expect(button(page, 'Next month')).toBeDisabled()
  await picker(page).getByRole('button', { name: 'Cancel' }).tap()
  await expect(activity).toBeFocused()
  await expect(button(page, 'Save correction')).toBeDisabled()
  await checkA11y()
  await button(page, 'Resume track').tap()
  await expect(button(page, 'Track settings')).toBeVisible()
  await page.reload()
  await expect(main(page)).toContainText('3 days to race')
  await expect(main(page)).not.toContainText('Track paused')
  expect(data.writes).toEqual([{ paused: true, revision: 2 }, { paused: false, revision: 3 }])
  expect(data.row.plan).toEqual(schedule(start))
  expect(data.record.actual).toEqual(actual)
  expect(data.attempts).toEqual([])
})
