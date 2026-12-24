import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { WeightMutation, WeightReading } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { trendDate } from '../src/ui/hyrox/trend-series'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const panel = (page: Page) => page.getByRole('region', { name: 'Body weight', exact: true })
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
const input = (page: Page) => page.getByRole('spinbutton', { name: 'Body weight' })
const edit = (page: Page, date: string) => button(page, 'Edit weight for ' + trendDate(date))
const earlier = '2023-11-01'

async function fixture(page: Page, baseURL: string) {
  const { track, heads, requests } = await local(page, baseURL)
  const rows = new Map<string, WeightReading>()
  const writes: WeightMutation[] = []
  const state = { rows, writes, requests, lost: false, failLookup: false }
  const headers = { 'access-control-allow-origin': '*' }
  heads.splice(0, 1, ...[earlier, dateKey].map((date, i) => ({
    ...heads[0], id: randomUUID(), planned: null, component_id: null, track_id: null,
    actual: { title: 'Run', modality: 'run' as const, date, observations: { purpose: 'Easy', hr: 145 + i } },
  })))
  await page.route('**/rpc/read_body_weights*', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const { from = '', to, after = '', userId } = route.request().postDataJSON().p_request
    expect(userId).toBe(track.user_id)
    if (from === to && state.failLookup) return route.fulfill({ headers, status: 503, json: {} })
    const json = [...rows.keys()].sort().filter(day => day >= from && day <= to && day > after).map(day => rows.get(day))
    return route.fulfill({ headers, json })
  })
  await page.route('**/rpc/save_body_weight*', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const request: WeightMutation = route.request().postDataJSON().p_request
    const { date, amount, unit, userId } = request
    expect(userId).toBe(track.user_id)
    writes.push(request)
    const row = rows.get(date)
    if (request.action === 'insert' && row && row.amount === amount && row.unit === unit) {
      return route.fulfill({ headers, json: row })
    }
    if (request.action === 'correct' ? request.revision !== row?.revision : !!row) {
      return route.fulfill({ headers, status: 409, json: {} })
    }
    const json = { user_id: userId, measured_on: date, amount, unit, revision: (row?.revision ?? 0) + 1,
      updated_at: date + 'T11:00:00Z' }
    rows.set(date, json)
    if (state.lost) {
      state.lost = false
      return route.fulfill({ headers, status: 503, json: {} })
    }
    return route.fulfill({ headers, json })
  })
  return state
}

test('AC-065 short phone, keyboard, unit conversion, validation, retry and Cancel', async ({ page, baseURL, visit, checkA11y }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const state = await fixture(page, baseURL!)
  await visit(path)
  const phone = await page.context().newCDPSession(page)
  await phone.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: 'html{font-size:125%!important}' })
  const log = button(page, 'Log weight')
  await log.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Log weight' })
  await expect(dialog).toBeVisible()
  await button(page, /^Date, Tue, Dec 26, 2023/).press('Enter')
  await expect(button(page, 'Wed, Dec 27, 2023')).toBeDisabled()
  const scroller = dialog.locator('.clr-scroll-region__scroller')
  await expect.poll(() => scroller.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(button(page, /^Date, Mon, Dec 25/)).toBeFocused()
  const save = button(page, 'Save weight')
  for (const invalid of ['', '0', '-1']) {
    await input(page).fill(invalid)
    await expect(save).toBeDisabled()
  }
  await input(page).fill('150.125')
  await button(page, 'Kg').press('Enter')
  await expect(input(page)).toHaveValue('68.1')
  await button(page, 'Lb').tap()
  await expect(input(page)).toHaveValue('150.125')
  await expect(save).toBeInViewport({ ratio: 1 })
  await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect.poll(() => dialog.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.top >= 16 && rect.bottom <= window.innerHeight - 24
  })).toBe(true)
  await checkA11y()
  await button(page, 'Cancel').tap()
  await expect(log).toBeFocused()
  expect(state.writes).toHaveLength(0)
  state.failLookup = true
  await log.tap()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('load')
  state.failLookup = false
  await button(page, 'Retry').tap()
  await button(page, 'Kg').tap()
  await input(page).fill('68.125')
  state.lost = true
  await save.tap()
  await button(page, 'Retry').tap()
  await expect(panel(page)).toContainText('Recorded as 68.125 kg')
  expect(state.writes).toHaveLength(2)
  expect(state.writes[1]).toEqual(state.writes[0])
  expect(state.rows.get(dateKey)).toMatchObject({ revision: 1, unit: 'kg', amount: 68.125 })
  await edit(page, dateKey).tap()
  await input(page).fill('69')
  state.lost = true
  await button(page, 'Update weight').tap()
  await button(page, 'Retry').tap()
  await expect(panel(page)).toContainText('Recorded as 69 kg')
  await expect(log).toBeFocused()
  expect(state.rows.get(dateKey)?.revision).toBe(2)
  expect(state.rows.size).toBe(1)
})

