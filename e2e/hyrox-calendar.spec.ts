import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

const revision = 'draft-2026-12-21-bench'
const run = { kind: 'run', id: 'run', purpose: 'easy', title: 'Easy run', targetMinutes: 20 }
const strength = {
  kind: 'workout', sessionKind: 'strength', id: 'lift', title: 'Upper push',
  strengthId: 'HXS-UPPER-A-30', chosenMinutes: 30, focus: 'upper', variant: 'A',
}
const event = { kind: 'workout', sessionKind: 'race', id: 'event' }
const today = '2023-12-27'
const track = {
  id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
  revision: 1, paused: false, activation_date: '2023-12-26', time_zone: 'Pacific/Kiritimati',
  plan: {
    version: 1, contentRevision: revision, preparedForStartDate: '2023-12-26', raceDate: '2024-01-01',
    days: [
      { date: '2023-12-26', components: [{ ...run, id: 'extra', optional: true }] },
      { date: today, components: [run, strength] },
      { date: '2023-12-28', components: [] },
      { date: '2023-12-29', components: [{ ...run, id: 'done' }] },
      { date: '2023-12-30', components: [{ ...strength, id: 'later' }] },
      { date: '2023-12-31', components: [{ ...run, id: 'pending' }, { ...strength, id: 'choice', optional: true }] },
      { date: '2024-01-01', components: [event] },
    ],
  },
}
function record(date: string, id: string) {
  return {
    id: randomUUID(), user_id: track.user_id, track_id: track.id, revision: 1, voided: false, component_id: id,
    planned: { component: { ...run, id }, source: 'planned', date, contentRevision: revision },
    actual: { modality: 'run', date: '2023-12-26', title: 'Earlier effort', observations: {} },
  }
}
const button = (page: Page, name: RegExp | string) => page.getByRole('button', { name, exact: true })
async function fixture(page: Page, baseURL: string, skin: 'clear' | 'mono' = 'clear') {
  await page.clock.setFixedTime(new Date('2023-12-26T11:00:00Z'))
  const app = await syntheticApp(page, new URL(baseURL).origin, { skin, effects: 'off' })
  const data = { tracks: [track], activities: [record(today, 'run'), record('2023-12-29', 'done')] }
  await page.route(/\/rest\/v1\/hyrox_(tracks|activities)\?/, route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    expect(request.method()).toBe('GET')
    const url = new URL(request.url())
    const activity = url.pathname.endsWith('hyrox_activities')
    if (activity) expect(url.searchParams.get('user_id')).toBe('eq.' + track.user_id)
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' }, json: activity ? data.activities : data.tracks,
    })
  })
  return { app, data }
}

