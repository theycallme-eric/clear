import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { HyroxActual } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { trendDate } from '../src/ui/hyrox/trend-series'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const trends = (page: Page) => page.getByRole('region', { name: 'Trends', exact: true })
const graph = (page: Page) => trends(page).getByRole('slider')
const context = (page: Page) => trends(page).locator('[aria-live="polite"]')

function sessions(today: string) {
  function lift(days: number, title: string, observations: HyroxActual['observations']): HyroxActual {
    return { title, date: addDays(today, days), modality: 'strength', observations }
  }
  return [
    lift(-60, 'Bench', { elapsedSeconds: 2101, hr: 142, effort: 'too_hard' }),
    lift(-50, 'Press', { hr: 140 }),
    lift(-20, 'Pull', { elapsedSeconds: 1380 }),
    lift(-10, 'Core', { effort: 'too_easy' }),
    lift(-1, 'Squat', { elapsedSeconds: 1870, hr: 136, effort: 'about_right' }),
    { title: 'Road', date: today, modality: 'run', observations: { elapsedSeconds: 600, hr: 191 } },
  ] satisfies HyroxActual[]
}

async function openStrength(page: Page) {
  const panel = trends(page)
  const strength = panel.getByRole('button', { name: 'Strength', exact: true })
  await strength.press('Enter')
  await expect(strength).toBeFocused()
  await expect(panel).toContainText('Add an exercise load')
  await panel.getByLabel('Metric').selectOption({ label: 'Avg HR' })
}

async function inspect(page: Page, today: string) {
  await openStrength(page)
  const panel = trends(page)
  const slider = graph(page)
  const last = trendDate(addDays(today, -1))
  await expect(slider).toHaveAccessibleName(/Strength.*Avg HR/)
  await expect(slider).toHaveAttribute('aria-valuemax', '3')
  await expect(slider).toHaveAttribute('aria-valuetext', last + ' · 136 bpm')
  await expect(context(page)).toContainText('Squat · 31:10 workout time · About right')
  await expect(slider.locator('.hy-progress-chart__line')).toHaveAttribute('d', /^M[^M]+M[^M]+$/)
  await expect(panel).toContainText('6 bpm lower across 3 entries')
  await expect(panel).not.toContainText(/improv|better|191 bpm|Road/i)
  await slider.tap({ position: { x: 5, y: 10 } })
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -60)) + ' · 142 bpm')
  await expect(context(page)).toContainText('Bench · 35:01 workout time · Too hard')
  await expect(context(page)).toContainText('Latest · ' + last + ' · 136 bpm · Squat · 31:10 workout time · About right')
  await slider.press('ArrowRight')
  await expect(slider).toBeFocused()
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -50)) + ' · 140 bpm')
  await expect(context(page).locator('p').first()).toHaveText('Press')
  await panel.getByLabel('Metric').selectOption({ label: 'Workout time' })
  await expect(slider).toHaveAttribute('aria-valuemax', '3')
  await expect(slider).toHaveAttribute('aria-valuetext', last + ' · 31:10 min:sec')
  await expect(context(page)).toContainText('Squat · 136 bpm · About right')
  await slider.press('ArrowLeft')
  await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -20)) + ' · 23:00 min:sec')
  await expect(context(page).locator('p').first()).toHaveText('Pull')
  await panel.getByRole('button', { name: 'Session details' }).tap()
  await expect(panel).toContainText(trendDate(addDays(today, -10)) + ' · Core · Too easy')
  await expect(panel).not.toContainText(/\b0 bpm|Road|10:00 workout time/)
}