test('AC-066 reveal a missed reading in both charts, revisit a day, edit only the selected point',
  async ({ page, visit, baseURL }) => {
    const state = await fixture(page, baseURL!)
    await visit(path)
    const dates = page.getByRole('combobox', { name: 'Date range' })
    const trends = page.getByRole('region', { name: 'Trends', exact: true })
    const week = page.getByRole('region', { name: 'Weekly plan' })
    await trends.getByLabel('Metric').selectOption('Avg HR')
    const credit = await week.innerText()
    await dates.selectOption('30')
    await expect(trends.getByRole('slider')).toHaveCount(0)
    await button(page, 'Log weight').tap()
    await input(page).fill('160')
    await button(page, 'Save weight').tap()
    await expect(panel(page)).toContainText('Recorded as 160 lb')
    await expect(dates).toHaveValue('30')
    await button(page, 'Log weight').tap()
    await expect(input(page)).toHaveValue('160')
    await button(page, /^Date,/).tap()
    await button(page, 'Previous month').tap()
    await button(page, 'Wed, Nov 1, 2023').tap()
    await expect(input(page)).toHaveValue('')
    await button(page, 'Kg').tap()
    await input(page).fill('72.25')
    await button(page, 'Save weight').tap()
    await expect(dates).toHaveValue('all')
    await expect(trends.getByRole('slider')).toHaveAttribute('aria-valuemax', '2')
    await expect(panel(page)).toContainText('All time')
    await expect(panel(page)).toContainText('Recorded as 72.25 kg')
    await expect(panel(page).getByRole('slider')).toHaveAttribute('aria-valuenow', '1')
    await dates.selectOption('30')
    await button(page, 'Log weight').tap()
    await button(page, /^Date,/).tap()
    await button(page, 'Previous month').tap()
    await button(page, 'Wed, Nov 1, 2023').tap()
    await expect(input(page)).toHaveValue('72.25')
    await expect(button(page, 'Kg')).toHaveAttribute('aria-pressed', 'true')
    await input(page).fill('72.75')
    await button(page, 'Update weight').tap()
    await expect(panel(page)).toContainText('Recorded as 72.75 kg')
    await expect(dates).toHaveValue('all')
    await panel(page).getByRole('slider').press('End')
    await edit(page, dateKey).tap()
    await expect(input(page)).toHaveValue('160')
    await page.keyboard.press('Escape')
    await expect(edit(page, dateKey)).toBeFocused()
    expect(state.writes).toHaveLength(3)
    expect(state.rows.size).toBe(2)
    expect(state.requests).toEqual([])
    expect(await week.innerText()).toBe(credit)
  })

test('AC-065 conflicting revision needs an explicit choice before retry', async ({ page, visit, baseURL }) => {
  const state = await fixture(page, baseURL!)
  await visit(path)
  await button(page, 'Log weight').tap()
  await input(page).fill('150')
  await button(page, 'Save weight').tap()
  await edit(page, dateKey).tap()
  await input(page).fill('155')
  state.rows.set(dateKey, { ...state.rows.get(dateKey)!, revision: 2, unit: 'kg', amount: 70 })
  await button(page, 'Update weight').tap()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('70 kg')
  await expect(button(page, 'Update weight')).toBeDisabled()
  await button(page, 'Use my draft').tap()
  await expect(input(page)).toHaveValue('155')
  await button(page, 'Update weight').tap()
  await expect(panel(page)).toContainText('Recorded as 155 lb')
  expect(state.rows.size).toBe(1)
  expect(state.rows.get(dateKey)).toMatchObject({ amount: 155, revision: 3, unit: 'lb' })
  expect(state.writes).toHaveLength(3)
})