test('@hx-calendar month, actual credit, selected summary, picker and return', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const { app } = await fixture(page, baseURL!)
  await page.setViewportSize({ width: 390, height: 844 })
  await visit('/hyrox')
  const month = page.getByRole('table', { name: 'December 2023 training overview' })
  await expect(month.getByRole('columnheader')).toHaveText(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  await expect(month.locator('tbody tr').first().locator('td').nth(4).getByRole('button'))
    .toHaveAccessibleName('Friday, December 1, Unplanned')
  const partial = button(page, /Wednesday, December 27, Both, Partly complete/)
  await expect(partial).toHaveAttribute('aria-current', 'date')
  await expect(partial).toContainText('B')
  await expect(button(page, /December 26, Run, Optional/)).toBeVisible()
  await expect(button(page, /December 28, Rest/)).toBeVisible()
  await expect(button(page, /December 30, Strength, To do/)).toContainText('S')
  const done = button(page, /December 29, Run, Completed/)
  const pending = button(page, /December 31, Both, To do/)
  await expect(pending).toHaveAccessibleDescription(/Upper push optional/i)
  await expect(done).toContainText('R')
  const marks = async (name: typeof done) => name.evaluate(el => ({
    painted: getComputedStyle(el.querySelector('.clr-hyrox-calendar__frame')!, '::before').boxShadow,
    fill: el.querySelector('.clr-hyrox-calendar__frame')!.getAttribute('style'),
    glyph: el.querySelector('.clr-hyrox-calendar__status')!.innerHTML,
  }))
  const [complete, todo, some] = await Promise.all([marks(done), marks(pending), marks(partial)])
  expect(complete.painted).toMatch(/0\.4[ )]/)
  expect(todo.painted).toMatch(/0\.05[ )]/)
  expect(complete.fill).toContain('interaction-a400')
  expect(todo.fill).toContain('info-a050')
  expect(new Set([complete.glyph, todo.glyph, some.glyph]).size).toBe(3)
  await checkA11y()
  await button(page, /Open Wed, Dec 27, Both/).tap()
  await expect(page).toHaveURL(/\/hyrox\/day\/2023-12-27/)
  for (const title of ['Easy run', 'Upper push']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
  }
  const picker = button(page, /Choose day: Wed, Dec 27/)
  await picker.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Choose day' })
  await expect(dialog.getByRole('table')).toBeVisible()
  await expect(dialog.getByRole('button', { name: /December 31, Both, To do/ }))
    .toHaveAccessibleDescription(/Upper push optional/i)
  await expect(dialog.locator('select, .clr-card')).toHaveCount(0)
  await checkA11y()
  await button(page, 'Next month').tap()
  await button(page, 'Cancel').tap()
  await expect(picker).toBeFocused()
  await expect(page).toHaveURL(/\/hyrox\/day\/2023-12-27/)
  await picker.tap()
  await button(page, /December 28, Rest/).tap()
  await expect(page.getByRole('heading', { name: 'Rest' })).toBeVisible()
  await button(page, 'Back to HYROX').tap()
  await expect(button(page, /December 28, Rest/)).toHaveAttribute('aria-current', 'date')
  await button(page, 'Next month').tap()
  await expect(page.getByRole('table', { name: /January 2024/ })).toBeVisible()
  await button(page, 'Previous month').tap()
  await expect(month).toBeVisible()
  await button(page, 'Previous month').tap()
  await button(page, 'Today').tap()
  await expect(partial).toBeFocused()
  await expect(partial).toBeInViewport()
  await page.screenshot({ path: test.info().outputPath('month-clear.png'), scale: 'css' })
  await button(page, /December 25, Unplanned/).tap()
  await expect(page.getByRole('heading', { name: 'Outside plan' })).toBeVisible()
  await checkA11y()
  app.assertReadOnly()
})

test('@hx-calendar weekly rows across New Year, track-local midweek Today and back', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const { app } = await fixture(page, baseURL!, 'mono')
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await visit('/hyrox?view=week&keep=yes')
  const rows = page.locator('.hx-week-nav ~ * .hx-session-row')
  await expect(rows).toHaveCount(7)
  await expect(rows.nth(1)).toHaveAccessibleDescription(/optional/i)
  await expect(rows.nth(2)).toHaveAccessibleDescription(/partly complete/i)
  const prev = button(page, 'Previous week')
  const next = button(page, 'Next week')
  await expect(next).toBeVisible()
  const [a, b] = await Promise.all([prev.boundingBox(), next.boundingBox()])
  expect(a!.y).toBe(b!.y)
  expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x)
  await next.tap()
  await expect(rows.first()).toContainText('Jan 1')
  await prev.tap()
  await expect(rows.first()).toContainText('Dec 25')
  await next.tap()
  await button(page, 'Today').tap()
  await expect(rows.nth(2)).toBeFocused()
  await expect(rows.nth(2)).toBeInViewport()
  await expect(rows.nth(2)).toContainText('Dec 27')
  await expect(rows.nth(2)).toHaveAttribute('aria-current', 'date')
  await checkA11y()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await rows.nth(5).tap({ position: { x: 5, y: 6 } })
  await expect(page).toHaveURL(/\/hyrox\/day\/2023-12-30/)
  await expect(page.getByRole('heading', { name: 'Upper push' })).toBeVisible()
  await button(page, 'Back to HYROX').tap()
  await expect(rows.nth(5)).toHaveAttribute('aria-current', 'date')
  expect(new URL(page.url()).searchParams.get('keep')).toBe('yes')
  await page.reload()
  await expect(rows.nth(5)).toHaveAttribute('aria-current', 'date')
  await button(page, 'Month').tap()
  await page.evaluate(() => document.documentElement.style.setProperty('--label-xs-size', '16px', 'important'))
  await button(page, 'Today').tap()
  const current = button(page, /Wednesday, December 27, Both/)
  await expect(current).toBeFocused()
  await expect(current).toBeInViewport()
  await expect(page.locator('.clr-hyrox-calendar tbody tr').first().locator('td')).toHaveCount(7)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('month-mono.png'), scale: 'css' })
  await current.press('Enter')
  await expect(button(page, /Choose day: Wed, Dec 27/)).toBeVisible()
  await checkA11y()
  await visit('/hyrox/day/2023-12-28?view=week')
  await expect(page.getByRole('heading', { name: 'Rest' })).toBeVisible()
  await button(page, 'Back to HYROX').tap()
  await expect(rows.nth(3)).toHaveAttribute('aria-current', 'date')
  app.assertReadOnly()
})

