import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

function seed(date: string, time_zone = 'UTC') {
  const raceDate = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)
  return {
    activation_date: date, time_zone,
    plan: {
      version: 1, contentRevision: 'draft-2026-12-21-bench', preparedForStartDate: date, raceDate,
      goal: 'Owner preparation',
      days: [
        { date, components: [] },
        { date: raceDate, components: [{ kind: 'workout', sessionKind: 'race', id: 'event' }] },
      ],
    },
  }
}

const track = {
  ...seed('2024-03-01', 'Pacific/Kiritimati'), revision: 1, paused: false,
  id: '00000000-0000-4000-8000-000000000065', user_id: '00000000-0000-4000-8000-000000000061',
}
const home = (page: Page) => page.getByRole('button', { name: 'Home', exact: true })
const back = (page: Page) => page.getByRole('button', { name: 'Back to HYROX' })
const setup = (page: Page) => page.getByRole('button', { name: 'Set up HYROX' })
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const panel = (page: Page) => page.getByRole('tabpanel')

async function fixture(page: Page, baseURL: string, skin: 'clear' | 'mono' = 'clear') {
  // A past leap day keeps the synthetic session valid in either init-script
  // order. The owner zone has already crossed into March.
  await page.clock.setFixedTime(new Date('2024-02-29T12:00:00Z'))
  const app = await syntheticApp(page, new URL(baseURL).origin, { skin, effects: 'off' })
  const source = { status: 200, rows: [track], reads: 0, wait: Promise.resolve() }
  await page.route('**/rest/v1/hyrox_tracks*', async route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    expect(route.request().method()).toBe('GET')
    source.reads++
    await source.wait
    await route.fulfill({
      status: source.status, headers: { 'access-control-allow-origin': '*' },
      json: source.status === 200 ? source.rows : { message: 'Do not show this account detail' },
    })
  })
  return { app, source }
}

// The guard can replace its loading Screen while axe is reading #main.
// Keep the shared visit scan, waiting for the redirect target to settle.
const signedOut = test.extend({
  checkA11y: async ({ page, checkA11y }, use) => {
    await use(async () => {
      await expect(page).toHaveURL('/welcome')
      await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible()
      await checkA11y()
    })
  },
})

signedOut('@hx-entry signed-out deep links stop at Welcome', async ({ page, visit }) => {
  let reads = 0
  await page.route('**/rest/v1/hyrox_tracks*', route => {
    reads++
    return route.abort()
  })
  for (const path of ['/hyrox', '/hyrox/setup', '/hyrox/day/2024-02-29', '/hyrox/workout/example', '/hyrox/other']) {
    await visit(path)
    await expect(page).toHaveURL('/welcome')
    await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible()
  }
  expect(reads).toBe(0)
})

