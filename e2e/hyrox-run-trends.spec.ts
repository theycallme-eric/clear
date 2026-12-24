import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { HyroxActual } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { trendDate } from '../src/ui/hyrox/trend-series'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const trends = (page: Page) => page.getByRole('region', { name: 'Trends' })
const panelDate = (page: Page) => trends(page).getByRole('button', { name: 'Dec 26, 2023 – Dec 26, 2023' })
const dateOf = (today: string, i: number) => addDays(today, (i - 7) * 7)

function training(today: string): HyroxActual[] {
  const runs = Array.from({ length: 8 }, (_, i): HyroxActual => ({
    date: dateOf(today, i), title: 'Park ' + i, modality: 'run',
    observations: {
      purpose: 'Easy', hr: 150 - i, elapsedSeconds: 1500 + i * 60,
      distance: i ? 3 : 5, distanceUnit: i ? 'mi' : 'km',
      ...(i === 7 && { paceSeconds: 300, paceUnit: 'km', cadenceSpm: 168 }),
    },
  }))
  return [...runs,
    { title: 'Untimed', modality: 'run', date: addDays(today, -10), observations: { purpose: 'Easy' } },
    { title: 'Track', modality: 'run', date: today, observations: { purpose: 'Tempo', hr: 190 } },
    { title: 'Lift', modality: 'strength', date: today, observations: { hr: 111 } }]
}

async function inspect(page: Page, today: string) {
  const panel = trends(page)
  const graph = panel.getByRole('slider')
  const metric = panel.getByLabel('Metric')
  await panel.getByRole('button', { name: 'Strength' }).tap()
  await panel.getByRole('button', { name: 'Runs' }).press('Enter')
  await expect(panel.getByRole('button', { name: 'Runs' })).toBeFocused()
  await panel.getByLabel('Run purpose').selectOption('Easy')
  await expect(graph).toHaveAccessibleName(/Easy.*Avg pace/)
  await expect(graph).toHaveAttribute('aria-valuemax', '8')
  await expect(graph).toHaveAttribute('aria-valuetext', trendDate(today) + ' · 8:03 min/mi')
  await expect(panel).toContainText('Measured pace · 5:00 min/km')
  await expect(graph.locator('.hy-progress-chart__line')).toHaveAttribute('d', /^M[^M]+M[^M]+$/)
  await graph.tap({ position: { x: 5, y: 10 } })
  await expect(graph).toHaveAttribute('aria-valuetext', trendDate(dateOf(today, 0)) + ' · 8:03 min/mi')
  await expect(panel.getByText('Latest · ' + trendDate(today) + ' · 8:03 min/mi')).toBeVisible()
  await expect(panel.locator('[aria-live="polite"]')).toContainText('Derived pace')
  await expect(panel).toContainText('5 km')
  await graph.press('ArrowRight')
  await expect(graph).toBeFocused()
  await expect(graph).toHaveAttribute('aria-valuetext', trendDate(dateOf(today, 1)) + ' · 8:40 min/mi')
  await metric.selectOption({ label: 'Distance' })
  await expect(graph).toHaveAttribute('aria-valuetext', trendDate(today) + ' · 3 mi')
  await graph.press('Home')
  await expect(graph).toHaveAttribute('aria-valuetext', /3\.11 mi$/)
  await metric.selectOption({ label: 'Workout time' })
  await expect(graph).toHaveAttribute('aria-valuetext', /32:00/)
  await graph.press('Home')
  await expect(graph).toHaveAttribute('aria-valuetext', /25:00/)
  await metric.selectOption({ label: 'Avg cadence' })
  await expect(panel.getByText('168 spm', { exact: true })).toBeVisible()
  await expect(panel).toContainText('Add one more entry')
  await expect(panel).not.toContainText('across')
  await expect(graph).toHaveCount(0)
  await metric.selectOption({ label: 'Avg HR' })
  await expect(graph).toHaveAttribute('aria-valuemax', '8')
  await expect(panel).toContainText('7 bpm lower across 8 entries')
  await expect(panel).not.toContainText(/improv|better|111 bpm|190 bpm/i)
  await graph.press('Home')
  await expect(graph).toHaveAttribute('aria-valuetext', /150 bpm$/)
  await graph.press('End')
  await expect(graph).toHaveAttribute('aria-valuetext', /143 bpm$/)
  await panel.getByLabel('Run purpose').selectOption('Tempo')
  await expect(panel).toContainText('190 bpm')
  await expect(graph).toHaveCount(0)
  await metric.selectOption({ label: 'Distance' })
  await expect(panel).toContainText('No distance recorded')
  await expect(panel).not.toContainText('0 mi')
}