test('@hx-calendar bad links, wrong activity owner, retry and missing schedule', async ({ page, baseURL, visit }) => {
  const { data } = await fixture(page, baseURL!)
  data.activities[0].user_id = randomUUID()
  await visit('/hyrox/day/2023-02-29')
  await button(page, 'Return to HYROX').tap()
  await expect(page.getByRole('alert')).toContainText(/activity/i)
  await expect(page.getByRole('table')).toHaveCount(0)
  data.activities = []
  await button(page, 'Try again').tap()
  await expect(button(page, /December 27, Both, To do/)).toBeVisible()
  data.tracks = []
  await visit('/hyrox/day/' + today)
  await expect(button(page, 'Set up HYROX')).toBeVisible()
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

signedOut('@hx-calendar signed-out direct Day cannot load owner data', async ({ page, visit }) => {
  let reads = 0
  await page.route('**/rest/v1/hyrox_*', route => {
    reads++
    return route.abort()
  })
  await visit('/hyrox/day/' + today)
  expect(reads).toBe(0)
})

test('@hx-calendar authenticated checkoff credit reaches only the scheduled owner', async ({ page, visit, checkA11y }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx11-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const { accessToken, refreshToken, userId } = await client.mintSession(email)
    expect(userId).toBe(id)
    expect((await client.rpcAs('complete_onboarding', {
      p_location_name: 'Calendar gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, accessToken)).ok).toBe(true)
    return { accessToken, refreshToken, expiresAt: Date.now() + 1800000, user: { id, email } }
  }
  try {
    const owner = await provision()
    const peer = await provision()
    const now = Date.now()
    const date = new Date(now).toISOString().slice(0, 10)
    const raceDate = new Date(now + 86400000).toISOString().slice(0, 10)
    const plan = {
      version: 1, contentRevision: revision, preparedForStartDate: date, raceDate,
      days: [{ date, components: [run, strength] }, { date: raceDate, components: [event] }],
    }
    const created = await client.insertAs('hyrox_tracks', { activation_date: date, time_zone: 'UTC', plan }, owner.accessToken)
    expect(created.status).toBe(201)
    const [{ id: trackId }] = created.body as { id: string }[]
    const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
      userId: owner.user.id, mutationId: randomUUID(), action: 'record', id: randomUUID(),
      actual: { date, title: 'Morning run', modality: 'run', observations: {} },
      link: { source: 'planned', trackId, trackRevision: 1, componentId: 'run' },
    } }, owner.accessToken)
    expect(result.ok).toBe(true)
    const other = await client.selectAs('hyrox_activities', { user_id: 'eq.' + owner.user.id }, peer.accessToken)
    expect(other.status).toBe(200)
    expect(other.body).toEqual([])
    await visit('/welcome')
    const signIn = (session: typeof owner) => page.evaluate(value => {
      localStorage.setItem('clear.auth.session', JSON.stringify(value))
    }, session)
    await signIn(owner)
    await visit('/hyrox?date=' + date)
    await button(page, /Both, Partly complete/).tap()
    await expect(page.getByRole('heading', { name: 'Upper push' })).toBeVisible()
    await checkA11y()
    await signIn(peer)
    await visit('/hyrox/day/' + date)
    await expect(button(page, 'Set up HYROX')).toBeVisible()
    await expect(page.getByText('Upper push')).toHaveCount(0)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