test('@hx-entry first use, nested setup and return keep Home independent', async ({ page, visit, baseURL, checkA11y }) => {
  const { app, source } = await fixture(page, baseURL!)
  source.rows = []
  await visit('/?keep=one&tab=favorites')
  await expect(tab(page, 'Favorites')).toHaveAttribute('aria-selected', 'true')
  expect(source.reads).toBe(0)
  await page.getByRole('link', { name: 'Open HYROX' }).tap()
  await expect(page).toHaveURL('/hyrox')
  await expect(setup(page)).toBeVisible()
  await checkA11y()
  await setup(page).tap()
  await expect(page).toHaveURL(/\/hyrox\/setup/)
  await checkA11y()
  await back(page).tap()
  await expect(setup(page)).toBeVisible()
  await home(page).tap()
  await expect(page).toHaveURL('/?keep=one&tab=favorites')
  await expect(tab(page, 'Favorites')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Generate workout' })).toBeEnabled()
  app.assertReadOnly()
})

test('@hx-entry unknown paths, denied and failed reads never imply an empty plan', async ({ page, visit, baseURL, checkA11y }) => {
  const { source, app } = await fixture(page, baseURL!)
  for (const path of ['/hyrox/other', '/hyrox/day/2023-02-29', '/hyrox/workout']) {
    await visit(path)
    await expect(back(page)).toBeVisible()
    await expect(page.getByText(/page not found/i)).toBeVisible()
  }
  expect(source.reads).toBe(0)
  source.status = 403
  await back(page).tap()
  await expect(page.getByRole('alert')).toContainText('Access denied')
  await expect(setup(page)).toHaveCount(0)
  await checkA11y()
  await home(page).tap()
  await expect(page).toHaveURL('/')
  source.status = 200
  source.rows = [{ ...track, user_id: randomUUID() }]
  await visit('/hyrox')
  await expect(page.getByRole('alert')).toContainText('Access denied')
  await expect(page.getByText(track.plan.goal)).toHaveCount(0)
  let release!: () => void
  source.wait = new Promise<void>(resolve => { release = resolve })
  source.status = 500
  await visit('/hyrox')
  await expect(page.locator('main [aria-busy=true]').first()).toBeVisible()
  await expect(home(page)).toBeEnabled()
  release()
  await expect(page.getByRole('alert')).toContainText('didn’t load')
  await expect(page.getByText(/Do not show|Owner preparation/)).toHaveCount(0)
  await expect(setup(page)).toHaveCount(0)
  source.status = 200
  source.rows = [track]
  await page.getByRole('button', { name: 'Try again' }).tap()
  await expect(panel(page)).toHaveAccessibleName('Plan')
  app.assertReadOnly()
})

test('@hx-entry repairs invalid parts, preserves explicit context in history, reload and nested returns', async ({
  page, visit, baseURL, checkA11y,
}) => {
  const { app } = await fixture(page, baseURL!)
  await visit('/hyrox/unknown?date=2024-02-30&view=next&tab=workouts')
  await back(page).tap()
  await expect(page.getByRole('main')).toContainText(/invalid date.*view/i)
  await expect(page).toHaveURL('/hyrox?date=2024-03-01&view=month&tab=workouts')
  await expect(panel(page)).toHaveAccessibleName('Workouts')
  const context = '?date=2024-02-29&view=week&tab=plan'
  await visit('/hyrox' + context + '&tab=other')
  await expect(page.getByRole('main')).toContainText(/invalid tab/i)
  await expect(page).toHaveURL('/hyrox' + context)
  await expect(panel(page)).toHaveAttribute('data-date', '2024-02-29')
  await expect(panel(page)).toHaveAttribute('data-view', 'week')
  await tab(page, 'Progress').tap()
  const progress = context.replace('plan', 'progress')
  await expect(page).toHaveURL('/hyrox' + progress)
  await expect(tab(page, 'Progress')).toBeFocused()
  await expect(panel(page)).toHaveAccessibleName('Progress')
  await page.goBack()
  await expect(tab(page, 'Plan')).toBeFocused()
  await expect(panel(page)).toHaveAccessibleName('Plan')
  await page.goForward()
  await expect(tab(page, 'Progress')).toBeFocused()
  await expect(panel(page)).toHaveAccessibleName('Progress')
  await page.reload()
  await expect(panel(page)).toHaveAccessibleName('Progress')
  await checkA11y()
  await page.getByRole('button', { name: 'Track settings' }).tap()
  await expect(page).toHaveURL('/hyrox/setup' + progress)
  await back(page).tap()
  await expect(page).toHaveURL('/hyrox' + progress)
  for (const path of ['/hyrox/day/2024-03-01', '/hyrox/workout/unknown']) {
    await visit(path + progress)
    await expect(page.getByText(/page not found/i)).toHaveCount(0)
    await back(page).tap()
    await expect(page).toHaveURL('/hyrox' + progress)
    await expect(panel(page)).toHaveAccessibleName('Progress')
  }
  app.assertReadOnly()
})

for (const skin of ['clear', 'mono'] as const) {
  test('@hx-entry track-local Month and attached keyboard and touch panels in ' + skin, async ({
    page, visit, baseURL, checkA11y,
  }) => {
    const { app, source } = await fixture(page, baseURL!, skin)
    source.rows = [{ ...track, plan: { ...track.plan, goal: 'Build a steady pace. '.repeat(32) } }]
    await page.setViewportSize({ width: 390, height: 844 })
    await visit('/')
    await page.getByRole('link', { name: 'Open HYROX' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-skin', skin)
    await expect(panel(page)).toHaveAccessibleName('Plan')
    await expect(panel(page)).toHaveAttribute('data-view', 'month')
    await expect(panel(page)).toHaveAttribute('data-date', '2024-03-01')
    await expect(page.getByText(/reset example|review time|prototype|preview loader|sample measurements/i)).toHaveCount(0)
    const frame = page.locator('.folder-tab-card')
    const tabs = frame.getByRole('tab')
    await expect(tabs).toHaveText(['Plan', 'Workouts', 'Progress'])
    async function selected(index: number) {
      const active = tabs.nth(index)
      await expect(active).toBeFocused()
      await expect(active).toBeInViewport()
      await expect(active).toHaveAttribute('aria-selected', 'true')
      await expect(active).toHaveAttribute('aria-controls', 'hyrox-connected-panel-' + index)
      await expect(panel(page)).toHaveAttribute('id', 'hyrox-connected-panel-' + index)
      await expect(panel(page)).toHaveAttribute('aria-labelledby', 'hyrox-connected-tab-' + index)
      await expect(frame.locator('.clr-rail__cue:visible')).toHaveCount(0)
      await expect.poll(() => frame.evaluate(node => {
        const list = node.querySelector('[role=tablist]')!
        const rail = node.querySelector('.clr-rail__scroller')!
        const row = list.querySelector('[aria-selected=true]')!.getBoundingClientRect()
        const path = node.querySelector('path.folder-tabs__paint')!.getAttribute('d')!
        const border = parseFloat(getComputedStyle(node).getPropertyValue('--border-width'))
        // Each outside diagonal starts at M (right) or follows M ... H (left).
        const cuts = [...path.matchAll(/M ([\d.]+) ([\d.]+)(?: H ([\d.]+))? L ([\d.]+) ([\d.]+)/g)]
        const fullRow = Math.abs(row.width - list.clientWidth) < 1
        return (fullRow || cuts.length > 0) && cuts.every(([, start, y, left, x2, y2]) => {
          const rise = Math.abs(Number(y) - Number(y2))
          return Math.abs(rise + border - row.height) < 1 && Math.abs(Math.abs(Number(left ?? start) - +x2) - rise) < 1
        }) && rail.scrollWidth <= rail.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth &&
          [...list.children].every(tab => {
            const label = tab.querySelector('.folder-tabs__label')!
            const a = tab.getBoundingClientRect(), b = label.getBoundingClientRect()
            return a.width > 0 && a.left >= 0 && a.right <= innerWidth && label.scrollWidth <= label.clientWidth + 1 &&
              Math.abs(a.left + a.right - b.left - b.right) < 1 && getComputedStyle(label).textAlign === 'center'
          })
      })).toBe(true)
    }
    await tabs.first().tap()
    await selected(0)
    await page.keyboard.press('ArrowRight')
    await selected(1)
    await tabs.last().tap()
    await selected(2)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 320, height: 480 })
    await page.evaluate(() => document.documentElement.style.setProperty('--label-xs-size', '18px', 'important'))
    const scroller = page.getByRole('region', { name: 'HYROX content' })
    await expect(page.locator('[data-screen-edge]')).toBeVisible()
    await expect.poll(() => scroller.evaluate(node => {
      node.scrollTo(0, node.scrollHeight)
      return node.scrollTop
    })).toBeGreaterThan(0)
    await expect(tabs.last()).toBeFocused()
    await page.keyboard.press('Home')
    await selected(0)
    await expect(frame.locator('.folder-tabs--rows')).toBeVisible()
    const widths = await tabs.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width))
    expect(Math.abs(widths[0] - widths[1])).toBeLessThan(1)
    expect(Math.abs(widths[0] + widths[1] - widths[2])).toBeLessThan(1)
    await page.keyboard.press('ArrowRight')
    await selected(1)
    await page.keyboard.press('End')
    await selected(2)
    await checkA11y()
    app.assertReadOnly()
  })
}

