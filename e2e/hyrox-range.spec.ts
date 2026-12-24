import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { HyroxActual } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { customRange, trendDate } from '../src/ui/hyrox/trend-series'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const workout = (page: Page) => page.getByRole('region', { name: 'Trends', exact: true })
const weight = (page: Page) => page.getByRole('region', { name: 'Body weight', exact: true })
const dates = (page: Page) => page.getByRole('combobox', { name: 'Date range' })
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
const days = [90, 89, 60, 59, 30, 29, 2, 0]
const readings = (today: string) => days.map((ago, i) => ({
  date: addDays(today, -ago), amount: 180 - i, unit: 'lb',
}))
function activities(today: string): HyroxActual[] {
  const runs = readings(today).map(({ date }, i): HyroxActual => ({
    title: 'Park ' + i, date, modality: 'run', observations: { purpose: 'Easy', hr: 140 + i },
  }))
  return [...runs, { title: 'Untimed', date: addDays(today, -1), modality: 'run', observations: { purpose: 'Easy' } },
    { title: 'Press', date: today, modality: 'strength', observations: { hr: 123 } }]
}

async function fixture(page: Page, baseURL: string) {
  const { heads, track } = await local(page, baseURL)
  const base = { ...heads[0], planned: null, component_id: null, track_id: null }
  const rows = activities(dateKey).map(actual => ({ ...base, id: randomUUID(), actual }))
  // Put today's endpoint on the second page without adding active observations.
  rows.splice(7, 0, ...Array.from({ length: 243 }, () => ({ ...rows[0], id: randomUUID(), voided: true })))
  const headers = { 'access-control-allow-origin': '*' }
  await page.route('**/rest/v1/hyrox_activities*', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'))
    return route.fulfill({ headers, json: rows.slice(offset, offset + 250) })
  })
  const state = { fail: false }
  await page.route('**/rpc/read_body_weights*', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const { userId, from = '', to, after = '' } = route.request().postDataJSON().p_request
    expect(userId).toBe(track.user_id)
    if (after && state.fail) return route.fulfill({ headers, status: 503, json: {} })
    const json = readings(dateKey).filter(r => r.date >= from && r.date <= to && r.date > after)
      .slice(0, 2).map(({ date, amount, unit }) => ({
        user_id: userId, measured_on: date, amount, unit, revision: 1, updated_at: date + 'T12:00:00Z',
      }))
    return route.fulfill({ headers, json })
  })
  return state
}

async function compare(page: Page, today: string, count: number) {
  const run = workout(page).getByRole('slider', { name: /Easy.*Avg HR/ })
  const scale = weight(page).getByRole('slider', { name: 'Body weight over time' })
  await expect(workout(page)).toContainText((count - 1) + ' bpm higher across ' + count + ' entries')
  await expect(weight(page)).toContainText('−' + (count - 1) + ' lb across ' + count + ' weigh-ins')
  await expect(run).toHaveAttribute('aria-valuetext', trendDate(today) + ' · 147 bpm')
  await expect(scale).toHaveAttribute('aria-valuetext', trendDate(today) + ' · 173 lb')
  const start = days.length - count
  const first = trendDate(addDays(today, -days[start]))
  await run.tap({ position: { x: 5, y: 20 } })
  await expect(run).toHaveAttribute('aria-valuetext', first + ' · ' + (140 + start) + ' bpm')
  await scale.press('Home')
  await expect(scale).toBeFocused()
  await expect(scale).toHaveAttribute('aria-valuetext', first + ' · ' + (180 - start) + ' lb')
}

async function presets(page: Page, today: string) {
  await expect(dates(page)).toHaveValue('all')
  await workout(page).getByLabel('Metric').selectOption('Avg HR')
  await compare(page, today, 8)
  for (const [value, count] of [['90', 7], ['60', 5], ['30', 3]] as const) {
    await dates(page).selectOption(value)
    await expect(weight(page)).toContainText(value + ' days')
    await compare(page, today, count)
  }
}