for (const short of [false, true]) {
  test('Run purpose, gaps and inspection on ' + (short ? 'short scaled phone' : 'phone'),
    async ({ page, visit, baseURL, checkA11y }) => {
      if (short) {
        await page.setViewportSize({ width: 320, height: 480 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      const { heads } = await local(page, baseURL!)
      const base = { ...heads[0], planned: null, component_id: null, track_id: null }
      heads.splice(0, heads.length, ...training(dateKey).map(actual => ({ ...base, id: randomUUID(), actual })))
      await visit(path)
      if (short) await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
      await expect(trends(page).getByRole('slider')).toBeVisible()
      await checkA11y()
      await inspect(page, dateKey)
      await trends(page).getByLabel('Run purpose').selectOption('Easy')
      await trends(page).getByRole('combobox', { name: 'Date range' }).selectOption('30')
      const graph = trends(page).getByRole('slider')
      await expect(graph).toHaveAttribute('aria-valuemax', '5')
      await graph.focus()
      await expect(graph).toBeInViewport({ ratio: 1 })
      expect(await trends(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await checkA11y()
      const range = trends(page).getByRole('combobox', { name: 'Date range' })
      await range.selectOption('all')
      await range.selectOption('custom')
      await page.getByRole('button', { name: /^From,/ }).tap()
      await page.getByRole('button', { name: 'Next month' }).tap()
      await page.getByRole('button', { name: 'Tue, Dec 26, 2023', exact: true }).tap()
      await page.getByRole('button', { name: 'Apply dates' }).tap()
      await expect(panelDate(page)).toBeVisible()
      await expect(graph).toHaveCount(0)
      await expect(trends(page)).toContainText('Add one more entry')
      await page.getByRole('button', { name: 'Previous week' }).press('Enter')
      await expect(panelDate(page)).toBeVisible()
      expect(await trends(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    })
}

test('Persisted pre-plan readings, correction, undo and fresh owner restore', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx29')
    const peer = await provision(client, ids, 'hx29')
    const today = new Date().toISOString().slice(0, 10)
    const plan = both(today, addDays(today, 1))
    expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan },
      owner.accessToken)).status).toBe(201)
    const records = training(today).map(actual => ({ id: randomUUID(), actual }))
    const first = records[0]
    async function mutate(intent: object) {
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        id: first.id, userId: owner.user.id, mutationId: randomUUID(), ...intent,
      } }, owner.accessToken)
      expect(result.status).toBe(200)
    }
    for (const row of records) await mutate({ action: 'record', ...row })
    const denied = await client.selectAs('hyrox_activities', { id: 'eq.' + first.id }, peer.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    await visit('/welcome')
    await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)), owner)
    await visit(path)
    await inspect(page, today)
    const corrected = addDays(today, -100)
    await mutate({ action: 'correct', revision: 1, actual: { ...first.actual, date: corrected,
      observations: { ...first.actual.observations, hr: 157 } } })
    async function verify(count: number, date: string, hr: number) {
      const panel = trends(page)
      await panel.getByLabel('Run purpose').selectOption('Easy')
      await panel.getByLabel('Metric').selectOption({ label: 'Avg HR' })
      const graph = panel.getByRole('slider')
      await expect(graph).toHaveAttribute('aria-valuemax', String(count))
      await graph.press('Home')
      await expect(graph).toHaveAttribute('aria-valuetext', trendDate(date) + ' · ' + hr + ' bpm')
    }
    await page.reload()
    await verify(8, corrected, 157)
    await mutate({ action: 'void', revision: 2 })
    await page.reload()
    await verify(7, records[1].actual.date, 149)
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
    await verify(8, corrected, 157)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