test('@hx-entry authenticated track and first use are isolated by owner', async ({ page, visit, checkA11y }) => {
  test.skip(!backend.available, backend.reason)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx8-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const { accessToken, refreshToken, userId } = await client.mintSession(email)
    expect(userId).toBe(id)
    return { accessToken, refreshToken, expiresAt: Date.now() + 1800000, user: { id, email } }
  }
  try {
    const a = await provision()
    const b = await provision()
    await visit('/welcome')
    const signIn = (session: typeof a) => page.evaluate(value => {
      localStorage.setItem('clear.auth.session', JSON.stringify(value))
    }, session)
    await signIn(b)
    await visit('/hyrox')
    await expect(page).toHaveURL('/onboarding')
    for (const session of [a, b]) {
      const result = await client.rpcAs('complete_onboarding', {
        p_location_name: 'Entry gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
        p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
        p_avoid_patterns: [], p_note: null,
      }, session.accessToken)
      expect(result.ok).toBe(true)
    }
    const today = new Date().toISOString().slice(0, 10)
    const insert = await client.insertAs('hyrox_tracks', seed(today), a.accessToken)
    expect(insert.status).toBe(201)
    const other = await client.selectAs('hyrox_tracks', { user_id: 'eq.' + a.user.id }, b.accessToken)
    expect(other.status).toBe(200)
    expect(other.body).toEqual([])
    await signIn(a)
    await visit('/')
    await page.getByRole('link', { name: 'Open HYROX' }).tap()
    await expect(panel(page)).toHaveAccessibleName('Plan')
    await expect(page.getByText(track.plan.goal)).toBeVisible()
    await checkA11y()
    await signIn(b)
    await visit('/hyrox')
    await expect(setup(page)).toBeVisible()
    await expect(page.getByText(track.plan.goal)).toHaveCount(0)
    await checkA11y()
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