test('AC-065/066 owner retry, stale edit, isolated peer and fresh login without training writes',
  async ({ page, visit }) => {
    test.skip(!backend.available, backend.reason)
    test.setTimeout(120_000)
    const client = backend.client()
    const ids: string[] = []
    try {
      const owner = await provision(client, ids, 'hx34')
      const peer = await provision(client, ids, 'hx34')
      const userId = owner.user.id
      const today = new Date().toISOString().slice(0, 10)
      const plan = both(today, addDays(today, 1))
      expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan },
        owner.accessToken)).status).toBe(201)
      const training = (token: string) => Promise.all([
        'hyrox_tracks', 'hyrox_activities', 'load_anchors', 'workout_sessions', 'saved_workouts',
      ].map(async table => {
        const result = await client.selectAs(table, { user_id: 'eq.' + userId }, token)
        expect(result.status).toBe(200)
        return result.body
      }))
      const before = await training(owner.accessToken)
      const read = (token: string) => client.rpcAs('read_body_weights', { p_request: { userId } }, token)
      await visit('/welcome')
      await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)), owner)
      await visit(path)
      await button(page, 'Log weight').tap()
      await input(page).fill('168.25')
      let lose = true
      await page.route('**/rpc/save_body_weight*', async route => {
        if (!lose || route.request().method() !== 'POST') return route.continue()
        lose = false
        const response = await route.fetch({ maxRedirects: 0 })
        expect(response.status()).toBe(200)
        await route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, json: {} })
      })
      await button(page, 'Save weight').tap()
      await button(page, 'Retry').tap()
      await expect(panel(page)).toContainText('Recorded as 168.25 lb')
      await edit(page, today).tap()
      await expect(input(page)).toHaveValue('168.25')
      await input(page).fill('170.125')
      const change = { action: 'correct', userId, date: today, amount: 76, unit: 'kg', revision: 1 }
      const correct = (token: string) => client.rpcAs('save_body_weight', { p_request: change }, token)
      expect([401, 403]).toContain((await correct(peer.accessToken)).status)
      expect((await correct(owner.accessToken)).status).toBe(200)
      await button(page, 'Update weight').tap()
      await expect(page.getByRole('dialog').getByRole('alert')).toContainText('76 kg')
      await expect(button(page, 'Update weight')).toBeDisabled()
      await button(page, 'Use my draft').tap()
      await button(page, 'Update weight').tap()
      await expect(panel(page)).toContainText('Recorded as 170.125 lb')
      expect([401, 403]).toContain((await read(peer.accessToken)).status)
      expect((await client.rpcAs('read_body_weights', { p_request: { userId: peer.user.id } }, peer.accessToken)).body).toEqual([])
      await visit('/settings')
      await button(page, 'Sign out').tap()
      await expect(page).toHaveURL('/welcome')
      await visit(path)
      await expect(page).toHaveURL('/welcome')
      await expect(panel(page)).toHaveCount(0)
      const fresh = await client.mintSession(owner.user.email)
      expect(fresh.userId).toBe(userId)
      await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)),
        { user: owner.user, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken, expiresAt: Date.now() + 1800000 })
      await visit(path)
      await page.reload()
      await expect(panel(page)).toContainText('Recorded as 170.125 lb')
      await expect(panel(page)).toContainText('Add one more entry')
      expect((await read(fresh.accessToken)).body).toMatchObject([
        { measured_on: today, amount: 170.125, unit: 'lb', revision: 3 },
      ])
      expect(await training(fresh.accessToken)).toEqual(before)
    } finally {
      await Promise.all(ids.map(id => client.deleteUser(id)))
    }
  })

test('Body weight gallery edits stay local to the chosen specimen', async ({ page, visit, checkA11y }) => {
  const calls: string[] = []
  page.on('request', request => {
    if (/rpc\/(read_body_weights|save_body_weight)/.test(request.url())) calls.push(request.method())
  })
  await visit('/gallery/app?component=BodyWeight')
  const mixed = page.getByRole('region', { name: 'Body weight, mixed units and a gap', exact: true })
  const empty = page.getByRole('region', { name: 'Body weight, no readings', exact: true })
  await expect(mixed).toBeVisible()
  await expect(empty).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  await checkA11y()
  await edit(page, '2026-12-20').tap()
  await expect(input(page)).toHaveValue('171.7')
  await input(page).fill('172')
  await button(page, 'Update weight').tap()
  await expect(mixed.filter({ hasText: 'Recorded as 172 lb' })).toHaveCount(1)
  await expect(empty.filter({ hasText: 'No weights in this range.' })).toHaveCount(1)
  expect(calls).toEqual([])
})
