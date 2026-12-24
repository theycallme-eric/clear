import type { Page } from '@playwright/test'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { trendDate } from '../src/ui/hyrox/trend-series'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const panel = (page: Page) => page.getByRole('region', { name: 'Body weight', exact: true })
const graph = (page: Page) => panel(page).getByRole('slider', { name: 'Body weight over time' })
const dates = (page: Page) => page.getByRole('combobox', { name: 'Date range' })
const readings = (today: string) => [
  { date: addDays(today, -75), amount: 70, unit: 'kg' },
  { date: addDays(today, -30), amount: 157.5, unit: 'lb' },
  { date: addDays(today, -29), amount: 72, unit: 'kg' },
  { date: today, amount: 153, unit: 'lb' },
]

async function fixture(page: Page, baseURL: string) {
  const { track } = await local(page, baseURL)
  const state = { fail: false, rows: readings(dateKey), starts: 0 }
  await page.route('**/rpc/read_body_weights*', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    const { userId, from, to, after } = request.postDataJSON().p_request
    expect(userId).toBe(track.user_id)
    expect(to).toBe(dateKey)
    if (!after) state.starts++
    const headers = { 'access-control-allow-origin': '*' }
    if (after && state.fail) return route.fulfill({ headers, status: 503, json: {} })
    const json = state.rows.filter(({ date }) => date >= (from ?? '') && date <= to && date > (after ?? ''))
      .slice(0, 2).map(({ date, unit, amount }) => ({
        user_id: userId, measured_on: date, amount, unit, revision: 1, updated_at: date + 'T12:00:00Z',
      }))
    await route.fulfill({ headers, json })
  })
  return state
}

async function inspect(page: Page, today: string) {
  const slider = graph(page)
  await expect(slider).toHaveAttribute('aria-valuemax', '4')
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(today) + ' · 153 lb')
  await expect(panel(page)).toContainText('−1.32 lb across 4 weigh-ins')
  await expect(slider.locator('.hy-progress-chart__line')).toHaveAttribute('d', /^M[^M]+M[^M]+L[^M]+M[^M]+$/)
  await slider.tap({ position: { x: 6, y: 10 } })
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -75)) + ' · 154.32 lb')
  await expect(panel(page)).toContainText('Recorded as 70 kg')
  await slider.press('ArrowRight')
  await expect(slider).toBeFocused()
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -30)) + ' · 157.5 lb')
  await expect(panel(page)).toContainText('−1.32 lb across 4 weigh-ins')
  await expect(panel(page)).not.toContainText(/goal|better|improv/i)
  await dates(page).selectOption('30')
  await expect(panel(page)).toContainText('−5.73 lb across 2 weigh-ins')
  await slider.press('Home')
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -29)) + ' · 158.73 lb')
}

for (const short of [false, true]) {
  test('Inspect mixed weight pages on ' + (short ? 'short scaled phone' : 'phone'),
    async ({ page, visit, baseURL, checkA11y }) => {
      if (short) {
        await page.setViewportSize({ width: 320, height: 480 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      await fixture(page, baseURL!)
      await visit(path)
      if (short) await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
      await inspect(page, dateKey)
      await expect(graph(page)).toBeInViewport({ ratio: 1 })
      expect(await panel(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await checkA11y()
      await page.getByRole('button', { name: 'Strength', exact: true }).tap()
      await expect(graph(page)).toHaveAttribute('aria-valuenow', '1')
      await expect(panel(page)).toContainText('30 days')
    })
}

test('Failed second page hides partial comparisons until retry starts over', async ({ page, visit, baseURL }) => {
  const state = await fixture(page, baseURL!)
  state.fail = true
  await visit(path)
  await expect(panel(page).getByRole('alert')).toContainText('Could not load')
  await expect(graph(page)).toHaveCount(0)
  await expect(panel(page)).not.toContainText(/lb|kg|across|No weights/)
  const before = state.starts
  state.fail = false
  await panel(page).getByRole('button', { name: 'Retry' }).tap()
  await expect(panel(page)).toContainText('−1.32 lb across 4 weigh-ins')
  expect(state.starts).toBeGreaterThan(before)
})

test('A single baseline and an empty range never get a delta', async ({ page, visit, baseURL }) => {
  const state = await fixture(page, baseURL!)
  state.rows = state.rows.slice(0, 1)
  await visit(path)
  await expect(panel(page)).toContainText('154.32 lb')
  await expect(panel(page)).toContainText(trendDate(state.rows[0].date))
  await expect(panel(page)).toContainText('Add one more entry')
  await expect(graph(page)).toHaveCount(0)
  await dates(page).selectOption('60')
  await expect(panel(page)).toContainText('No weights in this range.')
  await expect(panel(page)).not.toContainText(/lb|kg|across|compare/)
})

test('Owner-only readings retain original units after inspection and fresh login', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx32')
    const peer = await provision(client, ids, 'hx32')
    const today = new Date().toISOString().slice(0, 10)
    const plan = both(today, addDays(today, 1))
    expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan },
      owner.accessToken)).status).toBe(201)
    for (const account of [owner, peer]) {
      for (const row of account === owner ? readings(today) : [{ date: today, amount: 232, unit: 'lb' }]) {
        const result = await client.rpcAs('save_body_weight', { p_request: {
          action: 'insert', userId: account.user.id, ...row,
        } }, account.accessToken)
        expect(result.status).toBe(200)
      }
    }
    const read = (token: string) => client.rpcAs('read_body_weights', { p_request: { userId: owner.user.id } }, token)
    expect([401, 403]).toContain((await read(peer.accessToken)).status)
    await visit('/welcome')
    await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)), owner)
    await visit(path)
    await inspect(page, today)
    await visit('/settings')
    await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
    await expect(page).toHaveURL('/welcome')
    await visit(path)
    await expect(page).toHaveURL('/welcome')
    await expect(panel(page)).toHaveCount(0)
    const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path)
    await inspect(page, today)
    expect((await read(accessToken)).body).toMatchObject(readings(today).map(({ date, ...fields }) =>
      ({ measured_on: date, ...fields, revision: 1 })))
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