for (const short of [false, true]) {
  test('Strength readings and gaps on ' + (short ? 'short scaled phone' : 'phone'),
    async ({ page, visit, baseURL, checkA11y }) => {
      if (short) {
        await page.setViewportSize({ width: 320, height: 480 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      const { heads } = await local(page, baseURL!)
      const base = { ...heads[0], component_id: null, planned: null, track_id: null }
      heads.splice(0, heads.length, ...sessions(dateKey).map(actual => ({ ...base, id: randomUUID(), actual })))
      await visit(path)
      if (short) await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
      await inspect(page, dateKey)
      const panel = trends(page)
      await panel.getByRole('combobox', { name: 'Date range' }).selectOption('30')
      await expect(graph(page)).toHaveAttribute('aria-valuemax', '2')
      await graph(page).focus()
      await expect(graph(page)).toBeInViewport({ ratio: 1 })
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await checkA11y()
      await panel.getByLabel('Metric').selectOption({ label: 'Avg HR' })
      await expect(graph(page)).toHaveCount(0)
      await expect(panel).toContainText('Add one more entry')
      await expect(panel).not.toContainText('Bench')
    })
}

test('Retry a failed read and keep effort-only history without inventing points', async ({ page, visit, baseURL }) => {
  const { heads } = await local(page, baseURL!)
  heads[0] = { ...heads[0], component_id: null, planned: null, track_id: null, actual: sessions(dateKey)[3] }
  let failed = true
  await page.route(/\/rest\/v1\/hyrox_activities/, route => failed && route.request().method() === 'GET'
    ? route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, json: {} }) : route.fallback())
  await visit(path)
  await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible()
  await expect(trends(page)).toHaveCount(0)
  failed = false
  await page.getByRole('button', { name: 'Try again' }).first().tap()
  await openStrength(page)
  await expect(trends(page)).toContainText('No average heart rate recorded')
  await expect(trends(page)).toContainText('Core · Too easy')
  await expect(graph(page)).toHaveCount(0)
  await trends(page).getByLabel('Metric').selectOption({ label: 'Workout time' })
  await expect(trends(page)).toContainText('No workout time recorded')
  await expect(trends(page)).not.toContainText(/0:00|0 bpm/)
})

test('Owner correction, undo, restore and fresh login recompute selected and latest strength context',
  async ({ page, visit }) => {
    test.skip(!backend.available, backend.reason)
    test.setTimeout(120_000)
    const client = backend.client()
    const ids: string[] = []
    try {
      const owner = await provision(client, ids, 'hx30')
      const peer = await provision(client, ids, 'hx30')
      const today = new Date().toISOString().slice(0, 10)
      const plan = both(today, addDays(today, 1))
      expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan },
        owner.accessToken)).status).toBe(201)
      const rows = sessions(today).map(actual => ({ id: randomUUID(), actual }))
      const first = rows[0]
      async function mutate(intent: object) {
        const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
          id: first.id, userId: owner.user.id, mutationId: randomUUID(), ...intent,
        } }, owner.accessToken)
        expect(result.status).toBe(200)
      }
      for (const row of rows) await mutate({ action: 'record', ...row })
      const denied = await client.selectAs('hyrox_activities', { id: 'eq.' + first.id }, peer.accessToken)
      expect(denied.status).toBe(200)
      expect(denied.body).toEqual([])
      await visit('/welcome')
      await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)), owner)
      await visit(path)
      await inspect(page, today)
      await mutate({ action: 'correct', revision: 1, actual: { ...first.actual, date: today,
        summaryVersion: 2, strengthVersion: 1, observations: { hr: 131, elapsedSeconds: 1800, effort: 'too_easy' } } })
      async function verify(undone: boolean) {
        await openStrength(page)
        const slider = graph(page)
        const latest = undone ? trendDate(addDays(today, -1)) + ' · 136 bpm' : trendDate(today) + ' · 131 bpm'
        await expect(slider).toHaveAttribute('aria-valuemax', undone ? '2' : '3')
        await expect(slider).toHaveAttribute('aria-valuetext', latest)
        await slider.press('Home')
        await expect(slider).toHaveAttribute('aria-valuetext', trendDate(addDays(today, -50)) + ' · 140 bpm')
        await expect(context(page)).toContainText('Latest · ' + latest + (undone
          ? ' · Squat · 31:10 workout time · About right' : ' · Bench · 30:00 workout time · Too easy'))
        await expect(trends(page)).not.toContainText(/142 bpm|35:01|Too hard/)
        if (undone) await expect(trends(page)).not.toContainText('Bench')
      }
      await page.reload()
      await verify(false)
      await mutate({ action: 'void', revision: 2 })
      await page.reload()
      await verify(true)
      await mutate({ action: 'restore', revision: 3 })
      await visit('/settings')
      await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
      await expect(page).toHaveURL('/welcome')
      await visit(path)
      await expect(page).toHaveURL('/welcome')
      await expect(trends(page)).toHaveCount(0)
      const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
      expect(userId).toBe(owner.user.id)
      await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)),
        { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
      await visit(path)
      await verify(false)
    } finally {
      await Promise.all(ids.map(id => client.deleteUser(id)))
    }
  })
