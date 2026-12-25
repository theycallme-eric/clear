import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, provision, revision, strength } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const weekly = (page: Page) => page.getByRole('region', { name: 'Weekly plan' })
const step = (page: Page, direction: 'Previous' | 'Next') =>
  weekly(page).getByRole('button', { name: direction + ' week' })
const overview = (page: Page) => page.getByRole('progressbar', { name: /required sessions/ })

async function totals(page: Page, run: string, workout: string, done: number, total: number, overall: number) {
  const panel = weekly(page)
  await expect(panel).toContainText('Run ' + run + ' · Workout ' + workout)
  await expect(panel).toContainText(done + ' of ' + total + ' planned sessions complete')
  const meter = panel.getByRole('progressbar', { name: 'Weekly completion' })
  await expect(meter).toHaveAttribute('aria-valuenow', String(done))
  await expect(meter).toHaveAttribute('aria-valuemax', String(total))
  await expect(overview(page)).toHaveAccessibleName(overall + ' of 3 required sessions')
}

const run = { id: 'run', kind: 'run', purpose: 'easy', targetMinutes: 30 } as const
const extra = { ...run, id: 'optional', optional: true }
function schedule(date: string) {
  const plan = both(date, addDays(date, 7))
  return { ...plan, days: [
    { date, components: [run, strength] },
    ...[1, 2, 3, 4, 5, 6].map(n => ({ date: addDays(date, n), components: n === 1 ? [extra] : [] })),
    plan.days[1],
  ] }
}

