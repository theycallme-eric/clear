import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

import { namespaceId } from '../scripts/e2e/namespace.mjs'
import type { Prescription } from '../src/state/hyrox/recipes'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

const bench: Prescription[] = JSON.parse(readFileSync('src/state/hyrox/recipes-bench.json', 'utf8'))
const revision = 'draft-2026-12-21-bench'
const direct = '/hyrox?tab=workouts&date=2024-03-01&view=week&keep=yes'
const selected = direct + '&family=full_body&variation=C&minutes=60'
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const recipe = (page: Page) => page.getByRole('tabpanel', { name: 'Workouts' }).locator('[data-content-id]')

function seed(date: string) {
  const raceDate = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)
  const assignment = {
    kind: 'workout', sessionKind: 'strength', id: 'lift', title: 'Scheduled lift',
    strengthId: 'HXS-UPPER-A-30', chosenMinutes: 30, focus: 'upper', variant: 'A',
  }
  return {
    activation_date: date, time_zone: 'UTC',
    plan: {
      version: 1, contentRevision: revision, preparedForStartDate: date, raceDate,
      days: [
        { date, components: [assignment, { kind: 'run', id: 'run', purpose: 'easy', title: 'Easy run', targetMinutes: 20 }] },
        { date: raceDate, components: [{ kind: 'workout', sessionKind: 'race', id: 'event' }] },
      ],
    },
  }
}

async function fixture(page: Page, baseURL: string, skin: 'clear' | 'mono' = 'clear') {
  await page.clock.setFixedTime(new Date('2024-03-01T12:00Z'))
  const app = await syntheticApp(page, new URL(baseURL).origin, { skin, effects: 'off' })
  const track = {
    ...seed('2024-03-01'), user_id: '00000000-0000-4000-8000-000000000061',
    id: randomUUID(), revision: 1, paused: false,
  }
  await page.route('**/rest/v1/hyrox_tracks*', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    expect(route.request().method()).toBe('GET')
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [track] })
  })
  return app
}

for (const [family, label] of Object.entries({ upper: 'Upper body', lower: 'Lower body', full_body: 'Full body' })) {
  test('@hx-library AC-044 browse all nine ' + label + ' recipes inline', async ({ page, baseURL, visit, checkA11y }) => {
    test.setTimeout(60_000)
    const app = await fixture(page, baseURL!)
    await visit('/hyrox')
    await tab(page, 'Workouts').tap()
    await expect(page).toHaveURL('/hyrox?tab=workouts')
    await button(page, label).tap()
    for (const variant of ['A', 'B', 'C']) {
      await button(page, 'Variation ' + variant).tap()
      await expect(recipe(page)).toHaveCount(0)
      expect(new URL(page.url()).searchParams.get('minutes')).toBe('')
      for (const minutes of [30, 45, 60]) {
        const id = 'HXS-' + family.toUpperCase() + '-' + variant + '-' + minutes
        const expected = bench.find(row => row.id === id)!
        await button(page, label + ' ' + variant + ' ' + minutes + ' minutes').tap()
        const name = label + ' · ' + variant + ' · ' + minutes + ' min'
        const trigger = button(page, name)
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(recipe(page)).toBeVisible()
        await expect(recipe(page)).toHaveAttribute('data-content-id', id)
        await expect(recipe(page)).toHaveAttribute('data-content-revision', revision + '-5x5')
        await expect(page).toHaveURL('/hyrox?tab=workouts&family=' + family + '&variation=' + variant + '&minutes=' + minutes)
        const rows = [...expected.main, ...expected.accessories, ...expected.arms, expected.core]
        const total = rows.slice(1).reduce((sum, row) => sum + row.sets, 5)
        await expect(recipe(page).getByText(total + ' working sets · One pass', { exact: true })).toBeVisible()
        const practice = expected.optionalPractice
        await expect(recipe(page).locator('.hx-movement')).toHaveText([
          ...rows.map((row, i) => i ? row.name + row.sets + ' × ' + row.reps : 'Anchor' + row.name + '5 × 5'),
          ...(practice ? [practice.name + practice.prescription] : []),
        ])
        await trigger.tap()
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        // The disclosure exposes its buttons before its stepped opening finishes.
        // Let the grid settle before aiming the next touch at a moving choice.
        const choices = page.getByRole('region', { name, exact: true })
        await expect.poll(() => choices.evaluate(el => el.getAnimations().length)).toBe(0)
      }
    }
    await checkA11y()
    await button(page, family === 'upper' ? 'Lower body' : 'Upper body').tap()
    await expect(recipe(page)).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Choose duration' })).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Choose variation' }).getByRole('button', { pressed: true })).toHaveCount(0)
    expect(new URL(page.url()).searchParams.get('variation')).toBe('')
    expect(new URL(page.url()).searchParams.get('minutes')).toBe('')
    app.assertReadOnly()
  })
}