test('AC-063 shared inclusive presets across pages keep week and edit list independent', async ({ page, baseURL, visit }) => {
  await fixture(page, baseURL!)
  await visit(path)
  await button(page, 'Previous week').tap()
  const week = page.getByRole('region', { name: 'Weekly plan' })
  await expect(week).toContainText('Dec 18 – Dec 24 2023')
  const list = button(page, 'Review or edit previous workouts')
  await list.tap()
  const earlier = button(page, /^Edit Park 0 on Sep 27, 2023/)
  await expect(earlier).toBeVisible()
  await presets(page, dateKey)
  await expect(week).toContainText('Dec 18 – Dec 24 2023')
  await expect(list).toHaveAttribute('aria-expanded', 'true')
  await expect(earlier).toBeVisible()
  await button(page, 'Next week').press('Enter')
  await expect(dates(page)).toHaveValue('30')
  await expect(weight(page).getByRole('slider')).toHaveAttribute('aria-valuenow', '1')
  await dates(page).selectOption('custom')
  await button(page, 'Apply dates').tap()
  await expect(weight(page)).toContainText('Nov 27, 2023 – Dec 26, 2023')
  await compare(page, dateKey, 3)
})

test('AC-063 custom calendars reject future and reversed dates, recover, cancel and allow one day',
  async ({ page, baseURL, visit, checkA11y }) => {
    await page.setViewportSize({ width: 320, height: 480 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await fixture(page, baseURL!)
    await visit(path)
    await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
    await workout(page).getByLabel('Metric').selectOption('Avg HR')
    await dates(page).selectOption('60')
    await dates(page).selectOption('custom')
    const dialog = page.getByRole('dialog', { name: 'Date range' })
    const from = button(page, /^From,/)
    const through = button(page, /^Through,/)
    const apply = button(page, 'Apply dates')
    await expect(dialog).toBeVisible()
    // The calendars always supply two complete dates. The shared validator
    // must also reject either missing endpoint before Apply.
    await expect(dialog.locator('input')).toHaveCount(0)
    expect(customRange('', dateKey, dateKey)).toBeNull()
    expect(customRange(dateKey, '', dateKey)).toBeNull()
    await expect(from).toHaveAccessibleName('From, Sat, Oct 28, 2023')
    await expect(through).toHaveAccessibleName('Through, Tue, Dec 26, 2023')
    await from.press('Enter')
    await button(page, 'Next month').tap()
    await button(page, 'Next month').tap()
    await expect(button(page, 'Wed, Dec 27, 2023')).toBeDisabled()
    await button(page, 'Sun, Dec 24, 2023').tap()
    await through.press('Enter')
    await expect(button(page, 'Wed, Dec 27, 2023')).toBeDisabled()
    await expect(button(page, 'Next month')).toBeDisabled()
    await button(page, 'Sat, Dec 23, 2023').tap()
    await expect(through).toBeFocused()
    await expect(apply).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText('on or after')
    await button(page, 'Cancel').press('Enter')
    await expect(dates(page)).toHaveValue('60')
    await compare(page, dateKey, 5)
    await dates(page).selectOption('custom')
    await from.tap()
    await button(page, 'Next month').tap()
    await button(page, 'Next month').tap()
    await button(page, 'Sun, Dec 24, 2023').tap()
    await through.tap()
    await button(page, 'Sat, Dec 23, 2023').tap()
    await expect(apply).toBeDisabled()
    await through.press('Enter')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(apply).toBeEnabled()
    await expect(apply).toBeInViewport({ ratio: 1 })
    await apply.tap()
    const custom = button(page, 'Dec 24, 2023 – Dec 24, 2023')
    await expect(custom).toBeVisible()
    await expect(workout(page)).toContainText('146 bpm')
    await expect(weight(page)).toContainText('174 lb')
    for (const region of [workout(page), weight(page)]) {
      await expect(region).toContainText('Add one more entry')
      await expect(region.getByRole('slider')).toHaveCount(0)
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await checkA11y()
    await custom.press('Enter')
    await from.tap()
    await button(page, 'Fri, Dec 22, 2023').tap()
    await button(page, 'Cancel').tap()
    await expect(custom).toBeFocused()
    await custom.tap()
    await from.tap()
    await button(page, 'Fri, Dec 22, 2023').tap()
    await through.tap()
    await button(page, 'Sat, Dec 23, 2023').tap()
    await apply.press('Enter')
    await expect(workout(page)).toContainText('No runs match')
    await expect(weight(page)).toContainText('No weights in this range')
    await expect(page.getByRole('slider')).toHaveCount(0)
    await button(page, 'Strength').press('Enter')
    await workout(page).getByLabel('Metric').selectOption('Avg HR')
    await expect(workout(page)).toContainText('No strength sessions')
    await dates(page).selectOption('all')
    await expect(workout(page)).toContainText('123 bpm')
    await expect(weight(page)).toContainText('8 weigh-ins')
  })

test('AC-064 real spacing, gaps, metric changes and retry preserve the active window', async ({ page, baseURL, visit }) => {
  const state = await fixture(page, baseURL!)
  await visit(path)
  const metric = workout(page).getByLabel('Metric')
  await metric.selectOption('Avg HR')
  await expect(weight(page)).toContainText('8 weigh-ins')
  state.fail = true
  await dates(page).selectOption('30')
  await expect(weight(page).getByRole('alert')).toContainText('Could not load')
  await expect(weight(page)).not.toContainText('weigh-ins')
  state.fail = false
  await weight(page).getByRole('button', { name: 'Retry' }).tap()
  await compare(page, dateKey, 3)
  for (const region of [workout(page), weight(page)]) {
    const slider = region.getByRole('slider')
    const [a, b, c] = await slider.locator('.hy-progress-chart__point').evaluateAll(nodes =>
      nodes.map(node => Number(node.getAttribute('cx'))))
    expect((b - a) / (c - a)).toBeCloseTo(27 / 29)
    await expect(slider.locator('.hy-progress-chart__line')).toHaveAttribute('d', /^M.+M[^M]+$/)
    await slider.press('ArrowRight')
    await expect(slider).toHaveAttribute('aria-valuetext', /^Dec 24, 2023/)
  }
  await metric.selectOption('Distance')
  await expect(workout(page)).toContainText('No distance recorded')
  await metric.selectOption('Avg HR')
  await expect(workout(page).getByRole('slider')).toHaveAttribute('aria-valuenow', '3')
  await button(page, 'Strength').tap()
  await metric.selectOption('Avg HR')
  await expect(workout(page)).toContainText('123 bpm')
  await expect(weight(page).getByRole('slider')).toHaveAttribute('aria-valuenow', '2')
  await dates(page).selectOption('90')
  await expect(weight(page)).toContainText('−6 lb across 7 weigh-ins')
  await button(page, 'Runs').tap()
  await metric.selectOption('Avg HR')
  await compare(page, dateKey, 7)
})

test('JOURNEY-033 owner graphs filter together after sign-out and fresh login', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx33')
    const peer = await provision(client, ids, 'hx33')
    const today = new Date().toISOString().slice(0, 10)
    const plan = both(today, addDays(today, 1))
    expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan },
      owner.accessToken)).status).toBe(201)
    for (const actual of activities(today)) {
      expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
        id: randomUUID(), userId: owner.user.id, mutationId: randomUUID(), action: 'record', actual,
      } }, owner.accessToken)).status).toBe(200)
    }
    for (const row of readings(today)) {
      expect((await client.rpcAs('save_body_weight', { p_request: {
        action: 'insert', userId: owner.user.id, ...row,
      } }, owner.accessToken)).status).toBe(200)
    }
    const denied = await client.selectAs('hyrox_activities', { user_id: 'eq.' + owner.user.id }, peer.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    const read = (token: string) => client.rpcAs('read_body_weights', { p_request: { userId: owner.user.id } }, token)
    expect([401, 403]).toContain((await read(peer.accessToken)).status)
    await visit('/welcome')
    await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)), owner)
    await visit(path)
    await presets(page, today)
    await visit('/settings')
    await button(page, 'Sign out').tap()
    await expect(page).toHaveURL('/welcome')
    await visit(path)
    await expect(page).toHaveURL('/welcome')
    await expect(workout(page)).toHaveCount(0)
    await expect(weight(page)).toHaveCount(0)
    const { userId, accessToken, refreshToken } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path)
    await presets(page, today)
    await dates(page).selectOption('custom')
    await button(page, /^Through,/).press('Enter')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    await button(page, 'Apply dates').tap()
    await expect(workout(page)).toContainText('1 bpm higher across 2 entries')
    await expect(weight(page)).toContainText('−1 lb across 2 weigh-ins')
    await expect(workout(page).getByRole('slider')).toHaveAttribute('aria-valuetext',
      trendDate(addDays(today, -2)) + ' · 146 bpm')
    await expect(weight(page).getByRole('slider')).toHaveAttribute('aria-valuetext',
      trendDate(addDays(today, -2)) + ' · 174 lb')
    expect((await read(accessToken)).body).toMatchObject(readings(today).map(({ date, ...fields }) =>
      ({ measured_on: date, ...fields, revision: 1 })))
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