for (const short of [false, true]) {
  test('Weekly plan retries and keeps trend selection on a ' + (short ? 'short scaled phone' : 'phone'),
    async ({ page, baseURL, visit, checkA11y }) => {
      if (short) {
        await page.setViewportSize({ width: 320, height: 480 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      const date = '2023-12-25'
      await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'))
      await syntheticApp(page, new URL(baseURL!).origin, { skin: 'mono', effects: 'off' })
      const track = { id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
        activation_date: date, time_zone: 'UTC', revision: 1, paused: false, plan: schedule(date) }
      function log(day: string, component?: typeof run | typeof extra | typeof strength) {
        const lift = component?.kind === 'workout'
        return { id: randomUUID(), user_id: track.user_id, revision: 1, voided: false,
          track_id: component ? track.id : null, component_id: component?.id ?? null,
          planned: component ? { date: component === extra ? addDays(date, 1) : date,
            source: 'planned', component, contentRevision: revision } : null,
          actual: { title: 'Training', date: day, modality: lift ? 'strength' : 'run',
            observations: lift ? {} : { purpose: component ? 'easy' : 'tempo', hr: 150 } } }
      }
      const rows = [log('2024-01-01', run), log(date, strength), log('2023-12-26', extra),
        log('2023-12-24'), log(date)]
      let fail = true
      await page.route(/\/rest\/v1\/hyrox_(tracks|activities)/, route => {
        if (route.request().method() === 'OPTIONS') return route.fallback()
        const tracks = route.request().url().includes('hyrox_tracks')
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' },
          status: !tracks && fail ? 503 : 200, json: tracks ? [track] : fail ? {} : rows })
      })
      await visit(path)
      await expect(page.getByText('Required session count unavailable.')).toBeVisible()
      await expect(weekly(page)).toHaveCount(0)
      await expect(overview(page)).toHaveCount(0)
      fail = false
      await page.getByRole('button', { name: 'Try again' }).first().press('Enter')
      if (short) await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
      await totals(page, '0/0', '0/1', 0, 1, 2)
      const purpose = page.getByLabel('Run purpose')
      const range = page.getByRole('combobox', { name: 'Date range' })
      await purpose.selectOption('tempo')
      await range.selectOption('custom')
      await page.getByRole('button', { name: /^From,/ }).tap()
      await page.getByRole('button', { name: 'Next month' }).tap()
      await page.getByRole('button', { name: 'Mon, Jan 1, 2024', exact: true }).tap()
      await page.getByRole('button', { name: 'Apply dates' }).tap()
      // Native focus stays inside the dialog through its normal-motion exit.
      await expect(page.locator('dialog:modal')).toHaveCount(0)
      const prev = step(page, 'Previous')
      await prev.press('Enter')
      await expect(prev).toBeFocused()
      await expect(page).toHaveURL(/date=2023-12-25/)
      await totals(page, '1/1', '1/1', 2, 2, 2)
      await prev.tap()
      await expect(weekly(page)).toContainText('No required sessions this week')
      await expect(weekly(page).getByRole('progressbar')).toHaveCount(0)
      await step(page, 'Next').tap()
      await totals(page, '1/1', '1/1', 2, 2, 2)
      await expect(purpose).toHaveValue('tempo')
      await expect(range).toHaveValue('custom')
      await expect(page.getByRole('button', { name: 'Jan 1, 2024 – Jan 1, 2024' })).toBeVisible()
      await expect(page.getByText(/No runs match/)).toBeVisible()
      expect(await weekly(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await checkA11y()
    })
}

test('Linked Both, moved performance, undo and restore survive refresh and fresh login', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx27')
    const peer = await provision(client, ids, 'hx27')
    const date = new Date().toISOString().slice(0, 10)
    const inserted = await client.insertAs('hyrox_tracks', {
      activation_date: date, time_zone: 'UTC', plan: schedule(date),
    }, owner.accessToken)
    expect(inserted.status).toBe(201)
    const [{ id: trackId }] = inserted.body as { id: string }[]
    const id = randomUUID()
    const actual = { title: 'Run', modality: 'run', date, observations: {} }
    const link = { trackId, trackRevision: 1, source: 'planned', componentId: 'run' }
    async function mutate(intent: object) {
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        userId: owner.user.id, id, mutationId: randomUUID(), ...intent,
      } }, owner.accessToken)
      expect(result.status).toBe(200)
    }
    await mutate({ action: 'record', id: randomUUID(), actual: { ...actual, date: addDays(date, -7) } })
    await mutate({ action: 'record', id: randomUUID(), actual })
    await mutate({ action: 'record', id: randomUUID(), actual: { ...actual, title: 'Gym', modality: 'strength' },
      link: { ...link, componentId: 'lift', source: 'outside' } })
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + '&date=' + date)
    async function verify(done: number) {
      await page.reload()
      await totals(page, (done - 1) + '/1', '1/1', done, 2, done)
      await step(page, 'Previous').tap()
      await expect(weekly(page)).toContainText('No required sessions this week')
      await expect(overview(page)).toHaveAccessibleName(done + ' of 3 required sessions')
      await step(page, 'Next').tap()
      await totals(page, (done - 1) + '/1', '1/1', done, 2, done)
      await step(page, 'Next').tap()
      await totals(page, '0/0', '0/1', 0, 1, done)
      await step(page, 'Previous').tap()
      await expect(page).toHaveURL(url => url.searchParams.get('date') === date)
    }
    await verify(1)
    const request = { action: 'record', actual, link, mutationId: randomUUID() }
    await mutate(request)
    await mutate(request)
    await verify(2)
    await mutate({ action: 'correct', revision: 1, actual: { ...actual, date: addDays(date, -7) } })
    await verify(2)
    await mutate({ action: 'void', revision: 2 })
    await verify(1)
    await mutate({ action: 'restore', revision: 3 })
    await verify(2)
    const denied = await client.selectAs('hyrox_activities', { track_id: 'eq.' + trackId }, peer.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    await visit('/settings')
    await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
    await expect(page).toHaveURL('/welcome')
    await visit(path)
    await expect(page).toHaveURL('/welcome')
    await expect(weekly(page)).toHaveCount(0)
    const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path + '&date=' + date)
    await verify(2)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