test('@hx-library AC-045 explicit recipe, keyboard change, history, tabs and reload on a short phone', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const app = await fixture(page, baseURL!, 'mono')
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await visit(selected)
  const trigger = button(page, 'Full body · C · 60 min')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(recipe(page)).toHaveAttribute('data-content-id', 'HXS-FULL_BODY-C-60')
  await page.evaluate(() => document.documentElement.style.setProperty('--label-xs-size', '18px', 'important'))
  const last = recipe(page).locator('.hx-movement').last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  // In-card row separators intentionally extend into the gutter (shell.css).
  // Check actual content against the inset and the whole page against the phone.
  expect(await recipe(page).evaluate(node => {
    const bounds = node.getBoundingClientRect()
    const rows = Array.from(node.querySelectorAll<HTMLElement>('.hx-movement'))
    return document.documentElement.scrollWidth <= innerWidth && bounds.left >= 0 && bounds.right <= innerWidth &&
      rows.length > 0 && rows.every(row => {
        const rect = row.getBoundingClientRect()
        return rect.left >= bounds.left && rect.right <= bounds.right && row.scrollWidth <= row.clientWidth + 1
      })
  })).toBe(true)
  await trigger.press('Enter')
  await expect(button(page, 'Variation C')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Full body C 45 minutes').press('Enter')
  const changed = button(page, 'Full body · C · 45 min')
  await expect(changed).toBeFocused()
  await expect(changed).toBeInViewport()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-expanded=false] :focus')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Choose focus' })).toHaveCount(0)
  await expect(recipe(page)).toHaveAttribute('data-content-id', 'HXS-FULL_BODY-C-45')
  await page.goBack()
  await expect(page).toHaveURL(selected)
  await expect(trigger).toBeVisible()
  await page.goForward()
  await expect(changed).toBeVisible()
  await tab(page, 'Plan').tap()
  await expect(page.getByRole('tabpanel', { name: 'Plan' })).toHaveAttribute('data-view', 'week')
  await tab(page, 'Workouts').tap()
  await expect(page).toHaveURL(selected.replace('minutes=60', 'minutes=45'))
  await page.reload()
  await expect(recipe(page)).toHaveAttribute('data-content-id', 'HXS-FULL_BODY-C-45')
  await checkA11y()
  app.assertReadOnly()
})

test('@hx-library AC-045 recover an invalid link without losing the valid choices', async ({ page, baseURL, visit }) => {
  const app = await fixture(page, baseURL!)
  await visit(selected + '&minutes=45')
  await expect(page.getByRole('tabpanel').getByRole('status')).toContainText(/duration/i)
  await expect(recipe(page)).toHaveCount(0)
  await button(page, 'Full body C 60 minutes').tap()
  await expect(page).toHaveURL(selected)
  await expect(recipe(page)).toHaveAttribute('data-content-id', 'HXS-FULL_BODY-C-60')
  await expect(page.getByRole('tabpanel').getByRole('status')).toHaveCount(0)
  app.assertReadOnly()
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

signedOut('@hx-library signed-out links never read a track', async ({ page, visit }) => {
  let reads = 0
  await page.route('**/rest/v1/hyrox_*', route => {
    reads++
    return route.abort()
  })
  await visit(selected)
  expect(reads).toBe(0)
  await expect(recipe(page)).toHaveCount(0)
})

test('@hx-library AC-045 return leaves owner assignments and credit unchanged', async ({ page, visit, checkA11y }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx17-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const { accessToken, refreshToken, userId } = await client.mintSession(email)
    expect(userId).toBe(id)
    expect((await client.rpcAs('complete_onboarding', {
      p_location_name: 'Library gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, accessToken)).ok).toBe(true)
    return { accessToken, refreshToken, expiresAt: Date.now() + 1800000, user: { id, email } }
  }
  try {
    const owner = await provision()
    const peer = await provision()
    const date = new Date().toISOString().slice(0, 10)
    const created = await client.insertAs('hyrox_tracks', seed(date), owner.accessToken)
    expect(created.status).toBe(201)
    const [{ id: trackId }] = created.body as { id: string }[]
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      userId: owner.user.id, mutationId: randomUUID(), action: 'record', id: randomUUID(),
      actual: { date, title: 'Morning run', modality: 'run', observations: {} },
      link: { source: 'planned', trackId, trackRevision: 1, componentId: 'run' },
    } }, owner.accessToken)).ok).toBe(true)
    async function snapshot(session: typeof owner) {
      return Promise.all(['hyrox_tracks', 'hyrox_activities'].map(async table => {
        const result = await client.selectAs(table, { user_id: 'eq.' + owner.user.id }, session.accessToken)
        expect(result.status).toBe(200)
        return result.body
      }))
    }
    expect(await snapshot(peer)).toEqual([[], []])
    const before = await snapshot(owner)
    for (const rows of before) expect(rows).toHaveLength(1)
    await visit('/welcome')
    const signIn = (session: typeof owner) => page.evaluate(value => {
      localStorage.setItem('clear.auth.session', JSON.stringify(value))
    }, session)
    await signIn(owner)
    await visit('/hyrox?date=' + date)
    const day = button(page, /Both, Partly complete/)
    await expect(day).toBeVisible()
    await tab(page, 'Workouts').tap()
    await button(page, 'Lower body').tap()
    await button(page, 'Variation B').tap()
    await button(page, 'Lower body B 45 minutes').tap()
    await expect(recipe(page)).toHaveAttribute('data-content-id', 'HXS-LOWER-B-45')
    await checkA11y()
    await tab(page, 'Plan').tap()
    await expect(day).toBeVisible()
    await day.tap()
    await expect(page.getByRole('heading', { name: 'Scheduled lift' })).toBeVisible()
    await button(page, 'Back to HYROX').tap()
    await expect(day).toBeVisible()
    expect(await snapshot(owner)).toEqual(before)
    await signIn(peer)
    await visit(selected)
    await expect(button(page, 'Set up HYROX')).toBeVisible()
    await expect(recipe(page)).toHaveCount(0)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
